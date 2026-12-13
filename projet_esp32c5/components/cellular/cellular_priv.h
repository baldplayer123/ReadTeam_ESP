#pragma once
// Interne au composant cellular : partagé entre modem.c (F3) et recovery.c (F4).
#include <stdbool.h>
#include "esp_err.h"
#include "esp_modem_api.h"
#include "app_config.h"

esp_modem_dce_t *cellular_dce(void);

// AT jusqu'à réponse, au plus `tries` essais espacés de 1 s.
esp_err_t cellular_sync_at(int tries);

// Après cellular_power_cycle() : attend AT (MODEM_BOOT_WAIT_S).
esp_err_t cellular_sync_after_power_cycle(void);

// Mise en route complète : sync(), SIM, signal, enregistrement, passage en CMUX + PPP.
esp_err_t cellular_bring_up(esp_err_t (*sync)(void), int reg_timeout_s);

// Lit l'état de la SIM et envoie le PIN si la carte le demande. Bloquant (jusqu'à MODEM_SIM_WAIT_S
// puis MODEM_PIN_WAIT_S). Un PIN déjà refusé n'est jamais renvoyé (protection PUK) : l'appel
// échoue alors tout de suite. Utilisé au démarrage (modem.c) et par la récupération (recovery.c).
esp_err_t cellular_sim_unlock(void);

// Attend l'enregistrement LTE (CEREG 1 ou 5) ; ESP_ERR_TIMEOUT sans couverture.
esp_err_t cellular_wait_registered(int timeout_s, bool log_errors);

void cellular_log_signal(void);

#if MODEM_PWRKEY >= 0
// Appui long puis court sur PWR : le modem repart en mode commande quel que soit son état.
void cellular_power_cycle(void);
#endif

// Compteur de redémarrages matériels du modem (F4-06), tenu par recovery.c.
void cellular_count_hw_reset(void);

// F5 (at.c) : mutex du canal AT. Pendant une mise en route ou une récupération, le composant prend
// le canal en exclusivité : cellular_at() échoue alors immédiatement (ESP_ERR_INVALID_STATE).
esp_err_t cellular_at_init(void);
void cellular_exclusive_begin(void);
void cellular_exclusive_end(void);
