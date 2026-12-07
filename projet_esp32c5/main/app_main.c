#include <stdlib.h>
#include <string.h>
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "esp_log.h"
#include "esp_system.h"
#include "nvs_flash.h"
#include "diag.h"
#include "cellular.h"
#include "gps.h"

static const char *TAG = "main";

void app_main(void);   // pas de prototype public dans ESP-IDF : requis par -Wmissing-prototypes

static void nvs_init(void)
{
    esp_err_t err = nvs_flash_init();
    if (err == ESP_ERR_NVS_NO_FREE_PAGES || err == ESP_ERR_NVS_NEW_VERSION_FOUND) {
        ESP_LOGW(TAG, "NVS à effacer (%s)", esp_err_to_name(err));
        ESP_ERROR_CHECK(nvs_flash_erase());
        err = nvs_flash_init();
    }
    ESP_ERROR_CHECK(err);
}

// F1-04 : passe en DEBUG les TAGs listés dans CONFIG_APP_LOG_DEBUG_TAGS ("gps,cellular").
static void apply_debug_tags(void)
{
    char buf[sizeof CONFIG_APP_LOG_DEBUG_TAGS];
    strlcpy(buf, CONFIG_APP_LOG_DEBUG_TAGS, sizeof buf);
    char *save = NULL;
    for (char *t = strtok_r(buf, ", ", &save); t != NULL; t = strtok_r(NULL, ", ", &save)) {
        esp_log_level_set(t, ESP_LOG_DEBUG);
        ESP_LOGI(TAG, "TAG \"%s\" en DEBUG", t);
    }
}

#if CONFIG_APP_SELFTEST
// F1-05 : une ligne W doit se retrouver dans le tampon des erreurs récentes.
static void selftest_f1(void)
{
    ESP_LOGW(TAG, "selftest F1-05 : ligne W de test");
    char lines[2][DIAG_ERR_LINE_LEN];
    int n = diag_recent_errors(lines, 2);
    bool ok = n > 0 && strstr(lines[n - 1], "selftest F1-05") != NULL;
    if (ok) {
        ESP_LOGI(TAG, "selftest F1-05 OK : \"%s\"", lines[n - 1]);
    } else {
        ESP_LOGE(TAG, "selftest F1-05 ÉCHEC (%d ligne(s) capturée(s))", n);
    }
}
#endif

#if CONFIG_APP_F1_RESET_TEST
// F1-T2 : POWERON -> esp_restart() (reset SW) -> abort() (reset PANIC) -> démarrage normal.
static void f1_reset_test(void)
{
    esp_reset_reason_t r = esp_reset_reason();
    if (r == ESP_RST_POWERON) {
        ESP_LOGW(TAG, "test F1-T2 : esp_restart() dans 3 s");
        vTaskDelay(pdMS_TO_TICKS(3000));
        esp_restart();
    } else if (r == ESP_RST_SW) {
        ESP_LOGW(TAG, "test F1-T2 : abort() dans 3 s");
        vTaskDelay(pdMS_TO_TICKS(3000));
        abort();
    }
    ESP_LOGI(TAG, "test F1-T2 terminé");
}
#endif

void app_main(void)
{
    diag_log_capture_start();                       // F1-05, avant tout autre log applicatif
    nvs_init();
    diag_print_boot_info(diag_boot_count_increment());
    apply_debug_tags();

#if CONFIG_APP_SELFTEST
    selftest_f1();
#endif
#if CONFIG_APP_F1_RESET_TEST
    f1_reset_test();
#endif

    // Squelettes : chacun émet une ligne D (sert au test F1-T3).
    ESP_ERROR_CHECK(cellular_start());
    ESP_ERROR_CHECK(gps_init());

    ESP_LOGI(TAG, "démarrage terminé");
}
