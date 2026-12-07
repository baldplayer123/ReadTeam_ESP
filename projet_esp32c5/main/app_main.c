#include <inttypes.h>
#include <stdlib.h>
#include <string.h>
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "esp_log.h"
#include "esp_system.h"
#include "esp_heap_caps.h"
#if CONFIG_HEAP_TRACING_STANDALONE
#include "esp_heap_trace.h"
#endif
#include "nvs_flash.h"
#include "esp_netif.h"
#include "esp_event.h"
#include "app_config.h"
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

#if CONFIG_APP_SELFTEST
// F2-T4 : une allocation impossible est journalisée (E diag) et le NULL est traité.
// 2 Mo en RAM *interne* : un malloc() ordinaire de 2 Mo réussirait en PSRAM.
static void selftest_f2_alloc_fail(void)
{
    void *p = heap_caps_malloc(2 * 1024 * 1024, MALLOC_CAP_INTERNAL);
    if (p == NULL) {
        ESP_LOGI(TAG, "selftest F2-T4 OK : NULL traité, voir la ligne E diag ci-dessus");
    } else {
        ESP_LOGE(TAG, "selftest F2-T4 ÉCHEC : allocation inattendue");
        heap_caps_free(p);
    }
}

#if CONFIG_HEAP_TRACING_STANDALONE
// F2-T2 : la méthode de recherche de fuite repère un malloc(1024) jamais libéré.
static void selftest_f2_leak(void)
{
    static heap_trace_record_t rec[32];             // RAM interne, debug uniquement
    ESP_ERROR_CHECK(heap_trace_init_standalone(rec, 32));
    ESP_ERROR_CHECK(heap_trace_start(HEAP_TRACE_LEAKS));
    void *leak = malloc(1024);                      // fuite volontaire
    ESP_ERROR_CHECK(heap_trace_stop());

    bool found = false;
    size_t n = heap_trace_get_count();
    for (size_t i = 0; i < n && !found; i++) {
        heap_trace_record_t r;
        if (heap_trace_get(i, &r) == ESP_OK && r.address == leak && r.size == 1024 && !r.freed) {
            found = true;
        }
    }
    heap_trace_dump();
    if (found) {
        ESP_LOGI(TAG, "selftest F2-T2 OK : fuite de 1024 o repérée à %p", leak);
    } else {
        ESP_LOGE(TAG, "selftest F2-T2 ÉCHEC : fuite non repérée (%u enregistrement(s))", (unsigned)n);
    }
    free(leak);                                     // on ne garde pas la fuite
}
#endif
#endif // CONFIG_APP_SELFTEST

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
    diag_init();                                    // F2-05 : allocations échouées journalisées
    nvs_init();
    diag_print_boot_info(diag_boot_count_increment());
    apply_debug_tags();

#if CONFIG_APP_SELFTEST
    selftest_f1();
    selftest_f2_alloc_fail();
#if CONFIG_HEAP_TRACING_STANDALONE
    selftest_f2_leak();
#endif
#endif
#if CONFIG_APP_F1_RESET_TEST
    f1_reset_test();
#endif

    // F3 : liaison 4G. Un échec est journalisé par cellular_start() et ne bloque pas le reste.
    ESP_ERROR_CHECK(esp_netif_init());
    ESP_ERROR_CHECK(esp_event_loop_create_default());
    diag_print_mem("avant modem");                  // F3-T5
    uint32_t t0 = esp_log_timestamp();
    esp_err_t err = cellular_start();
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "liaison 4G indisponible (%s)", esp_err_to_name(err));
    } else if (cellular_wait_ip(MODEM_IP_TIMEOUT_MS)) {
        ESP_LOGI(TAG, "IP obtenue en %" PRIu32 " ms après le début de cellular_start()", esp_log_timestamp() - t0);
        diag_print_mem("après IP");                 // F3-T5
    } else {
        ESP_LOGE(TAG, "pas d'IP en %d s (APN, couverture ?)", MODEM_IP_TIMEOUT_MS / 1000);
    }

    ESP_ERROR_CHECK(gps_init());                    // squelette F7 (ligne D, test F1-T3)

    diag_print_mem("boot");                         // F2-01
    diag_print_stack("main", NULL);                 // F2-02 (scan_task / cloud_task à partir de F10 / F11)
    diag_print_tasks();                             // F2-04 (debug)
    ESP_LOGI(TAG, "démarrage terminé");

    // Provisoire jusqu'à cloud_task (F11) : supervision de la liaison chaque seconde (F4).
    uint32_t last_reconnects = 0, last_hw_resets = 0;
    for (;;) {
        cellular_supervise();
        uint32_t rc, hw;
        cellular_get_stats(&rc, &hw);
        if (rc != last_reconnects || hw != last_hw_resets) {
            ESP_LOGI(TAG, "liaison : %" PRIu32 " relance(s) PPP, %" PRIu32 " redémarrage(s) du modem", rc, hw);
            diag_print_mem("après récupération");   // F4-T4 : le minimum doit rester stable
            last_reconnects = rc;
            last_hw_resets = hw;
        }
        vTaskDelay(pdMS_TO_TICKS(1000));
    }
}
