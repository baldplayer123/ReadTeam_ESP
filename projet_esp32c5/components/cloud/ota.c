#include <stdbool.h>
#include <string.h>
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "esp_app_desc.h"
#include "esp_crt_bundle.h"
#include "esp_http_client.h"
#include "esp_heap_caps.h"
#include "esp_https_ota.h"
#include "esp_log.h"
#include "esp_memory_utils.h"
#include "esp_ota_ops.h"
#include "esp_task_wdt.h"
#include "app_config.h"
#include "cloud.h"
#include "diag.h"
#include "ota.h"

// OTA : commande MQTT « ota » -> URL HTTPS vérifiée -> tâche temporaire qui télécharge l'image
// dans la partition libre (ota_1 si ota_0 tourne), puis redémarre. Le bootloader démarre la
// nouvelle image en PENDING_VERIFY (CONFIG_BOOTLOADER_APP_ROLLBACK_ENABLE) : elle n'est déclarée
// valide qu'après un démarrage sain + la connexion au broker (ota_confirm_tick), sinon le
// démarrage suivant revient seul à l'image précédente.
//
// Mémoire : la tâche écrit en Flash, or le cache est coupé pendant une écriture et la PSRAM devient
// alors inaccessible. Sa pile (xTaskCreate, RAM interne par défaut) et le tampon de réception
// (buffer_caps) sont donc explicitement en RAM interne ; la vérification est faite au démarrage
// de la tâche, et non supposée.
//
// Débit : ~10 Ko/s utiles sur l'UART du modem (115 200 bauds + CMUX), soit ~2,5 min pour 1,5 Mo.
// Pendant ce temps les écritures Flash suspendent brièvement le scan Wi-Fi/BLE : aucune donnée
// n'est perdue côté liaison, les trames PPP attendent dans les tampons de l'UART.

static const char *TAG = "ota";

// Longueur de l'hôte autorisé, connue à la compilation (aucun strlen dans la validation).
#define OTA_HOST_LEN (sizeof OTA_URL_HOST - 1)

// Copie privée de l'URL : la tâche OTA survit au handler MQTT qui l'a demandée.
static char s_url[OTA_URL_MAX + 1];
static volatile bool s_busy;        // une seule mise à jour à la fois
static volatile bool s_confirmed;   // image en cours déjà confirmée auprès du bootloader

// Vérifie l'URL avant tout accès réseau : schéma HTTPS imposé (CONFIG_ESP_HTTPS_OTA_ALLOW_HTTP
// désactivé), hôte de la liste blanche — celui du certificat —, chemin absolu, et aucun caractère
// qui permettrait d'injecter un en-tête, des identifiants « user@ » ou un second hôte.
static bool url_ok(const char *url)
{
    size_t n = strlen(url);
    if (n < sizeof "https://x/" - 1 || n > OTA_URL_MAX) {
        return false;
    }
    if (strncmp(url, "https://", 8) != 0) {
        return false;
    }
    for (size_t i = 0; i < n; i++) {
        unsigned char c = (unsigned char)url[i];
        if (c <= 0x20 || c >= 0x7f || c == '@' || c == '"' || c == '\\' || c == '<' || c == '>') {
            return false;               // contrôle, espace, identifiants, échappements HTTP
        }
    }
    const char *host = url + 8;
    const char *slash = strchr(host, '/');
    if (slash == NULL || slash == host) {
        return false;                   // chemin obligatoire : « https://hote » seul est refusé
    }
    size_t hlen = (size_t)(slash - host);
    const char *colon = memchr(host, ':', hlen);
    size_t name_len = colon != NULL ? (size_t)(colon - host) : hlen;
    if (colon != NULL && (hlen - name_len != 4 || strncmp(colon, ":443", 4) != 0)) {
        return false;                   // seul le port 443 est accepté
    }
    return name_len == OTA_HOST_LEN && strncmp(host, OTA_URL_HOST, OTA_HOST_LEN) == 0;
}

