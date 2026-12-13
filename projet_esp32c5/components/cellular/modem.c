#include <stdio.h>
#include <string.h>
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "freertos/event_groups.h"
#include "esp_modem_api.h"
#include "esp_netif.h"
#include "esp_netif_ppp.h"
#include "esp_event.h"
#include "esp_check.h"
#include "esp_log.h"
#include "driver/gpio.h"
#include "nvs.h"
#include "app_config.h"
#include "cellular.h"
#include "cellular_priv.h"

#ifndef SIM_PIN
#error "SIM_PIN manquant dans secrets.h (voir secrets.h.example)"
#endif

static const char *TAG = "cellular";

#define BIT_IP BIT0

static esp_modem_dce_t   *s_dce;
static esp_netif_t       *s_ppp;
static EventGroupHandle_t s_eg;

// ---------------------------------------------------------------------------
// Événements IP et PPP (tâche d'événements : rester court, jamais d'appel esp_modem ici)
// ---------------------------------------------------------------------------

static void on_ip(void *arg, esp_event_base_t base, int32_t id, void *data)
{
    (void)arg;
    (void)base;
    if (id == IP_EVENT_PPP_GOT_IP) {
        const ip_event_got_ip_t *e = data;
        ESP_LOGI(TAG, "PPP connecté, IP " IPSTR ", passerelle " IPSTR,
                 IP2STR(&e->ip_info.ip), IP2STR(&e->ip_info.gw));
        xEventGroupSetBits(s_eg, BIT_IP);
    } else if (id == IP_EVENT_PPP_LOST_IP) {
        ESP_LOGW(TAG, "PPP : IP perdue");
        xEventGroupClearBits(s_eg, BIT_IP);
    }
}

static void on_ppp_status(void *arg, esp_event_base_t base, int32_t id, void *data)
{
    (void)arg;
    (void)base;
    (void)data;
    if (id > NETIF_PPP_ERRORNONE && id < NETIF_PP_PHASE_OFFSET) {
        // Ex. 9 = pair muet (écho LCP sans réponse : modem éteint, couverture perdue), 7 = authentification.
        // Dans ce cas ESP-IDF n'émet pas IP_EVENT_PPP_LOST_IP : c'est ici que la liaison est déclarée perdue,
        // sinon cellular_supervise() croirait l'IP toujours là (F4).
        bool had_ip = (xEventGroupGetBits(s_eg) & BIT_IP) != 0;
        xEventGroupClearBits(s_eg, BIT_IP);
        ESP_LOGW(TAG, "PPP : erreur %d%s", (int)id, had_ip ? ", liaison perdue" : "");
    } else {
        ESP_LOGD(TAG, "PPP : état %d", (int)id);
    }
}

// ---------------------------------------------------------------------------
// Synchronisation AT, avec sortie d'un CMUX resté actif après un reset de l'ESP32 seul
// ---------------------------------------------------------------------------

esp_err_t cellular_sync_at(int tries)
{
    esp_err_t err = ESP_FAIL;
    for (int i = 0; i < tries && err != ESP_OK; i++) {
        err = esp_modem_sync(s_dce);
        if (err != ESP_OK) {
            vTaskDelay(pdMS_TO_TICKS(1000));
        }
    }
    return err;
}

#if MODEM_PWRKEY >= 0
// Broche PWR du HAT : impulsion = appui sur le bouton d'alimentation du modem.
static void pwrkey_init(void)
{
    const gpio_config_t io = {
        .pin_bit_mask = 1ULL << MODEM_PWRKEY,
        .mode         = GPIO_MODE_OUTPUT,
    };
    gpio_set_level(MODEM_PWRKEY, !MODEM_PWRKEY_ACTIVE_HIGH);   // relâché avant de passer en sortie
    ESP_ERROR_CHECK(gpio_config(&io));
    gpio_set_level(MODEM_PWRKEY, !MODEM_PWRKEY_ACTIVE_HIGH);
}

