#pragma once
#include "esp_err.h"
// Scans Wi-Fi (F8) et BLE (F9).
esp_err_t wifi_scan_init(void);
esp_err_t ble_scan_init(void);
