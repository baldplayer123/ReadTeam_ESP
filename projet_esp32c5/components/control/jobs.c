#include <stdbool.h>
#include <stdint.h>
#include <string.h>
#include "esp_log.h"
#include "esp_wifi.h"
#include "esp_event.h"
#include "esp_netif.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "freertos/event_groups.h"
#include "radio.h"
#include "jobs.h"
#include "portal.h"
#include "app_config.h"

// F15 : travaux exécutés par radio_task. Ils ne touchent ni au mode Wi-Fi (fait par l'arbitre)
// ni au scan : ils utilisent la radio qui leur est prêtée, puis rendent la main.

static const char *TAG = "jobs";

/* ------------------------------ Portail ------------------------------- */

struct portal_arg {
    char ssid[33];
};

static struct portal_arg s_evil_arg;

static esp_err_t job_evil(void *arg)
{
    const struct portal_arg *a = (const struct portal_arg *)arg;
    const char *ssid = (a != NULL) ? a->ssid : AP_SSID;
    esp_err_t e = portal_wifi_start(ssid, 0);
    if (e != ESP_OK) {
        return e;
    }
    e = portal_dns_start();
    if (e != ESP_OK) {
        portal_wifi_stop();
        return e;
    }
    e = portal_http_start();
    if (e != ESP_OK) {
        portal_dns_stop();
        portal_wifi_stop();
        return e;
    }
    ESP_LOGW(TAG, "evil twin : SoftAP \"%s\" en 192.168.4.1 (lab uniquement)", ssid);
    while (!radio_should_stop()) {
        if (portal_idle_s() >= (uint32_t)MAINT_TIMEOUT_S) {
            ESP_LOGI(TAG, "portail inactif depuis %d s : fermeture", MAINT_TIMEOUT_S);
            break;
        }
        vTaskDelay(pdMS_TO_TICKS(500));
        radio_wdt_reset();
    }
    portal_http_stop();
    portal_dns_stop();
    portal_wifi_stop();
    return ESP_OK;
}

/* ------------------------------- Pause -------------------------------- */

static esp_err_t job_idle(void *arg)
{
    (void)arg;
    while (!radio_should_stop()) {
        vTaskDelay(pdMS_TO_TICKS(500));
        radio_wdt_reset();
    }
    return ESP_OK;
}

/* -------------------------------- STA --------------------------------- */

#define BIT_GOT_IP  (1u << 0)
#define BIT_FAIL    (1u << 1)

struct sta_arg {
    char ssid[33];
    char pass[64];
    uint32_t timeout_s;
};

static struct sta_arg s_sta_arg;          // une seule connexion STA à la fois (file FIFO)
static EventGroupHandle_t s_sta_eg;

static void on_wifi_event(void *arg, esp_event_base_t base, int32_t id, void *data)
{
    (void)arg; (void)base; (void)data;
    if (id == WIFI_EVENT_STA_DISCONNECTED && s_sta_eg != NULL) {
        xEventGroupSetBits(s_sta_eg, BIT_FAIL);
    }
}

static void on_ip_event(void *arg, esp_event_base_t base, int32_t id, void *data)
{
    (void)arg; (void)base; (void)data;
    if (id == IP_EVENT_STA_GOT_IP && s_sta_eg != NULL) {
        xEventGroupSetBits(s_sta_eg, BIT_GOT_IP);
    }
}

