#include <string.h>
#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"
#include "esp_timer.h"
#include "esp_log.h"
#include "cellular.h"
#include "cellular_priv.h"

// F5 : accès partagé au canal de commandes du modem (canal AT du CMUX), une commande à la fois.

static const char *TAG = "at";

static SemaphoreHandle_t s_at_mutex;
static volatile bool     s_recovering;          // raccourci lu sans verrou : le mutex reste la protection
static char              s_last_timeout[24];    // dernière commande expirée (W si elle se répète)
static int               s_timeout_repeat;

esp_err_t cellular_at_init(void)
{
    if (s_at_mutex == NULL) {
        s_at_mutex = xSemaphoreCreateMutex();
    }
    return s_at_mutex ? ESP_OK : ESP_ERR_NO_MEM;
}

void cellular_exclusive_begin(void)
{
    s_recovering = true;
    xSemaphoreTake(s_at_mutex, portMAX_DELAY);  // seul portMAX_DELAY admis : les autres rendent le
}                                               // mutex après au plus leur propre délai

void cellular_exclusive_end(void)
{
    xSemaphoreGive(s_at_mutex);
    s_recovering = false;
}

esp_err_t cellular_at(const char *cmd, char *resp, size_t len, uint32_t timeout_ms)
{
    esp_modem_dce_t *dce = cellular_dce();
    if (dce == NULL || s_at_mutex == NULL || s_recovering) {
        return ESP_ERR_INVALID_STATE;           // F5-03 : immédiat pendant une récupération
    }
    if (resp == NULL || len < CELLULAR_AT_BUF_LEN) {
        return ESP_ERR_INVALID_SIZE;            // esp_modem copie jusqu'à CELLULAR_AT_BUF_LEN octets
    }
    if (xSemaphoreTake(s_at_mutex, pdMS_TO_TICKS(timeout_ms)) != pdTRUE) {
        return ESP_ERR_TIMEOUT;
    }
    int64_t t0 = esp_timer_get_time();
    resp[0] = '\0';
    esp_err_t err = esp_modem_at(dce, cmd, resp, (int)timeout_ms);

    bool repeated = false;
    if (err == ESP_ERR_TIMEOUT) {
        repeated = strncmp(s_last_timeout, cmd, sizeof s_last_timeout - 1) == 0;
        s_timeout_repeat = repeated ? s_timeout_repeat + 1 : 1;
        strlcpy(s_last_timeout, cmd, sizeof s_last_timeout);
    } else if (err == ESP_OK) {
        s_last_timeout[0] = '\0';
        s_timeout_repeat = 0;
    }
    int repeat = s_timeout_repeat;
    xSemaphoreGive(s_at_mutex);

    ESP_LOGD(TAG, "%s -> %s en %lld ms : \"%s\"", cmd, esp_err_to_name(err),
             (long long)((esp_timer_get_time() - t0) / 1000), resp);
    if (repeated) {
        ESP_LOGW(TAG, "%s : délai dépassé %d fois de suite (%u ms)", cmd, repeat, (unsigned)timeout_ms);
    }
    return err;
}

int csq_to_dbm(int csq)
{
    if (csq < 0 || csq > 31) {
        return 0;                               // 99 = inconnu
    }
    return -113 + 2 * csq;                      // 0 -> -113 dBm, 31 -> -51 dBm
}

esp_err_t cellular_get_signal_dbm(int *dbm)
{
    esp_modem_dce_t *dce = cellular_dce();
    if (dce == NULL || s_at_mutex == NULL || s_recovering) {
        return ESP_ERR_INVALID_STATE;
    }
    if (xSemaphoreTake(s_at_mutex, pdMS_TO_TICKS(CELLULAR_CSQ_TIMEOUT_MS)) != pdTRUE) {
        return ESP_ERR_TIMEOUT;
    }
    int rssi = 99, ber = 99;
    esp_err_t err = esp_modem_get_signal_quality(dce, &rssi, &ber);
    xSemaphoreGive(s_at_mutex);
    if (err != ESP_OK) {
        return err;
    }
    if (rssi == 99) {
        return ESP_ERR_NOT_FOUND;
    }
    *dbm = csq_to_dbm(rssi);
    return ESP_OK;
}
