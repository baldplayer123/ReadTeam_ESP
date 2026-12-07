#pragma once
#include "esp_err.h"
#include "session_types.h"
// MQTT, export WiGLE, file hors ligne, commandes, supervision (F11 à F14).
esp_err_t cloud_start(void);

// --- File des sessions (F12) ---
// Emplacement libre où scan_task écrit directement la session suivante (jamais NULL).
// PROVISOIRE (F10) : un seul emplacement en PSRAM ; la vraie file arrive en F12.
scan_session_t *cloud_session_begin(void);

// Confie à la file la session écrite dans l'emplacement donné par cloud_session_begin().
void cloud_session_commit(void);