static void pwrkey_pulse(uint32_t ms)
{
    gpio_set_level(MODEM_PWRKEY, MODEM_PWRKEY_ACTIVE_HIGH);
    vTaskDelay(pdMS_TO_TICKS(ms));
    gpio_set_level(MODEM_PWRKEY, !MODEM_PWRKEY_ACTIVE_HIGH);
}

// Appui long (extinction, ou allumage s'il était éteint), pause, appui court (allumage,
// ignoré s'il est déjà allumé) : le modem repart en mode commande quel que soit son état.
void cellular_power_cycle(void)
{
    ESP_LOGW(TAG, "cycle d'alimentation du modem (PWR sur GPIO%d)", MODEM_PWRKEY);
    pwrkey_pulse(MODEM_PWRKEY_OFF_MS);
    vTaskDelay(pdMS_TO_TICKS(MODEM_OFF_WAIT_MS));
    pwrkey_pulse(MODEM_PWRKEY_ON_MS);
}
#endif

// Attend que le modem rallumé réponde.
esp_err_t cellular_sync_after_power_cycle(void)
{
    return cellular_sync_at(MODEM_BOOT_WAIT_S);
}

// Le modem peut être resté en CMUX / PPP après un reset de l'ESP32 seul (reflash) :
// sans réponse à AT, on le redémarre par sa broche PWR plutôt que de tenter une sortie logicielle.
static esp_err_t modem_sync(void)
{
    if (cellular_sync_at(3) == ESP_OK) {
        return ESP_OK;
    }
#if MODEM_PWRKEY >= 0
    ESP_LOGW(TAG, "pas de réponse à AT (CMUX/PPP resté actif ou modem éteint)");
    cellular_power_cycle();
    cellular_count_hw_reset();
    return cellular_sync_after_power_cycle();
#else
    return cellular_sync_at(MODEM_SYNC_TRIES);
#endif
}

// ---------------------------------------------------------------------------
// SIM : PIN envoyé au plus une fois par valeur de SIM_PIN (évite de bloquer la SIM en PUK
// si le firmware redémarre en boucle avec un mauvais PIN)
// ---------------------------------------------------------------------------

static uint32_t pin_hash(const char *s)            // FNV-1a : on ne stocke jamais le PIN lui-même
{
    uint32_t h = 2166136261u;
    for (; *s; s++) {
        h = (h ^ (uint8_t)*s) * 16777619u;
    }
    return h;
}

static bool pin_failed_before(void)
{
    nvs_handle_t h;
    uint32_t bad = 0;
    if (nvs_open("cellular", NVS_READONLY, &h) != ESP_OK) {
        return false;
    }
    bool failed = nvs_get_u32(h, "pin_bad", &bad) == ESP_OK && bad == pin_hash(SIM_PIN);
    nvs_close(h);
    return failed;
}

static void pin_failed_store(bool failed)
{
    nvs_handle_t h;
    if (nvs_open("cellular", NVS_READWRITE, &h) != ESP_OK) {
        return;
    }
    if (failed) {
        nvs_set_u32(h, "pin_bad", pin_hash(SIM_PIN));
    } else {
        nvs_erase_key(h, "pin_bad");
    }
    nvs_commit(h);
    nvs_close(h);
}

// Motif exact d'un échec SIM : erreurs détaillées (+CME ERROR: SIM not inserted, SIM failure…),
// état de la radio (CFUN=0 : radio coupée) puis état de la carte.
// AT+CMEE=2 doit être envoyé avant les commandes en cause pour obtenir le motif et non "ERROR".
static void sim_log_failure(const char *when, int state)
{
    char r[ESP_MODEM_C_API_STR_BUF_SIZE];
    esp_err_t err = esp_modem_at(s_dce, "AT+CMEE=2", r, 2000);
    if (err != ESP_OK) {
        ESP_LOGW(TAG, "AT+CMEE=2 refusé (%s) : motif d'erreur SIM non détaillé", esp_err_to_name(err));
    }
    r[0] = '\0';
    err = esp_modem_at(s_dce, "AT+CFUN?", r, 2000);
    ESP_LOGE(TAG, "SIM %s : état %d, AT+CFUN? -> %s \"%s\"", when, state, esp_err_to_name(err), r);
    r[0] = '\0';
    err = esp_modem_at(s_dce, "AT+CPIN?", r, 2000);
    ESP_LOGE(TAG, "SIM %s : AT+CPIN? -> %s \"%s\"", when, esp_err_to_name(err), r);
}

