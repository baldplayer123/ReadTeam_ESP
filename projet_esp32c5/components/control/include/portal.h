#pragma once
#include <stdbool.h>
#include <stdint.h>
#include "esp_err.h"

// F15 : portail captif exécuté comme travail radio (l'arbitre a déjà appliqué WIFI_MODE_APSTA).
//  - SSID fourni (réseau cible), page de connexion factice qui remonte les identifiants au C2
//    (lab uniquement, voir le cadre d'usage du projet).

esp_err_t portal_wifi_start(const char *ssid, uint8_t channel);   // réseau OUVERT
void portal_wifi_stop(void);
esp_err_t portal_dns_start(void);    // DNS captif : toute requête -> 192.168.4.1
void portal_dns_stop(void);
esp_err_t portal_http_start(void);
void portal_http_stop(void);
uint32_t portal_idle_s(void);        // secondes depuis la dernière requête HTTP
