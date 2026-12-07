#pragma once
#include <stdbool.h>
#include <stdint.h>
#include <stddef.h>
#include <time.h>
#include "sdkconfig.h"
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

// F4 : à appeler chaque seconde (cloud_task à partir de F11). Ne fait rien tant que l'IP est là ;
// sinon relance PPP/CMUX, puis redémarre le modem, avec un délai croissant entre essais.
// Peut bloquer plusieurs dizaines de secondes pendant un redémarrage du modem.
void cellular_supervise(void);

// Compteurs F4-06 : relances PPP et redémarrages matériels du modem depuis le démarrage.
void cellular_get_stats(uint32_t *reconnects, uint32_t *hw_resets);

// --- F5 : commandes AT partagées ---

// Taille minimale du tampon de réponse (esp_modem y copie jusqu'à cette taille).
#define CELLULAR_AT_BUF_LEN  CONFIG_ESP_MODEM_C_API_STR_MAX

// Envoie une commande AT (sans "\r") ; une seule à la fois pour tout le firmware.
// resp reçoit la dernière ligne utile de la réponse (ex. "+CSQ: 19,99"), sans le "OK".
// Retour : ESP_OK, ESP_FAIL (ERROR), ESP_ERR_TIMEOUT, ESP_ERR_INVALID_STATE (modem absent ou en
// récupération : immédiat), ESP_ERR_INVALID_SIZE (len < CELLULAR_AT_BUF_LEN).
// Jamais depuis une ISR ou un handler d'événement.
esp_err_t cellular_at(const char *cmd, char *resp, size_t len, uint32_t timeout_ms);

// CSQ (0..31, 99 inconnu) -> dBm (-113..-51, 0 si inconnu). Fonction pure.
int csq_to_dbm(int csq);

// Puissance reçue en dBm ; ESP_ERR_NOT_FOUND si inconnue (CSQ 99).
esp_err_t cellular_get_signal_dbm(int *dbm);

// --- F6 : heure système (toujours en UTC, secondes Unix) ---

// Démarre SNTP (une seule fois, après la première IP ; les appels suivants ne font rien).
void time_start(void);

// Attend la première synchronisation SNTP ; ESP_ERR_TIMEOUT si elle n'arrive pas.
esp_err_t time_sync_wait(uint32_t ms);

// Vrai si l'heure a été réglée depuis le démarrage (postérieure au 2025-01-01).
bool time_is_valid(void);

// "+CCLK: \"26/12/07,13:33:00+04\"" -> secondes UTC. Faux si absent ou horloge non réglée. Pure.
bool cclk_parse(const char *r, time_t *out);

// Repli : règle l'heure système sur l'horloge du modem si elle est plausible.
esp_err_t time_from_modem(void);

// Repli F10-10 : règle l'heure système sur l'heure UTC d'un fix GNSS (journalisé en W).
void time_set_utc(int64_t utc);
