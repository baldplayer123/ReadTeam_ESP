#include <inttypes.h>
#include <string.h>
#include <time.h>
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "esp_timer.h"
#include "esp_task_wdt.h"
#include "esp_log.h"
#include "nvs.h"
#include "app_config.h"
#include "diag.h"
#include "session.h"
#include "radio.h"
#include "gps.h"
#include "scanners.h"
#include "cloud.h"
#include "cellular.h"          // time_is_valid(), time_set_utc()

#define NOTIF_SCAN_NOW  (1u << 0)
#define NOTIF_RECONF    (1u << 1)

static const char *TAG = "session";

static TaskHandle_t s_task;
static volatile uint32_t s_interval_s = SCAN_INTERVAL_S;      // F13 : relu des réglages (NVS "cfg")
static volatile bool s_dirty;                                 // intervalle changé, à sauvegarder

static bool interval_ok(uint32_t s)
{
    return s == 0 || (s >= 60 && s <= 3600);
}

// F13-03 : réglages persistants, namespace "cfg". Lus dans session_start() (tâche main), écrits
// seulement par scan_task : jamais depuis la tâche MQTT, dont la pile est en PSRAM (une écriture
// flash désactive le cache, donc l'accès à la PSRAM).
static void settings_load(void)
{
    nvs_handle_t h;
    uint32_t v;
    if (nvs_open("cfg", NVS_READONLY, &h) != ESP_OK) {
        ESP_LOGI(TAG, "aucun réglage sauvegardé : intervalle par défaut %" PRIu32 " s", s_interval_s);
        return;                                                 // premier démarrage : rien à lire
    }
    if (nvs_get_u32(h, "interval", &v) == ESP_OK) {
        if (interval_ok(v)) {
            s_interval_s = v;
            ESP_LOGI(TAG, "intervalle sauvegardé : %" PRIu32 " s%s", v, v ? "" : " (continu)");
        } else {
            ESP_LOGW(TAG, "intervalle stocké invalide (%" PRIu32 "), défaut %d s", v, SCAN_INTERVAL_S);
        }
    }
    nvs_close(h);
}

// Appelée par scan_task : écrit l'intervalle s'il a changé depuis la dernière sauvegarde (usure).
static void settings_save_if_dirty(void)
{
    if (!s_dirty) {
        return;
    }
    s_dirty = false;
    uint32_t v = s_interval_s, old = UINT32_MAX;
    nvs_handle_t h;
    if (nvs_open("cfg", NVS_READWRITE, &h) != ESP_OK) {
        ESP_LOGW(TAG, "intervalle non sauvegardé (NVS)");
        return;
    }
    if (nvs_get_u32(h, "interval", &old) != ESP_OK || old != v) {
        if (nvs_set_u32(h, "interval", v) == ESP_OK && nvs_commit(h) == ESP_OK) {
            ESP_LOGI(TAG, "intervalle %" PRIu32 " s sauvegardé", v);
        } else {
            ESP_LOGW(TAG, "intervalle non sauvegardé");
        }
    }
    nvs_close(h);
}

// F10-03 : identifiant persistant, +1 à chaque session (une écriture NVS par session).
static uint32_t next_id(void)
{
    nvs_handle_t h;
    uint32_t id = 0;
    if (nvs_open("session", NVS_READWRITE, &h) != ESP_OK) {
        ESP_LOGW(TAG, "NVS indisponible : identifiant 0");
        return 0;
    }
    nvs_get_u32(h, "id", &id);                  // absent au premier démarrage : id = 0
    id++;
    if (nvs_set_u32(h, "id", id) != ESP_OK || nvs_commit(h) != ESP_OK) {
        ESP_LOGW(TAG, "identifiant %" PRIu32 " non sauvegardé", id);
    }
    nvs_close(h);
    return id;
}

static uint16_t secs(int64_t t0)
{
    return (uint16_t)((esp_timer_get_time() - t0) / 1000000);
}

// F10-08, niveau D : une ligne par réseau et par appareil (retiré du binaire en release).
static void log_details(const scan_session_t *s)
{
    for (int i = 0; i < s->wifi_count; i++) {
        const wifi_obs_t *w = &s->wifi[i];
        ESP_LOGD(TAG, "W %02x:%02x:%02x:%02x:%02x:%02x %4d voie %3u %-9s \"%s\"", w->bssid[0], w->bssid[1],
                 w->bssid[2], w->bssid[3], w->bssid[4], w->bssid[5], w->rssi, w->channel, wifi_auth_str(w->auth),
                 w->ssid);
    }
    for (int i = 0; i < s->ble_count; i++) {
        const ble_obs_t *b = &s->ble[i];
        ESP_LOGD(TAG, "B %02x:%02x:%02x:%02x:%02x:%02x %4d fabricant %04x \"%s\"", b->addr[0], b->addr[1],
                 b->addr[2], b->addr[3], b->addr[4], b->addr[5], b->rssi, b->mfgr_id, b->name);
    }
}

