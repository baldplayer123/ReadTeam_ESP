#include "esp_app_desc.h"
#include "esp_heap_caps.h"
#include "esp_system.h"
#include "esp_timer.h"
#include "diag.h"
#include "cellular.h"
#include "cloud.h"
#include "radio.h"
#include "session.h"
#include "gps.h"
#include "status.h"

// app_status_json() vit dans main, seul composant qui voit tous les autres (F14).

uint32_t g_boot_count;

void app_status_json(cJSON *r)
{
    const esp_app_desc_t *a = esp_app_get_description();
    cloud_stats_t q;
    uint32_t mqtt_up = 0, mqtt_down = 0, ppp = 0, hw = 0;
    cloud_get_queue_stats(&q);
    cloud_get_stats(&mqtt_up, &mqtt_down);
    cellular_get_stats(&ppp, &hw);

    cJSON_AddStringToObject(r, "fw", a->version);
    cJSON_AddNumberToObject(r, "up_s", (double)(esp_timer_get_time() / 1000000));
    cJSON_AddNumberToObject(r, "boots", g_boot_count);
    cJSON_AddStringToObject(r, "reset", diag_reset_str(esp_reset_reason()));
    cJSON_AddNumberToObject(r, "heap", heap_caps_get_free_size(MALLOC_CAP_INTERNAL));
    cJSON_AddNumberToObject(r, "heap_min", heap_caps_get_minimum_free_size(MALLOC_CAP_INTERNAL));
    cJSON_AddNumberToObject(r, "heap_big", heap_caps_get_largest_free_block(MALLOC_CAP_INTERNAL));
    cJSON_AddNumberToObject(r, "psram", heap_caps_get_free_size(MALLOC_CAP_SPIRAM));
    cJSON_AddBoolToObject(r, "ip", cellular_is_connected());
    cJSON_AddBoolToObject(r, "mqtt", cloud_is_connected());
    int dbm = supervision_cached_rssi();
    if (dbm != 0) {
        cJSON_AddNumberToObject(r, "rssi", dbm);                 // cache (F14) : jamais d'AT ici
    }
    cJSON_AddNumberToObject(r, "fix_age_s", gps_last_fix_age_s());   // -1 si jamais
    cJSON_AddNumberToObject(r, "mqtt_conn", mqtt_up);
    const char *job = radio_current_name();
    if (job != NULL && job[0] != '\0') {
        cJSON_AddStringToObject(r, "radio", job);                 // F15 : travail en cours
    }
    cJSON_AddNumberToObject(r, "ppp_restarts", ppp);
    cJSON_AddNumberToObject(r, "modem_resets", hw);
    cJSON_AddNumberToObject(r, "interval", session_get_interval());
    session_cfg_t c;
    session_get_config(&c);
    cJSON_AddNumberToObject(r, "wifi_passes", c.wifi_passes);
    cJSON_AddNumberToObject(r, "ble_ms", c.ble_ms);
    cJSON_AddBoolToObject(r, "passive_only", c.passive_only);
    cJSON_AddNumberToObject(r, "queue", q.queued);
    cJSON_AddNumberToObject(r, "sent", q.sent);
    cJSON_AddNumberToObject(r, "dropped", q.dropped);
    cJSON_AddNumberToObject(r, "rows", q.rows);
    cJSON_AddNumberToObject(r, "nofix", q.nofix);
    cJSON_AddNumberToObject(r, "failed", q.failed);
    cJSON_AddNumberToObject(r, "mqtt_restarts", supervision_mqtt_restarts());
}