static esp_err_t job_sta(void *arg)
{
    const struct sta_arg *a = arg;
    esp_err_t err = ESP_ERR_NO_MEM;

    s_sta_eg = xEventGroupCreate();
    if (s_sta_eg == NULL) {
        return ESP_ERR_NO_MEM;
    }
    err = esp_event_handler_register(WIFI_EVENT, WIFI_EVENT_STA_DISCONNECTED, on_wifi_event, NULL);
    if (err != ESP_OK) {
        vEventGroupDelete(s_sta_eg);
        s_sta_eg = NULL;
        return err;
    }
    err = esp_event_handler_register(IP_EVENT, IP_EVENT_STA_GOT_IP, on_ip_event, NULL);
    if (err != ESP_OK) {
        esp_event_handler_unregister(WIFI_EVENT, WIFI_EVENT_STA_DISCONNECTED, on_wifi_event);
        vEventGroupDelete(s_sta_eg);
        s_sta_eg = NULL;
        return err;
    }

    wifi_config_t w = { 0 };
    strlcpy((char *)w.sta.ssid, a->ssid, sizeof w.sta.ssid);
    strlcpy((char *)w.sta.password, a->pass, sizeof w.sta.password);
    w.sta.threshold.authmode = WIFI_AUTH_OPEN;

    err = esp_wifi_set_config(WIFI_IF_STA, &w);
    if (err != ESP_OK) {
        goto done;
    }
    ESP_LOGW(TAG, "STA \"%s\" : tentative (le scan est en pause)", a->ssid);
    err = esp_wifi_connect();
    if (err != ESP_OK) {
        goto done;
    }

    int64_t deadline = esp_timer_get_time() + (int64_t)a->timeout_s * 1000000;
    err = ESP_ERR_TIMEOUT;
    while (esp_timer_get_time() < deadline) {
        EventBits_t b = xEventGroupWaitBits(s_sta_eg, BIT_GOT_IP | BIT_FAIL, pdTRUE, pdFALSE,
                                            pdMS_TO_TICKS(1000));
        if (b & BIT_GOT_IP) {
            err = ESP_OK;
            break;
        }
        if (b & BIT_FAIL) {
            err = ESP_FAIL;
            break;
        }
        if (radio_should_stop()) {
            break;
        }
        radio_wdt_reset();
    }
    ESP_LOGI(TAG, "STA \"%s\" : %s", a->ssid, esp_err_to_name(err));

done:
    // Désabonner AVANT de déconnecter : sinon l'évènement DISCONNECTED peut arriver sur un groupe détruit.
    esp_event_handler_unregister(IP_EVENT, IP_EVENT_STA_GOT_IP, on_ip_event);
    esp_event_handler_unregister(WIFI_EVENT, WIFI_EVENT_STA_DISCONNECTED, on_wifi_event);
    esp_wifi_disconnect();
    wifi_config_t clear = { 0 };                       // évite une reconnexion automatique après le travail
    esp_wifi_set_config(WIFI_IF_STA, &clear);
    vEventGroupDelete(s_sta_eg);
    s_sta_eg = NULL;
    esp_netif_t *ppp = esp_netif_get_handle_from_ifkey("PPP");
    if (ppp != NULL) {
        esp_netif_set_default_netif(ppp);              // la 4G redevient la route par défaut (F15-T5)
    }
    return err;
}

/* ------------------------------ Soumissions --------------------------- */

esp_err_t job_submit_evil(const char *ssid, uint32_t dur_s)
{
    if (ssid == NULL || ssid[0] == '\0' || strlen(ssid) > 32) {
        return ESP_ERR_INVALID_ARG;
    }
    strlcpy(s_evil_arg.ssid, ssid, sizeof s_evil_arg.ssid);
    const radio_job_t job = {
        .name = "evil",
        .needs = WIFI_MODE_APSTA,
        .run = job_evil,
        .arg = &s_evil_arg,
        .max_s = dur_s ? dur_s : MAINT_TIMEOUT_S,
    };
    return radio_submit(&job);
}

esp_err_t job_submit_pause(void)
{
    const radio_job_t job = {
        .name = "pause",
        .needs = WIFI_MODE_STA,
        .run = job_idle,
        .arg = NULL,
        .max_s = 0,
    };
    return radio_submit(&job);
}

esp_err_t job_submit_sta(const char *ssid, const char *pass, uint32_t timeout_s)
{
    if (ssid == NULL || ssid[0] == '\0' || strlen(ssid) > 32) {
        return ESP_ERR_INVALID_ARG;
    }
    if (pass != NULL && strlen(pass) > 63) {
        return ESP_ERR_INVALID_ARG;
    }
    memset(&s_sta_arg, 0, sizeof s_sta_arg);
    strlcpy(s_sta_arg.ssid, ssid, sizeof s_sta_arg.ssid);
    if (pass != NULL) {
        strlcpy(s_sta_arg.pass, pass, sizeof s_sta_arg.pass);
    }
    s_sta_arg.timeout_s = timeout_s ? timeout_s : STA_TIMEOUT_S;
    const radio_job_t job = {
        .name = "sta",
        .needs = WIFI_MODE_APSTA,
        .run = job_sta,
        .arg = &s_sta_arg,
        .max_s = s_sta_arg.timeout_s + 5,
    };
    return radio_submit(&job);
}
