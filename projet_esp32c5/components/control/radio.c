#include <string.h>
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "freertos/event_groups.h"
#include "freertos/semphr.h"
#include "esp_wifi.h"
#include "esp_timer.h"
#include "esp_task_wdt.h"
#include "esp_netif.h"
#include "esp_log.h"
#include "radio.h"
#include "cloud.h"
#include "app_config.h"   // WIFI_COUNTRY, SESSION_MAX_MS, RADIO_*, AP_*

// F15 : arbitre de la radio (propriétaire unique) et file de travaux FIFO.
// Le scan détient la radio par défaut ; un travail la lui emprunte, puis elle lui est rendue.

#define RADIO_HELD  (1u << 0)   // un travail possède (ou réclame) la radio
#define SCAN_PARKED (1u << 1)   // scan_task est garée, hors de tout appel esp_wifi

static const char *TAG = "radio";

static EventGroupHandle_t g_eg;
static SemaphoreHandle_t g_qlock;
static radio_job_t s_q[RADIO_QUEUE_LEN];
static int s_head, s_tail;
static TaskHandle_t s_task;
static volatile bool s_stop;
static esp_timer_handle_t s_deadline;
static char s_cur[16];

void radio_scan_gate(void)
{
    if (g_eg == NULL) {
        return;
    }
    while ((xEventGroupGetBits(g_eg) & RADIO_HELD) != 0) {
        xEventGroupSetBits(g_eg, SCAN_PARKED);
        // Attente BLOQUANTE : xEventGroupWaitBits attend qu'un bit passe à 1 ; RADIO_HELD l'est
        // déjà, donc l'appeler ici ne bloquait pas (boucle active, IDLE affamée -> TWDT).
        // vTaskDelay rend la main à l'ordonnanceur ; le watchdog est nourri à chaque tour.
        vTaskDelay(pdMS_TO_TICKS(250));
        esp_task_wdt_reset();
    }
    xEventGroupClearBits(g_eg, SCAN_PARKED);
}

bool radio_should_stop(void)
{
    return s_stop;
}

bool radio_is_busy(void)
{
    return g_eg != NULL && (xEventGroupGetBits(g_eg) & RADIO_HELD) != 0;
}

const char *radio_current_name(void)
{
    return s_cur;
}

void radio_wdt_reset(void)
{
    esp_task_wdt_reset();
}

void radio_touch(uint32_t s)
{
    if (s == 0 || s_deadline == NULL) {
        return;
    }
    esp_timer_stop(s_deadline);
    esp_timer_start_once(s_deadline, (uint64_t)s * 1000000ULL);
}

void radio_stop_current(void)
{
    s_stop = true;
    if (s_task != NULL) {
        xTaskNotifyGive(s_task);
    }
}

static void deadline_cb(void *arg)
{
    (void)arg;
    s_stop = true;
}

esp_err_t radio_submit(const radio_job_t *job)
{
    if (job == NULL || job->run == NULL || job->name == NULL) {
        return ESP_ERR_INVALID_ARG;
    }
    if (g_qlock == NULL || s_task == NULL) {
        return ESP_ERR_INVALID_STATE;
    }
    esp_err_t err = ESP_FAIL;
    xSemaphoreTake(g_qlock, portMAX_DELAY);
    int next = (s_tail + 1) % RADIO_QUEUE_LEN;
    if (next != s_head) {
        s_q[s_tail] = *job;
        s_tail = next;
        err = ESP_OK;
    }
    xSemaphoreGive(g_qlock);
    if (err == ESP_OK) {
        xTaskNotifyGive(s_task);
    } else {
        ESP_LOGW(TAG, "file de travaux pleine, \"%s\" refusé", job->name);
    }
    return err;
}

static bool dequeue(radio_job_t *out)
{
    bool ok = false;
    xSemaphoreTake(g_qlock, portMAX_DELAY);
    if (s_head != s_tail) {
        *out = s_q[s_head];
        s_head = (s_head + 1) % RADIO_QUEUE_LEN;
        ok = true;
    }
    xSemaphoreGive(g_qlock);
    return ok;
}

