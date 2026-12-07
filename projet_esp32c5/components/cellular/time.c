#include <stdio.h>
#include <string.h>
#include <time.h>
#include <sys/time.h>
#include "esp_netif_sntp.h"
#include "esp_check.h"
#include "esp_log.h"
#include "app_config.h"
#include "cellular.h"

// F6 : heure système UTC. SNTP par la 4G, horloge du modem (AT+CCLK?) en secours.

static const char *TAG = "time";

#define EPOCH_2025 1735689600LL                 // 2025-01-01 00:00:00 UTC : en dessous, heure non réglée

static bool s_started;

static void log_utc(const char *source, time_t t)
{
    struct tm tm;
    gmtime_r(&t, &tm);
    ESP_LOGI(TAG, "heure réglée (%s) : %04d-%02d-%02d %02d:%02d:%02d UTC (%lld)", source,
             tm.tm_year + 1900, tm.tm_mon + 1, tm.tm_mday, tm.tm_hour, tm.tm_min, tm.tm_sec, (long long)t);
}

static void on_sync(struct timeval *tv)
{
    log_utc("SNTP", tv->tv_sec);
}

void time_start(void)
{
    if (s_started) {
        return;                                 // une seule initialisation : le client se relance seul
    }
    esp_sntp_config_t c = ESP_NETIF_SNTP_DEFAULT_CONFIG(SNTP_SERVER);
    c.sync_cb = on_sync;
    if (esp_netif_sntp_init(&c) == ESP_OK) {
        s_started = true;
        ESP_LOGI(TAG, "SNTP démarré (%s)", SNTP_SERVER);
    } else {
        ESP_LOGE(TAG, "SNTP : initialisation impossible");
    }
}

esp_err_t time_sync_wait(uint32_t ms)
{
    if (!s_started) {
        return ESP_ERR_INVALID_STATE;
    }
    return esp_netif_sntp_sync_wait(pdMS_TO_TICKS(ms));
}

bool time_is_valid(void)
{
    return (long long)time(NULL) > EPOCH_2025;
}

// Jours depuis 1970-01-01 pour une date du calendrier grégorien (algorithme « days from civil »).
// Calcul pur : ne dépend pas du fuseau horaire du système, contrairement à mktime().
static long long days_from_civil(int y, int m, int d)
{
    y -= m <= 2;
    const int era = (y >= 0 ? y : y - 399) / 400;
    const int yoe = y - era * 400;                                   // [0, 399]
    const int doy = (153 * (m + (m > 2 ? -3 : 9)) + 2) / 5 + d - 1;  // [0, 365]
    const int doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;           // [0, 146096]
    return (long long)era * 146097 + doe - 719468;
}

bool cclk_parse(const char *r, time_t *out)
{
    // "+CCLK: \"26/12/07,13:33:00+04\"" : heure locale du réseau, fuseau en quarts d'heure.
    int yy, MM, dd, hh, mm, ss, tz;
    const char *p = r ? strstr(r, "+CCLK:") : NULL;
    if (p == NULL || sscanf(p, "+CCLK: \"%d/%d/%d,%d:%d:%d%d\"", &yy, &MM, &dd, &hh, &mm, &ss, &tz) != 7) {
        return false;
    }
    // Années acceptées : 2025..2069. Un modem jamais réglé par le réseau renvoie 80/01/06 (époque GPS,
    // 1980) ou 70/01/01 : sur deux chiffres, ces valeurs se liraient 2080 / 2070, d'où la borne haute.
    if (yy < 25 || yy > 69 || MM < 1 || MM > 12 || dd < 1 || dd > 31 ||
        hh > 23 || mm > 59 || ss > 60 || tz < -48 || tz > 56) {
        return false;
    }
    long long t = days_from_civil(2000 + yy, MM, dd) * 86400LL + hh * 3600LL + mm * 60LL + ss;
    *out = (time_t)(t - tz * 15LL * 60);       // heure locale -> UTC
    return true;
}

esp_err_t time_from_modem(void)
{
    char r[CELLULAR_AT_BUF_LEN];
    time_t t;
    ESP_RETURN_ON_ERROR(cellular_at("AT+CCLK?", r, sizeof r, TIME_CCLK_TIMEOUT_MS), TAG, "AT+CCLK?");
    ESP_LOGD(TAG, "CCLK brut : \"%s\"", r);
    if (!cclk_parse(r, &t)) {
        ESP_LOGW(TAG, "horloge du modem non plausible (\"%s\")", r);
        return ESP_ERR_INVALID_RESPONSE;
    }
    struct timeval tv = {.tv_sec = t};
    settimeofday(&tv, NULL);
    ESP_LOGW(TAG, "repli : heure prise sur le modem (NITZ)");
    log_utc("modem", t);
    return ESP_OK;
}