static void run_session(void)
{
    scan_session_t *s = cloud_session_begin();                  // emplacement de la file (F12)
    int64_t t0 = esp_timer_get_time();
    memset(s, 0, sizeof *s);

    s->id = next_id();
    s->time_valid = time_is_valid();
    s->start_utc = s->time_valid ? (int64_t)time(NULL) : 0;    // F6-05 : 0 si heure inconnue

    gps_read(&s->fix[0], GPS_WAIT_S);
    s->fix_t_off[0] = secs(t0);
    esp_task_wdt_reset();
    if (!time_is_valid() && s->fix[0].valid && s->fix[0].utc > 0) {
        time_set_utc(s->fix[0].utc);                            // F10-10
    }

    bool passive = WIFI_PASSIVE_EVERY > 0 && s->id % WIFI_PASSIVE_EVERY == 0;   // F8-07
    s->wifi_count = (int16_t)wifi_scan_run(s->wifi, WIFI_MAX, t0, passive, &s->wifi_ignored);
    esp_task_wdt_reset();
    gps_read(&s->fix[1], 0);                                    // GNSS chaud : une seule requête
    s->fix_t_off[1] = secs(t0);

    s->ble_count = (int16_t)ble_scan_run(s->ble, BLE_MAX, BLE_SCAN_MS, t0, &s->ble_ignored);
    esp_task_wdt_reset();
    gps_read(&s->fix[2], 0);
    s->fix_t_off[2] = secs(t0);
    s->duration_ms = (uint32_t)((esp_timer_get_time() - t0) / 1000);

    ESP_LOGI(TAG, "#%" PRIu32 " fix %d%d%d | %d Wi-Fi (+%u ign.)%s | %d BLE (+%u ign.) | %" PRIu32 " ms%s", s->id,
             s->fix[0].valid, s->fix[1].valid, s->fix[2].valid, s->wifi_count, s->wifi_ignored,
             passive ? " passif" : "", s->ble_count, s->ble_ignored, s->duration_ms,
             s->time_valid ? "" : " | heure invalide (t = 0)");
    if (s->duration_ms > SESSION_MAX_MS) {
        ESP_LOGW(TAG, "#%" PRIu32 " : %" PRIu32 " ms, au-delà du budget de %d ms", s->id, s->duration_ms,
                 SESSION_MAX_MS);
    }
    log_details(s);
    cloud_session_commit();                                     // la session entre dans la file
    diag_print_mem("session");
    diag_print_stack("scan_task", NULL);
}

static void scan_task(void *arg)
{
    (void)arg;
    ESP_ERROR_CHECK(esp_task_wdt_add(NULL));
    int64_t last = 0, next = esp_timer_get_time();              // première session : tout de suite
    for (;;) {
        radio_scan_gate();                                      // F15 : se garer si un travail tient la radio
        int64_t now = esp_timer_get_time();
        if (now < next) {
            uint32_t bits = 0, ms = (uint32_t)((next - now) / 1000);
            // Attente interruptible, découpée en tranches : nourrit le watchdog (jamais vTaskDelay)
            // et revérifie RADIO_HELD au plus toutes les SCAN_WAIT_SLICE_MS (500 ms).
            uint32_t slice = ms < SCAN_WAIT_SLICE_MS ? ms : SCAN_WAIT_SLICE_MS;
            xTaskNotifyWait(0, UINT32_MAX, &bits, pdMS_TO_TICKS(slice));
            esp_task_wdt_reset();
            radio_scan_gate();                                  // F15 : se garer en moins d'1 s
            if (bits & NOTIF_RECONF) {
                next = last + (int64_t)s_interval_s * 1000000;
                settings_save_if_dirty();
            }
            if (!(bits & NOTIF_SCAN_NOW)) {
                continue;
            }
            ESP_LOGI(TAG, "session demandée");
        }
        last = esp_timer_get_time();
        run_session();
#if CONFIG_APP_F14_WDT_TEST
        static int f14_n;
        if (++f14_n == 3) {
            ESP_LOGW(TAG, "F14-T1 : boucle infinie volontaire dans scan_task (watchdog attendu < 35 s)");
            for (;;) {
            }
        }
#endif
        settings_save_if_dirty();                               // intervalle changé pendant la session
        next = last + (int64_t)s_interval_s * 1000000;           // depuis le début : pas de dérive ; 0 = continu
    }
}

esp_err_t session_start(void)
{
    if (s_task != NULL) {
        return ESP_OK;
    }
    settings_load();                                            // F13-03
    BaseType_t ok = xTaskCreate(scan_task, "scan_task", SCAN_TASK_STACK, NULL, SCAN_TASK_PRIO, &s_task);
    if (ok != pdPASS) {
        return ESP_ERR_NO_MEM;
    }
    ESP_LOGI(TAG, "scan_task démarrée, intervalle %" PRIu32 " s%s", s_interval_s, s_interval_s ? "" : " (continu)");
    return ESP_OK;
}

void session_request_now(void)
{
    if (s_task != NULL) {
        xTaskNotify(s_task, NOTIF_SCAN_NOW, eSetBits);
    }
}

esp_err_t session_set_interval(uint32_t s)
{
    if (!interval_ok(s)) {
        ESP_LOGW(TAG, "intervalle %" PRIu32 " s refusé (0 ou 60..3600)", s);
        return ESP_ERR_INVALID_ARG;
    }
    if (s != s_interval_s) {
        s_interval_s = s;
        s_dirty = true;                                         // sauvegardé par scan_task (F13-03)
    }
    if (s_task != NULL) {
        xTaskNotify(s_task, NOTIF_RECONF, eSetBits);
    }
    ESP_LOGI(TAG, "intervalle %" PRIu32 " s%s", s, s ? "" : " (continu)");
    return ESP_OK;
}

uint32_t session_get_interval(void)
{
    return s_interval_s;
}
