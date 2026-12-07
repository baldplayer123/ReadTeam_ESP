#include <inttypes.h>
#include <math.h>
#include <stdlib.h>
#include <string.h>
#include "cJSON.h"
#include "esp_app_desc.h"
#include "esp_check.h"
#include "esp_heap_caps.h"
#include "esp_log.h"
#include "esp_memory_utils.h"   // esp_ptr_external_ram
#include "esp_task_wdt.h"
#include "esp_timer.h"
#include "freertos/semphr.h"
#include "freertos/task.h"
#include "diag.h"
#include "cloud.h"
#include "cloud_priv.h"
#include "wigle.h"

// F12 : file des sessions et envoi. Pool de POOL emplacements alloué une fois (PSRAM) : scan_task
// écrit directement dans l'emplacement libre, cloud_task envoie la tête de file. Les données d'une
// session ne sont jamais copiées ; le mutex ne protège que l'ordre de la file.

#define POOL (CLOUD_QUEUE_LEN + 1)
_Static_assert(CLOUD_QUEUE_LEN >= 2, "la tête en cours d'envoi n'est jamais jetée : il faut au moins 2 places");
_Static_assert(POOL <= 255, "indices sur 8 bits");

static const char *TAG = "cloud";

static scan_session_t *s_pool;
static uint8_t s_order[CLOUD_QUEUE_LEN];        // indices du pool, du plus ancien au plus récent
static int s_count, s_filling, s_busy = -1;     // s_busy : emplacement en cours d'envoi
static SemaphoreHandle_t s_lock;
static TaskHandle_t s_task;
static char *s_buf;                             // MSG_MAX_BYTES, en PSRAM
static char s_hdr[400];                         // 2 lignes d'en-tête WiGLE (≈ 340 o)

// Reprise d'une session partiellement envoyée (F12-07) : curseurs gardés tant que l'id ne change pas.
static uint32_t s_cur_id = UINT32_MAX;
static int s_wi, s_bi, s_parts, s_rows, s_nofix;
static cloud_stats_t s_st;

// --- côté scan_task ---

scan_session_t *cloud_session_begin(void)
{
    if (s_pool == NULL) {
        ESP_LOGE(TAG, "file non initialisée (cloud_start() doit précéder session_start())");
        abort();
    }
    return &s_pool[s_filling];
}

void cloud_session_commit(void)
{
    xSemaphoreTake(s_lock, portMAX_DELAY);
    if (s_count == CLOUD_QUEUE_LEN) {                    // pleine : la plus ancienne non en cours d'envoi
        int k = (s_order[0] == s_busy) ? 1 : 0;
        s_st.dropped++;
        ESP_LOGW(TAG, "file pleine : session #%" PRIu32 " perdue (%" PRIu32 " au total)",
                 s_pool[s_order[k]].id, s_st.dropped);
        memmove(&s_order[k], &s_order[k + 1], (size_t)(s_count - k - 1));
        s_count--;
    }
    s_order[s_count++] = (uint8_t)s_filling;
    for (int i = 0; i < POOL; i++) {                     // prochain emplacement libre (il en reste un)
        bool used = (i == s_busy);
        for (int j = 0; j < s_count; j++) {
            used = used || (s_order[j] == i);
        }
        if (!used) {
            s_filling = i;
            break;
        }
    }
    int n = s_count;
    xSemaphoreGive(s_lock);
    ESP_LOGD(TAG, "session en file (%d/%d)", n, CLOUD_QUEUE_LEN);
    if (s_task) {
        xTaskNotifyGive(s_task);                         // envoi sans attendre le tour suivant
    }
}

// --- côté cloud_task ---

// Publie en QoS 1 et attend le PUBACK de CE message (F12-07).
static esp_err_t publish_wait(const char *topic, const char *data, int len)
{
    int mid = esp_mqtt_client_publish(g_mqtt, topic, data, len, 1, 0);
    if (mid < 0) {
        ESP_LOGW(TAG, "publication refusée (%d)", mid);   // -2 : outbox pleine
        return ESP_FAIL;
    }
    int64_t end = esp_timer_get_time() + (int64_t)PUBACK_TIMEOUT_MS * 1000;
    while (esp_timer_get_time() < end) {
        if (cloud_puback_seen(mid)) {
            return ESP_OK;
        }
        if (!cloud_is_connected()) {
            return ESP_ERR_INVALID_STATE;                // reprise au même message après reconnexion
        }
        xEventGroupWaitBits(s_eg, BIT_PUBACK, pdTRUE, pdFALSE, pdMS_TO_TICKS(1000));
        esp_task_wdt_reset();
    }
    return ESP_ERR_TIMEOUT;
}