esp_err_t cellular_sim_unlock(void)
{
    // Juste après son démarrage, le modem répond à AT avant que la SIM soit prête
    // (AT+CPIN? en erreur, « SIM busy ») : on réessaie quelques secondes.
    esp_modem_sim_pin_state_t st = ESP_MODEM_SIM_PIN_STATE_UNKNOWN;
    esp_err_t err = ESP_FAIL;
    for (int i = 0; i < MODEM_SIM_WAIT_S; i++) {
        err = esp_modem_read_pin_state(s_dce, &st);
        if (err == ESP_OK && st != ESP_MODEM_SIM_PIN_STATE_UNKNOWN) {
            break;
        }
        if (i % 5 == 0) {                       // diagnostic temporaire : évolution de AT+CPIN?
            char raw[ESP_MODEM_C_API_STR_BUF_SIZE] = { 0 };
            esp_err_t raw_err = esp_modem_at(s_dce, "AT+CPIN?", raw, 2000);
            ESP_LOGW(TAG, "sonde SIM %d s : état %d, AT+CPIN? %s \"%s\"", i, (int)st,
                     esp_err_to_name(raw_err), raw);
        }
        ESP_LOGD(TAG, "SIM pas encore lisible (%s, état %d)", esp_err_to_name(err), (int)st);
        vTaskDelay(pdMS_TO_TICKS(1000));
    }
    if (err != ESP_OK || st == ESP_MODEM_SIM_PIN_STATE_UNKNOWN) {
        sim_log_failure("absente ou illisible", (int)st);
    }
    ESP_RETURN_ON_ERROR(err, TAG, "SIM absente ou illisible après %d s (AT+CPIN?)", MODEM_SIM_WAIT_S);

    switch (st) {
    case ESP_MODEM_SIM_PIN_STATE_READY:
        ESP_LOGI(TAG, "SIM prête");
        return ESP_OK;
    case ESP_MODEM_SIM_PIN_STATE_NEED_PIN:
        break;
    case ESP_MODEM_SIM_PIN_STATE_NEED_PUK:
        ESP_LOGE(TAG, "SIM bloquée : code PUK requis");
        sim_log_failure("bloquée en PUK", (int)st);
        return ESP_ERR_INVALID_STATE;
    default:
        ESP_LOGE(TAG, "SIM absente ou état inconnu (%d)", (int)st);
        sim_log_failure("état inconnu", (int)st);
        return ESP_ERR_INVALID_STATE;
    }

    if (SIM_PIN[0] == '\0') {
        ESP_LOGE(TAG, "la SIM demande un PIN mais SIM_PIN est vide (secrets.h)");
        return ESP_ERR_INVALID_STATE;
    }
    if (pin_failed_before()) {
        ESP_LOGE(TAG, "ce PIN a déjà été refusé : pas de nouvel essai (risque de blocage PUK). "
                      "Corriger SIM_PIN dans secrets.h");
        return ESP_ERR_INVALID_STATE;
    }

    ESP_LOGI(TAG, "la SIM demande un PIN : envoi");
    esp_modem_set_pin(s_dce, SIM_PIN);              // le résultat se vérifie par AT+CPIN? ci-dessous
    for (int i = 0; i < MODEM_PIN_WAIT_S; i++) {
        vTaskDelay(pdMS_TO_TICKS(1000));
        if (esp_modem_read_pin_state(s_dce, &st) == ESP_OK && st == ESP_MODEM_SIM_PIN_STATE_READY) {
            pin_failed_store(false);
            ESP_LOGI(TAG, "PIN accepté, SIM prête");
            return ESP_OK;
        }
    }
    pin_failed_store(true);
    ESP_LOGE(TAG, "PIN refusé ou SIM pas prête après %d s (état %d)", MODEM_PIN_WAIT_S, (int)st);
    sim_log_failure("PIN refusé", (int)st);
    return ESP_ERR_INVALID_STATE;
}