// Filet : la radio revient toujours à l'état du scan, même si le travail a échoué.
static void restore_scan_wifi(void)
{
    esp_err_t e = esp_wifi_set_mode(WIFI_MODE_STA);
    if (e != ESP_OK) {
        ESP_LOGW(TAG, "retour en STA : %s", esp_err_to_name(e));
    }
    e = esp_wifi_set_country_code(WIFI_COUNTRY, true);
    if (e != ESP_OK) {
        ESP_LOGW(TAG, "pays : %s", esp_err_to_name(e));
    }
    e = esp_wifi_set_band_mode(WIFI_BAND_MODE_AUTO);
    if (e != ESP_OK) {
        ESP_LOGW(TAG, "bandes : %s", esp_err_to_name(e));
    }
}

static void run_job(const radio_job_t *j)
{
    s_stop = false;
    strlcpy(s_cur, j->name, sizeof s_cur);
    xEventGroupSetBits(g_eg, RADIO_HELD);

    if ((xEventGroupWaitBits(g_eg, SCAN_PARKED, pdFALSE, pdTRUE,
                             pdMS_TO_TICKS(SESSION_MAX_MS + 5000)) & SCAN_PARKED) == 0) {
        ESP_LOGW(TAG, "%s : scan_task pas garée dans le délai, on continue", s_cur);
    }

    if (j->needs != WIFI_MODE_NULL) {
        esp_err_t e = esp_wifi_set_mode(j->needs);
        if (e != ESP_OK) {
            ESP_LOGW(TAG, "%s : mode %d refusé (%s)", s_cur, (int)j->needs, esp_err_to_name(e));
        }
    }
    if (j->max_s) {
        esp_timer_start_once(s_deadline, (uint64_t)j->max_s * 1000000ULL);
    }
    ESP_LOGI(TAG, "travail \"%s\" : radio acquise", s_cur);

    esp_err_t err = j->run(j->arg);

    esp_timer_stop(s_deadline);
    restore_scan_wifi();
    xEventGroupClearBits(g_eg, RADIO_HELD);
    ESP_LOGI(TAG, "travail \"%s\" : terminé (%s)", s_cur, esp_err_to_name(err));
    cloud_publish_job_state(s_cur, err);

    s_cur[0] = '\0';
}

static void radio_task(void *arg)
{
    (void)arg;
    esp_task_wdt_add(NULL);
    radio_job_t job;
    for (;;) {
        ulTaskNotifyTake(pdTRUE, pdMS_TO_TICKS(5000));
        esp_task_wdt_reset();
        while (dequeue(&job)) {
            run_job(&job);
        }
    }
}

esp_err_t radio_start(void)
{
    if (s_task != NULL) {
        return ESP_OK;
    }
    g_eg = xEventGroupCreate();
    g_qlock = xSemaphoreCreateMutex();
    if (g_eg == NULL || g_qlock == NULL) {
        return ESP_ERR_NO_MEM;
    }
    const esp_timer_create_args_t targs = {
        .callback = deadline_cb,
        .name = "radio_dl",
    };
    if (esp_timer_create(&targs, &s_deadline) != ESP_OK) {
        return ESP_ERR_NO_MEM;
    }
    // netifs créés une fois pour toutes avant tout changement de mode (le scan n'en crée aucun).
    if (esp_netif_create_default_wifi_sta() == NULL) {
        ESP_LOGW(TAG, "netif STA non créé : le travail sta sera indisponible");
    }
    if (esp_netif_create_default_wifi_ap() == NULL) {
        ESP_LOGW(TAG, "netif AP non créé : le portail sera indisponible");
    }
    BaseType_t ok = xTaskCreate(radio_task, "radio_task", RADIO_TASK_STACK, NULL, RADIO_TASK_PRIO, &s_task);
    if (ok != pdPASS) {
        s_task = NULL;
        return ESP_ERR_NO_MEM;
    }
    ESP_LOGI(TAG, "arbitre prêt (%d emplacements, pile %d o)", RADIO_QUEUE_LEN, RADIO_TASK_STACK);
    return ESP_OK;
}