static void ota_task(void *arg)
{
    (void)arg;
    esp_https_ota_handle_t handle = NULL;
    esp_app_desc_t desc;
    esp_err_t err = ESP_OK;

    // Garde-fou mémoire : une pile en PSRAM ferait planter la tâche au premier secteur écrit.
    if (!esp_ptr_internal(__builtin_frame_address(0))) {
        ESP_LOGE(TAG, "pile de la tâche hors RAM interne : mise à jour refusée");
        err = ESP_ERR_INVALID_STATE;
    }
    if (err == ESP_OK && esp_task_wdt_add(NULL) != ESP_OK) {
        ESP_LOGW(TAG, "tâche OTA non inscrite au watchdog");
    }
    if (err == ESP_OK) {
        esp_task_wdt_reset();           // la poignée de main TLS peut durer plusieurs secondes
        const esp_http_client_config_t http = {
            .url = s_url,
            .timeout_ms = OTA_HTTP_TIMEOUT_MS,          // < TWDT : un appel bloqué n'entraîne pas de panique
            .crt_bundle_attach = esp_crt_bundle_attach, // certificat du serveur vérifié (bundle CA)
            .disable_auto_redirect = true,              // l'URL validée est celle qui est téléchargée
            .keep_alive_enable = true,
            .buffer_size = OTA_HTTP_BUF,
            .user_agent = "esp32c5-ota",
        };
        const esp_https_ota_config_t cfg = {
            .http_config = &http,
            // Tampon de lecture et d'écriture : RAM interne obligatoire (écriture Flash).
            .buffer_caps = MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT,
        };
        diag_print_mem("OTA avant");
        err = esp_https_ota_begin(&cfg, &handle);
        if (err != ESP_OK) {
            ESP_LOGE(TAG, "connexion HTTPS impossible (%s)", esp_err_to_name(err));
            handle = NULL;
        } else {
            if (esp_https_ota_get_img_desc(handle, &desc) == ESP_OK) {
                ESP_LOGI(TAG, "image proposée : %s %s (IDF %s, %s)", desc.project_name, desc.version,
                         desc.idf_ver, desc.date);
            }
            while ((err = esp_https_ota_perform(handle)) == ESP_ERR_HTTPS_OTA_IN_PROGRESS) {
                esp_task_wdt_reset();               // relit un tampon de OTA_HTTP_BUF octets
            }
            esp_task_wdt_reset();
            if (err == ESP_OK) {
                err = esp_https_ota_finish(handle); // consomme le handle, même en cas d'échec
                handle = NULL;
                if (err != ESP_OK) {
                    ESP_LOGE(TAG, "image refusée ou non installée (%s)", esp_err_to_name(err));
                }
            } else {
                ESP_LOGE(TAG, "téléchargement interrompu (%s)", esp_err_to_name(err));
                esp_https_ota_abort(handle);
                handle = NULL;
            }
        }
        esp_task_wdt_delete(NULL);
    }

    if (err == ESP_OK) {
        ESP_LOGW(TAG, "image installée : redémarrage dans %d ms sur la nouvelle partition",
                 OTA_RESTART_DELAY_MS);
        cloud_publish_job_state("ota", ESP_OK);     // laisse partir l'ack avant le redémarrage
        vTaskDelay(pdMS_TO_TICKS(OTA_RESTART_DELAY_MS));
        esp_restart();
    }
    ESP_LOGE(TAG, "mise à jour abandonnée (%s)", esp_err_to_name(err));
    cloud_publish_job_state("ota", err);
    diag_print_mem("OTA après");
    s_busy = false;
    vTaskDelete(NULL);
}

esp_err_t ota_request(const char *url)
{
    if (url == NULL || !url_ok(url)) {
        ESP_LOGW(TAG, "URL refusée : %.64s", url != NULL ? url : "(absente)");
        return ESP_ERR_INVALID_ARG;
    }
    if (s_busy) {
        ESP_LOGW(TAG, "mise à jour déjà en cours");
        return ESP_ERR_INVALID_STATE;
    }
    size_t n = strlen(url);
    memcpy(s_url, url, n + 1);
    s_busy = true;
    // xTaskCreate : pile en RAM interne (la PSRAM n'est jamais utilisée pour les piles ici).
    if (xTaskCreate(ota_task, "ota", OTA_TASK_STACK, NULL, OTA_TASK_PRIO, NULL) != pdPASS) {
        s_busy = false;
        ESP_LOGE(TAG, "pas de RAM interne pour la tâche OTA");
        return ESP_ERR_NO_MEM;
    }
    ESP_LOGI(TAG, "mise à jour demandée : %.96s", s_url);
    return ESP_OK;
}

void ota_confirm_tick(void)
{
    if (s_confirmed) {
        return;
    }
    const esp_partition_t *run = esp_ota_get_running_partition();
    esp_ota_img_states_t state;
    if (run == NULL || esp_ota_get_state_partition(run, &state) != ESP_OK) {
        s_confirmed = true;             // aucun état OTA (image écrite par le port série) : rien à faire
        return;
    }
    if (state != ESP_OTA_IMG_PENDING_VERIFY) {
        s_confirmed = true;             // image déjà valide : pas de vérification en attente
        return;
    }
    if (!cloud_is_connected()) {
        return;                         // boot pas encore sain : on attend la première connexion au broker
    }
    esp_err_t err = esp_ota_mark_app_valid_cancel_rollback();
    if (err == ESP_OK) {
        ESP_LOGI(TAG, "image %s confirmée (démarrage + MQTT) : rollback annulé",
                 esp_app_get_description()->version);
        s_confirmed = true;
    } else {
        ESP_LOGE(TAG, "confirmation de l'image impossible (%s)", esp_err_to_name(err));
    }
}
