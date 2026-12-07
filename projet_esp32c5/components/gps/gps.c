#include "esp_log.h"
#include "gps.h"
#include "cellular.h"   // canal AT partagé (F5)

static const char *TAG = "gps";

esp_err_t gps_init(void)
{
    ESP_LOGD(TAG, "init (squelette, F7)");
    return ESP_OK;
}
