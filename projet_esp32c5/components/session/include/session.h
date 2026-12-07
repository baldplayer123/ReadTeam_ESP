#pragma once
#include <stdint.h>
#include "esp_err.h"

// F10 : session de scan (scan_task). Ordre fixe : identifiant, heure, position 0 (attente
// GPS_WAIT_S), Wi-Fi, position 1, BLE, position 2, durée. Écrite directement dans la file de cloud.

// Crée scan_task ; la première session démarre aussitôt.
esp_err_t session_start(void);

// Session immédiate (< 1 s) si aucune n'est en cours ; sinon juste après la session courante.
void session_request_now(void);

// Intervalle entre débuts de session : 0 (continu) ou 60..3600 s ; s'applique sans attendre la fin
// de l'attente en cours. ESP_ERR_INVALID_ARG sinon. Sauvegardé en NVS par scan_task (F13-03), relu par
// session_start(). Sans attente ni écriture flash : appelable depuis le handler de commandes.
esp_err_t session_set_interval(uint32_t s);

uint32_t session_get_interval(void);
