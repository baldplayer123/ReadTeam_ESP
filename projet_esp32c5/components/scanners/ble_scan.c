#include <inttypes.h>
#include <string.h>
#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"
#include "esp_timer.h"
#include "esp_check.h"
#include "esp_log.h"
#include "nimble/nimble_port.h"
#include "nimble/nimble_port_freertos.h"
#include "host/ble_hs.h"
#include "app_config.h"
#include "scanners.h"

// F9 : scan BLE étendu (BLE 5) sur 1M + Coded PHY avec NimBLE, en observateur seulement.
// Le callback tourne dans la tâche hôte NimBLE : pas de log, pas d'attente, il écrit la table ;
// l'appelant ne la lit qu'après la fin du scan (s_done).

static const char *TAG = "ble_scan";

static SemaphoreHandle_t s_synced, s_done;
static uint8_t   s_own_addr_type;
static bool      s_ready;
static ble_obs_t *s_out;
static int       s_max, s_n;
static uint16_t  s_ignored;
static uint32_t  s_reports;
static int64_t   s_t0;

static void on_sync(void)
{
    if (ble_hs_id_infer_auto(0, &s_own_addr_type) != 0) {
        s_own_addr_type = BLE_OWN_ADDR_PUBLIC;
    }
    xSemaphoreGive(s_synced);
}

static void on_reset(int reason)
{
    ESP_LOGW(TAG, "hôte NimBLE réinitialisé (raison %d)", reason);
}

static void host_task(void *arg)
{
    (void)arg;
    nimble_port_run();                  // ne rend la main qu'à l'arrêt de NimBLE
    nimble_port_freertos_deinit();
}

static int on_gap(struct ble_gap_event *e, void *arg)
{
    (void)arg;
    if (e->type == BLE_GAP_EVENT_EXT_DISC) {
        const struct ble_gap_ext_disc_desc *d = &e->ext_disc;
        uint8_t m[6];
        for (int i = 0; i < 6; i++) {
            m[i] = d->addr.val[5 - i];  // NimBLE : poids faible en premier
        }
        s_reports++;
        uint16_t t = (uint16_t)((esp_timer_get_time() - s_t0) / 1000000);
        ble_obs_t *o = ble_obs_find_or_add(s_out, s_max, &s_n, m,
                                           ble_addr_kind(d->addr.type == BLE_ADDR_PUBLIC, m), d->rssi, t,
                                           &s_ignored);
        if (o == NULL) {
            return 0;
        }
        if (d->props & BLE_HCI_ADV_CONN_MASK) {
            o->flags |= BOBS_CONN;
        }
        if (d->props & BLE_HCI_ADV_SCAN_MASK) {
            o->flags |= BOBS_SCAN;
        }
        if (d->props & BLE_HCI_ADV_SCAN_RSP_MASK) {
            o->flags |= BOBS_RSP;
        }
        if (!(d->props & BLE_HCI_ADV_LEGACY_MASK)) {
            o->flags |= BOBS_EXT;
        }
        if (d->prim_phy == BLE_HCI_LE_PHY_CODED) {
            o->flags |= BOBS_CODED;
        }
        if (d->data_status == BLE_GAP_EXT_ADV_DATA_STATUS_COMPLETE && d->length_data > 0 && d->data != NULL) {
            ble_adv_parse(o, d->data, d->length_data);
        }
        // F9-11 : l'appareil vient d'être retenu et décodé, on le classe (skimmer, tracker, HID).
        // Aucune émission, aucun accès à la table : le résumé de session vit dans ble_match.c.
        ble_match_observe(o);
    } else if (e->type == BLE_GAP_EVENT_DISC_COMPLETE) {
        xSemaphoreGive(s_done);
    }
    return 0;
}

esp_err_t ble_scan_init(void)
{
    if (s_ready) {
        return ESP_OK;
    }
    s_synced = xSemaphoreCreateBinary();
    s_done = xSemaphoreCreateBinary();
    ESP_RETURN_ON_FALSE(s_synced && s_done, ESP_ERR_NO_MEM, TAG, "sémaphores");
    ESP_RETURN_ON_ERROR(nimble_port_init(), TAG, "nimble_port_init");
    ble_hs_cfg.sync_cb = on_sync;
    ble_hs_cfg.reset_cb = on_reset;
    nimble_port_freertos_init(host_task);
    if (xSemaphoreTake(s_synced, pdMS_TO_TICKS(5000)) != pdTRUE) {
        ESP_LOGE(TAG, "hôte NimBLE non synchronisé en 5 s");
        return ESP_ERR_TIMEOUT;
    }
    s_ready = true;
    ESP_LOGI(TAG, "prêt (1M%s, observateur seul)", BLE_CODED ? " + Coded" : "");
#if CONFIG_APP_SELFTEST
    ble_match_selftest();               // F9-11 : classifieur (annonces synthétiques, sans radio)
#endif
    return ESP_OK;
}

int ble_scan_run(ble_obs_t *out, int max, int duration_ms, int64_t t0_us, bool passive,
                 uint16_t *ignored)
{
    *ignored = 0;
    if (!s_ready) {
        ESP_LOGE(TAG, "ble_scan_init() non appelé");
        return -1;
    }
    if (duration_ms < BLE_MS_MIN || duration_ms > BLE_MS_MAX) {
        ESP_LOGE(TAG, "durée %d ms hors bornes (%d..%d)", duration_ms, BLE_MS_MIN, BLE_MS_MAX);
        return -1;
    }
    // Unités de 0,625 ms : 160 = 100 ms. Sur deux PHY, le contrôleur alterne : 50 ms chacun.
    struct ble_gap_ext_disc_params p1m = {.itvl = 160, .window = BLE_CODED ? 80 : 160, .passive = passive};
    struct ble_gap_ext_disc_params coded = {.itvl = 160, .window = 80, .passive = passive};
    s_out = out;
    s_max = max;
    s_n = 0;
    s_ignored = 0;
    s_reports = 0;
    s_t0 = t0_us;
    ble_match_reset();                  // F9-11 : le résumé d'alertes repart de zéro à chaque scan
    xSemaphoreTake(s_done, 0);          // jeton éventuel d'un scan précédent

    int64_t t = esp_timer_get_time();
    int rc = ble_gap_ext_disc(s_own_addr_type, (uint16_t)(duration_ms / 10),   // unités de 10 ms
                              0,                                                // période : un seul scan
                              0,                                                // pas de filtre de doublons
                              BLE_HCI_SCAN_FILT_NO_WL, 0, &p1m, BLE_CODED ? &coded : NULL, on_gap, NULL);
    if (rc != 0) {
        ESP_LOGE(TAG, "ble_gap_ext_disc rc=%d%s", rc, rc == BLE_HS_ENOTSUP ? " (BLE 5 non activé ?)" : "");
        return -1;
    }
    if (xSemaphoreTake(s_done, pdMS_TO_TICKS(duration_ms + 2000)) != pdTRUE) {
        ble_gap_disc_cancel();
        ESP_LOGE(TAG, "fin de scan non reçue");
        return -1;
    }
    *ignored = s_ignored;
    ble_alerts_t al;
    ble_match_alerts(&al);
    ESP_LOGI(TAG, "scan %s : %d appareils, %" PRIu32 " rapports, %u rapports ignorés (table pleine), "
             "%u alerte(s) BLE, %lld ms",
             passive ? "passif" : "actif", s_n, s_reports, s_ignored, al.suspects,
             (long long)((esp_timer_get_time() - t) / 1000));
    return s_n;
}
