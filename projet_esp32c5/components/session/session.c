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
// F13 : réglages relus de NVS "cfg", valeurs de démarrage dans app_config.h.
static volatile uint32_t s_interval_s = SCAN_INTERVAL_S;
static volatile uint8_t  s_wifi_passes = WIFI_SCAN_PASSES;
static volatile uint16_t s_ble_ms = BLE_SCAN_MS;
static volatile bool     s_passive_only = SCAN_PASSIVE_ONLY;
static volatile bool     s_dirty;                             // réglages changés, à sauvegarder

static bool interval_ok(uint32_t s)
{
    return s == 0 || (s >= 60 && s <= 3600);
}

static bool passes_ok(uint32_t p)
{
    return p >= WIFI_PASSES_MIN && p <= WIFI_PASSES_MAX;
}

static bool ble_ms_ok(uint32_t ms)
{
    return ms == 0 || (ms >= BLE_MS_MIN && ms <= BLE_MS_MAX);
}

static void settings_log(void)
{
    ESP_LOGI(TAG, "réglages : intervalle %" PRIu32 " s%s, %u passe(s) Wi-Fi, BLE %u ms%s, %s", s_interval_s,
             s_interval_s ? "" : " (continu)", s_wifi_passes, s_ble_ms, s_ble_ms ? "" : " (aucun)",
             s_passive_only ? "écoute passive" : "actif");
}

// F13-03 : réglages persistants, namespace "cfg". Lus dans session_start() (tâche main), écrits
// seulement par scan_task : jamais depuis la tâche MQTT, dont la pile est en PSRAM (une écriture
// flash désactive le cache, donc l'accès à la PSRAM).
static void settings_load(void)
{
    nvs_handle_t h;
    uint32_t u32;
    uint16_t u16;
    uint8_t u8;
    if (nvs_open("cfg", NVS_READONLY, &h) != ESP_OK) {
        ESP_LOGI(TAG, "aucun réglage sauvegardé");
        settings_log();                                         // premier démarrage : tout par défaut
        return;
    }
    if (nvs_get_u32(h, "interval", &u32) == ESP_OK) {
        if (interval_ok(u32)) {
            s_interval_s = u32;
        } else {
            ESP_LOGW(TAG, "intervalle stocké invalide (%" PRIu32 "), défaut %d s", u32, SCAN_INTERVAL_S);
        }
    }
    if (nvs_get_u8(h, "wifi_passes", &u8) == ESP_OK) {
        if (passes_ok(u8)) {
            s_wifi_passes = u8;
        } else {
            ESP_LOGW(TAG, "passes stockées invalides (%u), défaut %d", u8, WIFI_SCAN_PASSES);
        }
    }
    if (nvs_get_u16(h, "ble_ms", &u16) == ESP_OK) {
        if (ble_ms_ok(u16)) {
            s_ble_ms = u16;
        } else {
            ESP_LOGW(TAG, "durée BLE stockée invalide (%u ms), défaut %d ms", u16, BLE_SCAN_MS);
        }
    }
    if (nvs_get_u8(h, "passive", &u8) == ESP_OK) {
        s_passive_only = u8 != 0;
    }
    nvs_close(h);
    settings_log();
}

