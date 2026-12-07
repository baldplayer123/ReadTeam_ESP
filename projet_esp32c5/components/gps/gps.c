#include <stdio.h>
#include <string.h>
#include <inttypes.h>
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "esp_timer.h"
#include "esp_log.h"
#include "app_config.h"
#include "cellular.h"   // canal AT partagé (F5)
#include "gps.h"

static const char *TAG = "gps";

static bool     s_on;               // allumage envoyé et accepté
static int64_t  s_on_us;            // instant de l'allumage (esp_timer)
static uint32_t s_hw_resets_at_on;  // redémarrages du modem au moment de l'allumage
static bool     s_first_fix;        // premier fix depuis l'allumage déjà journalisé
static volatile int64_t s_last_fix_us;   // instant du dernier fix valide (0 : jamais), pour status (F14)

int gps_last_fix_age_s(void)
{
    int64_t t = s_last_fix_us;
    return t == 0 ? -1 : (int)((esp_timer_get_time() - t) / 1000000);
}

static uint32_t modem_hw_resets(void)
{
    uint32_t reconnects, hw_resets;
    cellular_get_stats(&reconnects, &hw_resets);
    return hw_resets;
}

static esp_err_t gnss_power_on(void)
{
    char r[CELLULAR_AT_BUF_LEN];
    esp_err_t err = cellular_at(GNSS_CMD_ON, r, sizeof r, AT_TIMEOUT_MS);
    if (err == ESP_FAIL) {
        ESP_LOGW(TAG, "allumage refusé (déjà allumé ?) : \"%s\"", r);
        err = ESP_OK;
    }
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "allumage GNSS : %s", esp_err_to_name(err));
        return err;
    }
    s_on = true;
    s_on_us = esp_timer_get_time();
    s_hw_resets_at_on = modem_hw_resets();
    s_first_fix = false;
    ESP_LOGI(TAG, "GNSS allumé (%s)", GNSS_CMD_ON);
    return ESP_OK;
}

// Pas de fix : l'état d'alimentation du GNSS dit si le récepteur cherche encore ou s'il s'est éteint.
// Réponse A76xx : "+CGNSSPWR: <alim>,..." (alim 1 = allumé).
static void check_power_after_timeout(const char *last)
{
    char r[CELLULAR_AT_BUF_LEN] = "";           // cellular_at() peut échouer avant d'y écrire
    int on = -1;
    esp_err_t err = cellular_at(GNSS_CMD_STATUS, r, sizeof r, 500);   // court : borne F7-02
    if (err == ESP_OK) {
        const char *p = strstr(r, "+CGNSSPWR:");
        if (p == NULL || sscanf(p, "+CGNSSPWR: %d", &on) != 1) {
            on = -1;
        }
    }
    ESP_LOGW(TAG, "pas de fix : dernière réponse \"%s\", état GNSS \"%s\" (%s)", last, r,
             err == ESP_OK ? (on == 1 ? "allumé, recherche en cours" : on == 0 ? "ÉTEINT" : "?") : esp_err_to_name(err));
    if (on == 0) {
        gnss_power_on();
    }
}

esp_err_t gps_init(void)
{
    return gnss_power_on();
}

esp_err_t gps_read(gps_position_t *pos, int wait_s)
{
    char r[CELLULAR_AT_BUF_LEN];
    char last[CELLULAR_AT_BUF_LEN] = "";        // dernière réponse brute, pour le W sans fix
    int64_t t0 = esp_timer_get_time();
    int64_t end = t0 + (int64_t)wait_s * 1000000;

    memset(pos, 0, sizeof *pos);
    if (!s_on) {
        gnss_power_on();                            // échec journalisé ; on lit quand même
    } else if (modem_hw_resets() != s_hw_resets_at_on) {
        ESP_LOGW(TAG, "le modem a redémarré : GNSS rallumé");
        gnss_power_on();
    }

    for (;;) {
        // Au pire GNSS_READ_TIMEOUT_MS pour le mutex + autant pour la réponse : borne F7-02 tenue.
        esp_err_t err = cellular_at(GNSS_CMD_READ, r, sizeof r, GNSS_READ_TIMEOUT_MS);
        if (err == ESP_OK) {
            ESP_LOGD(TAG, "réponse brute \"%s\"", r);
            strlcpy(last, r, sizeof last);
            if (!gps_parse(r, pos)) {
                ESP_LOGW(TAG, "réponse illisible \"%s\"", r);
            } else if (pos->valid) {
                int64_t now = esp_timer_get_time();
                s_last_fix_us = now;
                if (!s_first_fix) {
                    s_first_fix = true;
                    ESP_LOGI(TAG, "premier fix %lld s après l'allumage du GNSS (%lld s après le démarrage) : \"%s\"",
                             (long long)((now - s_on_us) / 1000000), (long long)(now / 1000000), r);
                }
                ESP_LOGI(TAG, "fix %.6f,%.6f alt %.0f m, %u sat, HDOP %.1f, en %lld ms", pos->lat, pos->lon,
                         (double)pos->alt_m, pos->n_sat, (double)pos->hdop, (long long)((now - t0) / 1000));
                return ESP_OK;
            }
        } else {
            ESP_LOGD(TAG, "%s -> %s", GNSS_CMD_READ, esp_err_to_name(err));
            strlcpy(last, esp_err_to_name(err), sizeof last);
        }
        int64_t left_ms = (end - esp_timer_get_time()) / 1000;
        if (left_ms <= 0) {
            break;
        }
        vTaskDelay(pdMS_TO_TICKS(left_ms < 1000 ? left_ms : 1000));
    }
    pos->valid = false;
    if (wait_s == 0) {                          // lecture unique (positions 1 et 2 d'une session)
        ESP_LOGD(TAG, "pas de fix (lecture unique) : \"%s\"", last);
        return ESP_ERR_TIMEOUT;
    }
    ESP_LOGW(TAG, "pas de fix en %d s", wait_s);
    check_power_after_timeout(last);
    return ESP_ERR_TIMEOUT;
}
