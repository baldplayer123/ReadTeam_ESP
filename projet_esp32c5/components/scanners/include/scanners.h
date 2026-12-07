#pragma once
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include "esp_err.h"
#include "types.h"

// --- F8 : scan Wi-Fi (2,4 + 5 GHz, points d'accès seulement, jamais de connexion) ---

// Démarre le pilote Wi-Fi en station, configuration en RAM, code pays WIFI_COUNTRY, deux bandes.
esp_err_t wifi_scan_init(void);

// WIFI_SCAN_PASSES balayages, fusionnés par BSSID dans out[0..max-1] (meilleur RSSI gardé).
// t0_us : début de session (esp_timer). passive_last : dernière passe en écoute passive (F8-07).
// *ignored : réseaux écartés faute de place (tableau plein). Retour : nombre gardé, -1 si toutes
// les passes ont échoué. Bloquant : quelques secondes par passe.
int wifi_scan_run(wifi_obs_t *out, int max, int64_t t0_us, bool passive_last, uint16_t *ignored);

// Fusion d'une observation dans le tableau (pure, testée) : même BSSID -> meilleur RSSI ;
// sinon ajout ; tableau plein -> remplace le plus faible s'il est plus faible, compte un ignoré.
void wifi_obs_merge(wifi_obs_t *out, int max, int *n, const wifi_obs_t *o, uint16_t *ignored);

// Nom court du mode d'authentification ("OPEN", "WPA2", "WPA2/WPA3"…).
const char *wifi_auth_str(uint8_t auth);

// Chiffrement (wifi_cipher_type_t) : "CCMP", "TKIP", "CCMP+TKIP", "GCMP-256", "WEP"…, "" si aucun.
const char *wifi_cipher_str(uint8_t cipher);

// Capacités au format Android, celui que lit WiGLE (F12) : "[WPA2-PSK-CCMP][WPS][ESS]".
// Méthode d'authentification (PSK, SAE, EAP, OWE…) + chiffrement unicast (celui du groupe si
// l'unicast n'a pas été lu), WPS, [ESS].
void wifi_caps_str(const wifi_obs_t *o, char *b, size_t n);

// --- F9 : scan BLE ---
esp_err_t ble_scan_init(void);
