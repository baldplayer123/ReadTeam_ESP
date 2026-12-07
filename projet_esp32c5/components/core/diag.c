#include <inttypes.h>
#include <stdarg.h>
#include <stdio.h>
#include <string.h>
#include "freertos/FreeRTOS.h"
#include "esp_app_desc.h"
#include "esp_chip_info.h"
#include "esp_heap_caps.h"
#include "esp_system.h"
#include "esp_log.h"
#include "nvs.h"
#include "diag.h"

static const char *TAG = "diag";

// ---------------------------------------------------------------------------
// F1-01 : identification et cause du reset
// ---------------------------------------------------------------------------

const char *diag_reset_str(esp_reset_reason_t r)
{
    switch (r) {
    case ESP_RST_POWERON:    return "POWERON";
    case ESP_RST_EXT:        return "EXT";
    case ESP_RST_SW:         return "SW";
    case ESP_RST_PANIC:      return "PANIC";
    case ESP_RST_INT_WDT:    return "INT_WDT";
    case ESP_RST_TASK_WDT:   return "TASK_WDT";
    case ESP_RST_WDT:        return "WDT";
    case ESP_RST_DEEPSLEEP:  return "DEEPSLEEP";
    case ESP_RST_BROWNOUT:   return "BROWNOUT";
    case ESP_RST_SDIO:       return "SDIO";
    case ESP_RST_USB:        return "USB";
    case ESP_RST_JTAG:       return "JTAG";
    case ESP_RST_EFUSE:      return "EFUSE";
    case ESP_RST_PWR_GLITCH: return "PWR_GLITCH";
    case ESP_RST_CPU_LOCKUP: return "CPU_LOCKUP";
    case ESP_RST_UNKNOWN:    return "INCONNU";
    default:                 return "AUTRE";
    }
}

uint32_t diag_boot_count_increment(void)
{
    nvs_handle_t h;
    uint32_t n = 0;

    esp_err_t err = nvs_open("diag", NVS_READWRITE, &h);
    if (err != ESP_OK) {
        ESP_LOGW(TAG, "NVS indisponible (%s) : compteur de démarrages ignoré", esp_err_to_name(err));
        return 0;
    }
    err = nvs_get_u32(h, "boots", &n);              // NOT_FOUND au 1er démarrage : n reste 0
    if (err != ESP_OK && err != ESP_ERR_NVS_NOT_FOUND) {
        ESP_LOGW(TAG, "lecture du compteur impossible (%s), repart de 0", esp_err_to_name(err));
        n = 0;
    }
    n++;
    err = nvs_set_u32(h, "boots", n);
    if (err == ESP_OK) {
        err = nvs_commit(h);
    }
    if (err != ESP_OK) {
        ESP_LOGW(TAG, "écriture du compteur impossible (%s)", esp_err_to_name(err));
    }
    nvs_close(h);
    return n;
}

void diag_print_boot_info(uint32_t boot)
{
    const esp_app_desc_t *a = esp_app_get_description();
    esp_chip_info_t c;
    esp_chip_info(&c);

    ESP_LOGI(TAG, "%s %s (build %s %s), IDF %s", a->project_name, a->version, a->date, a->time, a->idf_ver);
    ESP_LOGI(TAG, "puce rév. v%d.%d, reset %s, démarrage n°%" PRIu32,
             c.revision / 100, c.revision % 100, diag_reset_str(esp_reset_reason()), boot);
}

// ---------------------------------------------------------------------------
// F1-05 : erreurs récentes (E, W) gardées en RAM pour le message d'état (F14)
// ---------------------------------------------------------------------------

static vprintf_like_t s_prev_vprintf;
static char s_err[DIAG_ERR_LINES][DIAG_ERR_LINE_LEN];
static int s_err_next;                                  // prochain emplacement à écrire
static int s_err_count;                                 // lignes valides (<= DIAG_ERR_LINES)
static portMUX_TYPE s_err_mux = portMUX_INITIALIZER_UNLOCKED;

// Appelé pour chaque ligne de log, dans la tâche qui logue : ne bloque pas et ne logue pas.
static int log_hook(const char *fmt, va_list ap)
{
    va_list copy;
    va_copy(copy, ap);
    int ret = s_prev_vprintf(fmt, ap);

    // Format v1 : "E (%lu) %s: ..." ; si les couleurs sont activées, la lettre suit "\033[0;31m".
    const char *f = fmt;
    if (f[0] == '\033') {
        const char *m = strchr(f, 'm');
        f = m ? m + 1 : fmt;
    }
    if (f[0] == 'E' || f[0] == 'W') {
        char line[DIAG_ERR_LINE_LEN];
        vsnprintf(line, sizeof line, fmt, copy);
        const char *p = line;
        if (p[0] == '\033') {                           // retire le code couleur de tête
            const char *m = strchr(p, 'm');
            p = m ? m + 1 : line;
        }
        size_t n = strcspn(p, "\033\r\n");              // retire couleur de fin et saut de ligne

        portENTER_CRITICAL(&s_err_mux);
        memcpy(s_err[s_err_next], p, n);
        s_err[s_err_next][n] = '\0';
        s_err_next = (s_err_next + 1) % DIAG_ERR_LINES;
        if (s_err_count < DIAG_ERR_LINES) {
            s_err_count++;
        }
        portEXIT_CRITICAL(&s_err_mux);
    }
    va_end(copy);
    return ret;
}