// ---------------------------------------------------------------------------
// Enregistrement réseau (LTE) : +CEREG: <n>,<stat> ; stat 1 = domicile, 5 = itinérance
// ---------------------------------------------------------------------------

esp_err_t cellular_wait_registered(int timeout_s, bool log_errors)
{
    char r[ESP_MODEM_C_API_STR_BUF_SIZE];
    int stat = -1;
    for (int t = 0; t < timeout_s; t += 2) {
        if (esp_modem_at(s_dce, "AT+CEREG?", r, 1000) == ESP_OK) {
            const char *p = strstr(r, "+CEREG:");
            int n = 0;
            if (p && sscanf(p, "+CEREG: %d,%d", &n, &stat) == 2) {
                ESP_LOGD(TAG, "CEREG n=%d stat=%d", n, stat);
                if (stat == 1 || stat == 5) {
                    ESP_LOGI(TAG, "enregistré sur le réseau (%s) en %d s", stat == 1 ? "domicile" : "itinérance", t);
                    return ESP_OK;
                }
                if (stat == 3) {
                    if (log_errors) {
                        ESP_LOGE(TAG, "enregistrement refusé par le réseau (CEREG stat 3)");
                    }
                    return ESP_ERR_INVALID_STATE;
                }
            }
        }
        vTaskDelay(pdMS_TO_TICKS(2000));
    }
    if (log_errors) {
        ESP_LOGE(TAG, "pas d'enregistrement réseau en %d s (dernier état CEREG %d)", timeout_s, stat);
    }
    return ESP_ERR_TIMEOUT;
}

void cellular_log_signal(void)
{
    int rssi = 99, ber = 99;
    if (esp_modem_get_signal_quality(s_dce, &rssi, &ber) == ESP_OK) {
        if (rssi == 99) {
            ESP_LOGW(TAG, "signal inconnu (CSQ 99)");
        } else {
            ESP_LOGI(TAG, "signal CSQ %d (%d dBm)", rssi, csq_to_dbm(rssi));
        }
    }
    char op[ESP_MODEM_C_API_STR_BUF_SIZE];
    int act = -1;
    if (esp_modem_get_operator_name(s_dce, op, &act) == ESP_OK) {
        ESP_LOGI(TAG, "opérateur \"%s\" (AcT %d)", op, act);
    }
}

// ---------------------------------------------------------------------------
// API publique
// ---------------------------------------------------------------------------

