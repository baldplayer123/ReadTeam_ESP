#pragma once
#include <stdbool.h>
#include <stdint.h>
#include "esp_err.h"

// Liaison modem 4G : UART, esp_modem, CMUX, PPP (F3 à F6).

// Démarre le modem : AT, SIM (PIN si besoin), enregistrement réseau, passage en CMUX + PPP.
// esp_netif_init() et esp_event_loop_create_default() doivent avoir été appelés avant.
// Bloquant (jusqu'à ~90 s) ; renvoie une erreur explicite, déjà journalisée, en cas d'échec.
esp_err_t cellular_start(void);

// Vrai si PPP a une adresse IP (événements IP_EVENT_PPP_GOT_IP / LOST_IP).
bool cellular_is_connected(void);

// Attend une IP au plus ms millisecondes ; vrai si connecté.
bool cellular_wait_ip(uint32_t ms);