void diag_log_capture_start(void)
{
    if (s_prev_vprintf == NULL) {
        s_prev_vprintf = esp_log_set_vprintf(log_hook);
    }
}

int diag_recent_errors(char (*out)[DIAG_ERR_LINE_LEN], int max)
{
    int n = 0;
    portENTER_CRITICAL(&s_err_mux);
    int count = s_err_count < max ? s_err_count : max;
    int first = (s_err_next - s_err_count + DIAG_ERR_LINES) % DIAG_ERR_LINES;   // plus ancienne
    first = (first + (s_err_count - count)) % DIAG_ERR_LINES;                   // garde les plus récentes
    for (; n < count; n++) {
        memcpy(out[n], s_err[(first + n) % DIAG_ERR_LINES], DIAG_ERR_LINE_LEN);
    }
    portEXIT_CRITICAL(&s_err_mux);
    return n;
}

// ---------------------------------------------------------------------------
// F2 : mesure de la RAM
// ---------------------------------------------------------------------------

void diag_print_mem(const char *where)
{
    size_t f  = heap_caps_get_free_size(MALLOC_CAP_INTERNAL);
    size_t mn = heap_caps_get_minimum_free_size(MALLOC_CAP_INTERNAL);
    size_t lb = heap_caps_get_largest_free_block(MALLOC_CAP_INTERNAL);
    ESP_LOGI(TAG, "[%s] RAM interne : libre %u o, min %u o, plus gros bloc %u o, frag %u %%",
             where, (unsigned)f, (unsigned)mn, (unsigned)lb,
             f ? (unsigned)(100 - lb * 100 / f) : 0U);
#if CONFIG_SPIRAM
    ESP_LOGI(TAG, "[%s] PSRAM : libre %u o, min %u o, plus gros bloc %u o", where,
             (unsigned)heap_caps_get_free_size(MALLOC_CAP_SPIRAM),
             (unsigned)heap_caps_get_minimum_free_size(MALLOC_CAP_SPIRAM),
             (unsigned)heap_caps_get_largest_free_block(MALLOC_CAP_SPIRAM));
#endif
    if (f < HEAP_ALERT_BYTES) {
        ESP_LOGW(TAG, "[%s] RAM interne basse : %u o (seuil %u o)", where, (unsigned)f, (unsigned)HEAP_ALERT_BYTES);
    }
}

void diag_print_stack(const char *name, TaskHandle_t t)
{
    // Sur ESP-IDF, StackType_t est un octet : la valeur est directement en octets.
    ESP_LOGI(TAG, "pile %s : %u o jamais utilisés", name, (unsigned)uxTaskGetStackHighWaterMark(t));
}

void diag_print_tasks(void)
{
#if CONFIG_FREERTOS_USE_STATS_FORMATTING_FUNCTIONS
    // FreeRTOS V10.5 : vTaskList() / vTaskGetRunTimeStats() n'ont pas de paramètre de taille ;
    // environ 40 octets par tâche, on vérifie avant d'écrire.
    static char buf[1536];
    UBaseType_t n = uxTaskGetNumberOfTasks();
    if (n * 48U >= sizeof buf) {
        ESP_LOGW(TAG, "tableau des tâches : %u tâches, tampon trop petit", (unsigned)n);
        return;
    }
    vTaskList(buf);
    ESP_LOGI(TAG, "tâche / état / prio / pile min (o) / n°\n%s", buf);
#if CONFIG_FREERTOS_GENERATE_RUN_TIME_STATS
    vTaskGetRunTimeStats(buf);
    ESP_LOGI(TAG, "tâche / temps / %% CPU\n%s", buf);
#endif
#endif
}

// Peut être appelé depuis n'importe quel contexte : ESP_DRAM_LOGE seulement, rien de lourd.
static void on_alloc_failed(size_t size, uint32_t caps, const char *fn)
{
    ESP_DRAM_LOGE("diag", "%s : allocation de %u o impossible (caps 0x%" PRIx32 ")", fn, (unsigned)size, caps);
}

void diag_init(void)
{
    ESP_ERROR_CHECK(heap_caps_register_failed_alloc_callback(on_alloc_failed));
}
