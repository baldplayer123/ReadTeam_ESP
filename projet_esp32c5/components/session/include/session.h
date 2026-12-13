#pragma once
#include <stdbool.h>
#include <stdint.h>
#include "esp_err.h"

// F10 : session de scan (scan_task). Ordre fixe : identifiant, heure, position 0 (attente
// GPS_WAIT_S), Wi-Fi, position 1, BLE, position 2, durée. Écrite directement dans la file de cloud.

// F13 : réglages de session, modifiables à distance (commande MQTT "config") et persistants en NVS
// (namespace "cfg", écrits par scan_task). Valeurs de démarrage : app_config.h.
typedef struct {
    uint32_t interval_s;      // 0 (continu) ou 60..3600 s
    uint8_t  wifi_passes;     // WIFI_PASSES_MIN..WIFI_PASSES_MAX (1..3)
    uint16_t ble_ms;          // 0 (aucun scan BLE) ou BLE_MS_MIN..BLE_MS_MAX (3000..20000)
    bool     passive_only;    // 1 = aucune émission : Wi-Fi et BLE en écoute passive
} session_cfg_t;

// Crée scan_task ; la première session démarre aussitôt.
esp_err_t session_start(void);

// Session immédiate (< 1 s) si aucune n'est en cours ; sinon juste après la session courante.
void session_request_now(void);

// Remplace tous les réglages d'un coup : validation complète avant application (rien n'est modifié
// si un champ est hors bornes). ESP_ERR_INVALID_ARG sinon. L'intervalle s'applique sans attendre la
// fin de l'attente en cours. Sauvegardé en NVS par scan_task (F13-03), relu par session_start().
// Sans attente ni écriture flash : appelable depuis le handler de commandes.
esp_err_t session_set_config(const session_cfg_t *c);

// Copie des réglages courants (jamais d'écriture NVS).
void session_get_config(session_cfg_t *c);

// Raccourci : intervalle seul (0 ou 60..3600 s), autres champs inchangés.
esp_err_t session_set_interval(uint32_t s);

uint32_t session_get_interval(void);