// Appelée par scan_task : écrit les réglages changés depuis la dernière sauvegarde (usure).
static void settings_save_if_dirty(void)
{
    if (!s_dirty) {
        return;
    }
    s_dirty = false;
    uint32_t interval = s_interval_s, old32 = UINT32_MAX;
    uint16_t ble = s_ble_ms, old16 = UINT16_MAX;
    uint8_t passes = s_wifi_passes, passive = s_passive_only ? 1 : 0, old8 = UINT8_MAX;
    nvs_handle_t h;
    if (nvs_open("cfg", NVS_READWRITE, &h) != ESP_OK) {
        ESP_LOGW(TAG, "réglages non sauvegardés (NVS)");
        return;
    }
    bool ok = true;
    if (nvs_get_u32(h, "interval", &old32) != ESP_OK || old32 != interval) {
        if (nvs_set_u32(h, "interval", interval) != ESP_OK) {
            ok = false;
        }
    }
    if (nvs_get_u8(h, "wifi_passes", &old8) != ESP_OK || old8 != passes) {
        if (nvs_set_u8(h, "wifi_passes", passes) != ESP_OK) {
            ok = false;
        }
    }
    if (nvs_get_u16(h, "ble_ms", &old16) != ESP_OK || old16 != ble) {
        if (nvs_set_u16(h, "ble_ms", ble) != ESP_OK) {
            ok = false;
        }
    }
    if (nvs_get_u8(h, "passive", &old8) != ESP_OK || old8 != passive) {
        if (nvs_set_u8(h, "passive", passive) != ESP_OK) {
            ok = false;
        }
    }
    if (ok && nvs_commit(h) == ESP_OK) {
        ESP_LOGI(TAG, "réglages sauvegardés (NVS \"cfg\")");
    } else {
        ESP_LOGW(TAG, "réglages non sauvegardés");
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

    bool passive_last = WIFI_PASSIVE_EVERY > 0 && s->id % WIFI_PASSIVE_EVERY == 0;   // F8-07
    session_cfg_t cfg;
    session_get_config(&cfg);                                   // copie : réglages stables pendant la session
    bool passive = cfg.passive_only || passive_last;
    s->wifi_count = (int16_t)wifi_scan_run(s->wifi, WIFI_MAX, t0, cfg.wifi_passes, cfg.passive_only,
                                           passive_last, &s->wifi_ignored);
    esp_task_wdt_reset();
    gps_read(&s->fix[1], 0);                                    // GNSS chaud : une seule requête
    s->fix_t_off[1] = secs(t0);

    if (cfg.ble_ms > 0) {                                       // F13 : 0 = pas de scan BLE
        s->ble_count = (int16_t)ble_scan_run(s->ble, BLE_MAX, cfg.ble_ms, t0, cfg.passive_only,
                                             &s->ble_ignored);
        cloud_publish_ble_alerts();                             // F9-11 : résumé, une fois par session
    }
    esp_task_wdt_reset();
    gps_read(&s->fix[2], 0);
    s->fix_t_off[2] = secs(t0);
    s->duration_ms = (uint32_t)((esp_timer_get_time() - t0) / 1000);

    ESP_LOGI(TAG, "#%" PRIu32 " fix %d%d%d | %d Wi-Fi (+%u ign.)%s | %d BLE (+%u ign.)%s | %" PRIu32 " ms%s", s->id,
             s->fix[0].valid, s->fix[1].valid, s->fix[2].valid, s->wifi_count, s->wifi_ignored,
             passive ? " passif" : "", s->ble_count, s->ble_ignored, cfg.ble_ms > 0 ? "" : " (aucun)",
             s->duration_ms, s->time_valid ? "" : " | heure invalide (t = 0)");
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
    ESP_LOGI(TAG, "scan_task démarrée");
    return ESP_OK;
}

void session_request_now(void)
{
    if (s_task != NULL) {
        xTaskNotify(s_task, NOTIF_SCAN_NOW, eSetBits);
    }
}

esp_err_t session_set_config(const session_cfg_t *c)
{
    if (c == NULL || !interval_ok(c->interval_s) || !passes_ok(c->wifi_passes) || !ble_ms_ok(c->ble_ms)) {
        ESP_LOGW(TAG, "réglages refusés : intervalle 0 ou 60..3600 s, %d..%d passes, BLE 0 ou %d..%d ms",
                 WIFI_PASSES_MIN, WIFI_PASSES_MAX, BLE_MS_MIN, BLE_MS_MAX);
        return ESP_ERR_INVALID_ARG;
    }
    if (c->interval_s != s_interval_s || c->wifi_passes != s_wifi_passes || c->ble_ms != s_ble_ms ||
        c->passive_only != s_passive_only) {
        s_interval_s = c->interval_s;
        s_wifi_passes = c->wifi_passes;
        s_ble_ms = c->ble_ms;
        s_passive_only = c->passive_only;
        s_dirty = true;                                         // sauvegardé par scan_task (F13-03)
        settings_log();
    }
    if (s_task != NULL) {
        xTaskNotify(s_task, NOTIF_RECONF, eSetBits);             // échéance recalculée, pas d'attente
    }
    return ESP_OK;
}

void session_get_config(session_cfg_t *c)
{
    c->interval_s = s_interval_s;
    c->wifi_passes = s_wifi_passes;
    c->ble_ms = s_ble_ms;
    c->passive_only = s_passive_only;
}

esp_err_t session_set_interval(uint32_t s)
{
    if (!interval_ok(s)) {
        ESP_LOGW(TAG, "intervalle %" PRIu32 " s refusé (0 ou 60..3600)", s);
        return ESP_ERR_INVALID_ARG;
    }
    session_cfg_t c;
    session_get_config(&c);
    c.interval_s = s;
    return session_set_config(&c);
}

uint32_t session_get_interval(void)
{
    return s_interval_s;
}