static double r6(double x)
{
    return round(x * 1e6) / 1e6;
}

// Résumé JSON (F12-06), publié après le dernier message WiGLE.
static int summary_json(const scan_session_t *s, char *buf, size_t len)
{
    cJSON *r = cJSON_CreateObject();
    if (r == NULL) {
        return -1;
    }
    cJSON_AddNumberToObject(r, "id", s->id);
    cJSON_AddNumberToObject(r, "t", (double)s->start_utc);
    cJSON_AddNumberToObject(r, "dur_ms", s->duration_ms);
    cJSON_AddBoolToObject(r, "time_valid", s->time_valid);
    cJSON *fx = cJSON_AddArrayToObject(r, "fix");
    for (int i = 0; i < 3 && fx; i++) {
        cJSON *f = cJSON_CreateObject();
        if (f == NULL) {
            break;
        }
        cJSON_AddBoolToObject(f, "valid", s->fix[i].valid);
        cJSON_AddNumberToObject(f, "t_off", s->fix_t_off[i]);
        if (s->fix[i].valid) {
            cJSON_AddNumberToObject(f, "lat", r6(s->fix[i].lat));
            cJSON_AddNumberToObject(f, "lon", r6(s->fix[i].lon));
        }
        cJSON_AddItemToArray(fx, f);
    }
    cJSON_AddNumberToObject(r, "wifi", s->wifi_count);
    cJSON_AddNumberToObject(r, "wifi_ign", s->wifi_ignored);
    cJSON_AddNumberToObject(r, "ble", s->ble_count);
    cJSON_AddNumberToObject(r, "ble_ign", s->ble_ignored);
    cJSON_AddNumberToObject(r, "rows", s_rows);
    cJSON_AddNumberToObject(r, "nofix", s_nofix);
    cJSON_AddNumberToObject(r, "parts", s_parts);
    bool ok = cJSON_PrintPreallocated(r, buf, (int)len - 5, false);   // 5 o de marge demandés par cJSON
    cJSON_Delete(r);
    return ok ? (int)strlen(buf) : -1;
}

static int count_lines(const char *b, int n)
{
    int c = 0;
    while (n-- > 0) {
        c += (*b++ == '\n');
    }
    return c;
}

static esp_err_t send_session(const scan_session_t *s)
{
    if (s->id != s_cur_id) {                              // nouvelle session : curseurs à zéro
        s_cur_id = s->id;
        s_wi = s_bi = s_parts = s_rows = s_nofix = 0;
    } else {
        ESP_LOGI(TAG, "#%" PRIu32 " : reprise au message %d", s->id, s_parts + 1);
    }
    int64_t t0 = esp_timer_get_time();
    for (;;) {
        int wi = s_wi, bi = s_bi, skipped = 0;
        int len = wigle_chunk(s, &wi, &bi, s_buf, MSG_MAX_BYTES, &skipped);
        if (len == 0) {                                   // plus aucune ligne (le reste : sans position)
            s_nofix += skipped;
            s_wi = wi;
            s_bi = bi;
            break;
        }
        ESP_RETURN_ON_ERROR(publish_wait(TOPIC("wigle"), s_buf, len), TAG, "#%" PRIu32 " message %d",
                            s->id, s_parts + 1);
        s_wi = wi;                                        // les curseurs n'avancent qu'après le PUBACK
        s_bi = bi;
        s_parts++;
        s_nofix += skipped;
        s_rows += count_lines(s_buf, len) - 2;
        esp_task_wdt_reset();
    }
    int len = summary_json(s, s_buf, MSG_MAX_BYTES);
    if (len < 0) {
        ESP_LOGE(TAG, "#%" PRIu32 " : résumé impossible", s->id);
        return ESP_ERR_NO_MEM;
    }
    ESP_RETURN_ON_ERROR(publish_wait(TOPIC("sessions"), s_buf, len), TAG, "#%" PRIu32 " résumé", s->id);
    ESP_LOGI(TAG, "#%" PRIu32 " envoyée : %d lignes WiGLE en %d messages, %d sans position, %" PRId64 " ms",
             s->id, s_rows, s_parts, s_nofix, (esp_timer_get_time() - t0) / 1000);
    s_st.rows += (uint32_t)s_rows;
    s_st.nofix += (uint32_t)s_nofix;
    s_cur_id = UINT32_MAX;
    return ESP_OK;
}

