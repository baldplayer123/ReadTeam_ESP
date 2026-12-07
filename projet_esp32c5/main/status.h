#pragma once
#include <stdint.h>
#include "cJSON.h"

// Numéro de démarrage (F1), fixé par app_main.
extern uint32_t g_boot_count;

// État du boîtier pour la commande status (F13 ; complété en F14). Ne lit que des valeurs déjà à
// jour : aucune commande AT (appelée depuis la tâche MQTT).
void app_status_json(cJSON *r);

// --- supervision.c (F14), appelée chaque seconde par la boucle de main ---
void supervision_tick(void);
int supervision_cached_rssi(void);              // dBm, 0 si jamais lu
uint32_t supervision_mqtt_restarts(void);
