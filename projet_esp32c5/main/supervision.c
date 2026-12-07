#include <inttypes.h>
#include "esp_heap_caps.h"
#include "esp_log.h"
#include "esp_system.h"
#include "esp_timer.h"
#include "app_config.h"
#include "cellular.h"
#include "cloud.h"
#include "diag.h"
#include "gps.h"
#include "session.h"
#include "status.h"

// F14 : supervision, appelée chaque seconde par la boucle de main (pas par cloud_task : la lecture
// du signal passe par le canal AT, et main n'est pas inscrite au watchdog, comme cellular_supervise).

static const char *TAG = "sup";

static volatile int s_rssi_dbm;                 // lu par status (tâche MQTT) : jamais d'AT là-bas
static volatile uint32_t s_mqtt_restarts;
static int64_t s_low_since, s_mqtt_lost_since, s_next_signal, s_next_health;

int supervision_cached_rssi(void)
{
    return s_rssi_dbm;
}

uint32_t supervision_mqtt_restarts(void)
{
    return s_mqtt_restarts;
}

static void health_line(int64_t now)
{
    cloud_stats_t q;
    uint32_t mq_up = 0, mq_down = 0, ppp = 0, hw = 0;
    cloud_get_queue_stats(&q);
    cloud_get_stats(&mq_up, &mq_down);
    cellular_get_stats(&ppp, &hw);
    // Format stable, lu par tools/analyse_log.py.
    ESP_LOGI(TAG, "santé up=%" PRId64 "s ip=%d mqtt=%d rssi=%d fix=%ds int=%" PRIu32 "s q=%" PRIu32
             " sent=%" PRIu32 " lost=%" PRIu32 " fail=%" PRIu32 " rows=%" PRIu32 " nofix=%" PRIu32
             " mq=%" PRIu32 "/%" PRIu32 " ppp=%" PRIu32 " hw=%" PRIu32,
             now / 1000000, cellular_is_connected(), cloud_is_connected(), s_rssi_dbm, gps_last_fix_age_s(),
             session_get_interval(), q.queued, q.sent, q.dropped, q.failed, q.rows, q.nofix, mq_up, mq_down,
             ppp, hw);
    diag_print_mem("santé");
}

void supervision_tick(void)
{
    int64_t now = esp_timer_get_time();

    if (now >= s_next_signal) {                                  // signal : une fois par minute
        s_next_signal = now + (int64_t)SIGNAL_PERIOD_S * 1000000;
        int dbm;
        if (cellular_is_connected() && cellular_get_signal_dbm(&dbm) == ESP_OK && dbm != 0) {
            s_rssi_dbm = dbm;
        }
    }

    if (s_next_health == 0) {
        s_next_health = now + (int64_t)HEALTH_PERIOD_S * 1000000;
    } else if (now >= s_next_health) {                           // F14-03
        s_next_health += (int64_t)HEALTH_PERIOD_S * 1000000;
        health_line(now);
    }

    size_t big = heap_caps_get_largest_free_block(MALLOC_CAP_INTERNAL);   // F14-05
    if (big >= HEAP_CRIT_BYTES) {
        if (s_low_since != 0) {
            ESP_LOGI(TAG, "plus gros bloc revenu à %u o", (unsigned)big);
        }
        s_low_since = 0;
    } else if (s_low_since == 0) {
        s_low_since = now;
        ESP_LOGW(TAG, "plus gros bloc libre %u o < %d o : redémarrage dans %d s s'il ne remonte pas",
                 (unsigned)big, HEAP_CRIT_BYTES, HEAP_CRIT_WAIT_S);
    } else if (now - s_low_since > (int64_t)HEAP_CRIT_WAIT_S * 1000000) {
        ESP_LOGE(TAG, "RAM interne fragmentée depuis %d s (plus gros bloc %u o) : redémarrage", HEAP_CRIT_WAIT_S,
                 (unsigned)big);
        diag_print_mem("avant redémarrage");
        esp_restart();
    }

    if (!cellular_is_connected() || cloud_is_connected()) {        // F14-06
        s_mqtt_lost_since = 0;
    } else if (s_mqtt_lost_since == 0) {
        s_mqtt_lost_since = now;
    } else if (now - s_mqtt_lost_since > (int64_t)MQTT_RESTART_AFTER_S * 1000000) {
        s_mqtt_restarts++;
        ESP_LOGW(TAG, "IP sans MQTT depuis %d s : relance du client (n°%" PRIu32 ")", MQTT_RESTART_AFTER_S,
                 s_mqtt_restarts);
        if (cloud_restart() != ESP_OK) {
            ESP_LOGE(TAG, "relance du client MQTT impossible");
        }
        s_mqtt_lost_since = now;
    }
}