esp_err_t cellular_start(void)
{
    s_eg = xEventGroupCreate();
    ESP_RETURN_ON_FALSE(s_eg, ESP_ERR_NO_MEM, TAG, "event group");
    ESP_RETURN_ON_ERROR(cellular_at_init(), TAG, "mutex AT");
    ESP_RETURN_ON_ERROR(esp_event_handler_instance_register(IP_EVENT, ESP_EVENT_ANY_ID, on_ip, NULL, NULL),
                        TAG, "handler IP");
    ESP_RETURN_ON_ERROR(esp_event_handler_instance_register(NETIF_PPP_STATUS, ESP_EVENT_ANY_ID, on_ppp_status, NULL, NULL),
                        TAG, "handler PPP");

    esp_netif_config_t ncfg = ESP_NETIF_DEFAULT_PPP();
    s_ppp = esp_netif_new(&ncfg);
    ESP_RETURN_ON_FALSE(s_ppp, ESP_ERR_NO_MEM, TAG, "esp_netif PPP");

    esp_modem_dte_config_t dte = ESP_MODEM_DTE_DEFAULT_CONFIG();
    dte.uart_config.port_num       = MODEM_UART;
    dte.uart_config.tx_io_num      = MODEM_TX;
    dte.uart_config.rx_io_num      = MODEM_RX;
    dte.uart_config.rts_io_num     = MODEM_RTS;
    dte.uart_config.cts_io_num     = MODEM_CTS;
    dte.uart_config.flow_control   = MODEM_HW_FLOW ? ESP_MODEM_FLOW_CONTROL_HW : ESP_MODEM_FLOW_CONTROL_NONE;
    dte.uart_config.baud_rate      = MODEM_BAUD;
    dte.uart_config.rx_buffer_size = MODEM_UART_RX_BUF;
    dte.uart_config.tx_buffer_size = MODEM_UART_TX_BUF;
    dte.dte_buffer_size            = MODEM_DTE_BUF;
    dte.task_stack_size            = MODEM_TASK_STACK;
    dte.task_priority              = MODEM_TASK_PRIO;

#if MODEM_PWRKEY >= 0
    pwrkey_init();
#endif
    esp_modem_dce_config_t dce = ESP_MODEM_DCE_DEFAULT_CONFIG(MODEM_APN);
    s_dce = esp_modem_new_dev(MODEM_DEVICE, &dte, &dce, s_ppp);
    ESP_RETURN_ON_FALSE(s_dce, ESP_FAIL, TAG, "esp_modem_new_dev");

    // Modem éteint ou débranché : sa ligne TX tombe à 0 V et esp_modem émet des centaines de
    // W par seconde (« Rx Break », « Restarting CMUX state machine »). Sans danger mais noie
    // la console et la ralentit : on ne garde que leurs erreurs. La panne est suivie par nos logs.
    esp_log_level_set("uart_terminal", ESP_LOG_ERROR);
    esp_log_level_set("CMUX", ESP_LOG_ERROR);
    ESP_LOGI(TAG, "UART%d TX=GPIO%d RX=GPIO%d %d bauds, APN \"%s\"", MODEM_UART, MODEM_TX, MODEM_RX, MODEM_BAUD, MODEM_APN);

    cellular_exclusive_begin();                     // personne d'autre sur le canal AT pendant la mise en route
    esp_err_t err = cellular_bring_up(modem_sync, MODEM_REG_TIMEOUT_S);
    cellular_exclusive_end();
    return err;
}

esp_err_t cellular_bring_up(esp_err_t (*sync)(void), int reg_timeout_s)
{
    ESP_RETURN_ON_ERROR(sync(), TAG, "le modem ne répond pas à AT (alimentation, câblage TX/RX ?)");
    ESP_LOGI(TAG, "modem répond à AT");

    ESP_RETURN_ON_ERROR(cellular_sim_unlock(), TAG, "SIM");
    cellular_log_signal();
    ESP_RETURN_ON_ERROR(cellular_wait_registered(reg_timeout_s, true), TAG, "enregistrement");

    if (MODEM_HW_FLOW) {
        ESP_RETURN_ON_ERROR(esp_modem_set_flow_control(s_dce, 2, 2), TAG, "AT+IFC=2,2");
    }
    ESP_RETURN_ON_ERROR(esp_modem_set_mode(s_dce, ESP_MODEM_MODE_CMUX), TAG, "passage en CMUX");
    ESP_LOGI(TAG, "CMUX actif, PPP en cours de négociation");
    return ESP_OK;
}

esp_modem_dce_t *cellular_dce(void)
{
    return s_dce;
}

bool cellular_is_connected(void)
{
    return s_eg != NULL && (xEventGroupGetBits(s_eg) & BIT_IP) != 0;
}

bool cellular_wait_ip(uint32_t ms)
{
    if (s_eg == NULL) {
        return false;
    }
    return (xEventGroupWaitBits(s_eg, BIT_IP, pdFALSE, pdTRUE, pdMS_TO_TICKS(ms)) & BIT_IP) != 0;
}
