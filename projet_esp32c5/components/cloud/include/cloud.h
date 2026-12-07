#pragma once
#include "esp_err.h"
#include "session_types.h"
#include <stdbool.h>
#include <stdint.h>
// MQTT, export WiGLE, file hors ligne, commandes, supervision (F11 à F14).

// Démarre le client MQTT (F11) ; il échoue puis réessaie seul tant qu'il n'y a pas d'IP.
esp_err_t cloud_start(void);

// Vrai uniquement entre MQTT_EVENT_CONNECTED et MQTT_EVENT_DISCONNECTED (F11-04).
bool cloud_is_connected(void);

// Nombre de connexions et de déconnexions au broker depuis le démarrage (F11-07). NULL accepté.
void cloud_get_stats(uint32_t *connects, uint32_t *disconnects);

// --- File des sessions (F12) ---
// Emplacement libre où scan_task écrit directement la session suivante (jamais NULL).
// PROVISOIRE (F10) : un seul emplacement en PSRAM ; la vraie file arrive en F12.
scan_session_t *cloud_session_begin(void);

// Confie à la file la session écrite dans l'emplacement donné par cloud_session_begin().
void cloud_session_commit(void);