static void cloud_task(void *arg)
{
    (void)arg;
    ESP_ERROR_CHECK(esp_task_wdt_add(NULL));
    bool stack_shown = false;
    for (;;) {
        esp_task_wdt_reset();
        if (!cloud_is_connected()) {
            ulTaskNotifyTake(pdTRUE, pdMS_TO_TICKS(1000));
            continue;
        }
        xSemaphoreTake(s_lock, portMAX_DELAY);
        s_busy = s_count ? s_order[0] : -1;
        xSemaphoreGive(s_lock);
        if (s_busy < 0) {
            ulTaskNotifyTake(pdTRUE, pdMS_TO_TICKS(1000));  // réveillée par cloud_session_commit()
            continue;
        }

        esp_err_t err = send_session(&s_pool[s_busy]);
        xSemaphoreTake(s_lock, portMAX_DELAY);
        if (err == ESP_OK) {                              // la tête n'a pas pu être jetée : c'est elle
            s_count--;
            memmove(s_order, s_order + 1, (size_t)s_count);
            s_st.sent++;
        }
        s_busy = -1;
        xSemaphoreGive(s_lock);
        if (err != ESP_OK) {
            s_st.failed++;
            vTaskDelay(pdMS_TO_TICKS(2000));
        } else if (!stack_shown) {
            diag_print_stack("cloud_task", NULL);        // F2-02 : après le premier envoi complet
            stack_shown = true;
        }
    }
}

esp_err_t cloud_queue_init(void)
{
    s_pool = heap_caps_calloc(POOL, sizeof(scan_session_t), MALLOC_CAP_SPIRAM);
    if (s_pool == NULL) {
        s_pool = heap_caps_calloc(POOL, sizeof(scan_session_t), MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT);
    }
    s_buf = heap_caps_malloc(MSG_MAX_BYTES, MALLOC_CAP_SPIRAM);
    if (s_buf == NULL) {
        s_buf = malloc(MSG_MAX_BYTES);
    }
    s_lock = xSemaphoreCreateMutex();
    ESP_RETURN_ON_FALSE(s_pool && s_buf && s_lock, ESP_ERR_NO_MEM, TAG, "file : %u o",
                        (unsigned)(POOL * sizeof(scan_session_t)));
    const esp_app_desc_t *a = esp_app_get_description();
    int n = snprintf(s_hdr, sizeof s_hdr,
                     "WigleWifi-1.6,appRelease=%s,model=ESP32-C5,release=%s,device=" DEVICE_ID ",display=,"
                     "board=" BOARD_NAME ",brand=Espressif,star=Sol,body=3,subBody=0\n"
                     "MAC,SSID,AuthMode,FirstSeen,Channel,Frequency,RSSI,CurrentLatitude,CurrentLongitude,"
                     "AltitudeMeters,AccuracyMeters,RCOIs,MfgrId,Type\n", a->version, a->idf_ver);
    ESP_RETURN_ON_FALSE(n > 0 && (size_t)n < sizeof s_hdr, ESP_ERR_INVALID_SIZE, TAG, "en-tête WiGLE");
    wigle_init(s_hdr);
    ESP_LOGI(TAG, "file : %d sessions + 1 en écriture, %u o chacune, %u o en %s", CLOUD_QUEUE_LEN,
             (unsigned)sizeof(scan_session_t), (unsigned)(POOL * sizeof(scan_session_t)),
             esp_ptr_external_ram(s_pool) ? "PSRAM" : "RAM interne");
    return ESP_OK;
}

esp_err_t cloud_task_start(void)
{
    return xTaskCreate(cloud_task, "cloud_task", CLOUD_TASK_STACK, NULL, CLOUD_TASK_PRIO, &s_task) == pdPASS
           ? ESP_OK : ESP_ERR_NO_MEM;
}

int cloud_queue_len(void)
{
    return s_count;
}

void cloud_get_queue_stats(cloud_stats_t *out)
{
    if (out) {
        *out = s_st;
        out->queued = (uint32_t)s_count;
    }
}
