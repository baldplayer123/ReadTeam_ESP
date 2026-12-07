#pragma once
#include "esp_err.h"
// Liaison modem 4G : UART, esp_modem, CMUX, PPP (F3 à F6).
esp_err_t cellular_start(void);
