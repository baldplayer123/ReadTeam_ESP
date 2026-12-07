#include <stdlib.h>
#include "esp_heap_caps.h"
#include "esp_memory_utils.h"   // esp_ptr_external_ram
#include "esp_log.h"
#include "cloud.h"

// PROVISOIRE (F10) : un seul emplacement, alloué une fois en PSRAM. Remplacé en F12 par le pool
// de CLOUD_QUEUE_LEN + 1 emplacements et la file FIFO.

static const char *TAG = "queue";

static scan_session_t *s_slot;

scan_session_t *cloud_session_begin(void)
{
    if (s_slot == NULL) {
        s_slot = heap_caps_calloc(1, sizeof *s_slot, MALLOC_CAP_SPIRAM);
        if (s_slot == NULL) {
            s_slot = calloc(1, sizeof *s_slot);
        }
        if (s_slot == NULL) {
            ESP_LOGE(TAG, "pas de mémoire pour une session (%u o)", (unsigned)sizeof *s_slot);
            abort();                    // sans emplacement, aucune session possible
        }
        ESP_LOGI(TAG, "emplacement de session provisoire : %u o en %s", (unsigned)sizeof *s_slot,
                 esp_ptr_external_ram(s_slot) ? "PSRAM" : "RAM interne");
    }
    return s_slot;
}

void cloud_session_commit(void)
{
    ESP_LOGD(TAG, "session #%lu remise (file provisoire : écrasée par la suivante)", (unsigned long)s_slot->id);
}
