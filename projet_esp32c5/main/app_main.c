#include "esp_log.h"

static const char *TAG = "main";

void app_main(void);   // pas de prototype public dans ESP-IDF : requis par -Wmissing-prototypes

void app_main(void)
{
    ESP_LOGI(TAG, "démarrage");
}
