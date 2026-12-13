#pragma once
#include <stddef.h>
#include <stdint.h>
#include "esp_err.h"

// F15 : capture PMKID (lab). L'ESP32 s'associe à l'AP ciblé avec un mot de passe factice ;
// la plupart des AP WPA2-PSK renvoient le PMKID dans l'EAPOL M1 (KDE constructeur
// OUI 00:0F:AC type 4) avant toute vérification du mot de passe. La ligne Hashcat 22000
// produite (« WPA*01*… ») permet alors un craquage hors ligne.

// À appeler depuis un travail radio (radio_task), qui a déjà le mode STA : la fonction
// randomise la MAC, fixe le canal, écoute en mode promiscuous puis restaure la MAC
// d'origine et coupe promiscuous/association avant de rendre la radio à l'arbitre.
// `bssid` : 6 octets ; `ssid` : nom en clair (1 à 32 octets) ; `channel` : canal de l'AP ;
// `timeout_s` : fenêtre d'écoute de M1 (0 = PMKID_TIMEOUT_S).
// ESP_OK et `line` remplie si un PMKID est capturé, ESP_ERR_NOT_FOUND sinon.
// `line_len` doit valoir au moins PMKID_HC22000_LEN (app_config.h).
esp_err_t eapol_pmkid_capture(const uint8_t bssid[6], const char *ssid, uint8_t channel,
                              uint32_t timeout_s, char *line, size_t line_len);
