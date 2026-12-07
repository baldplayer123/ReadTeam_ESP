#pragma once
#include <stdint.h>
#include "esp_err.h"

// F15 : travaux prêts à l'emploi soumis à l'arbitre radio (components/control/radio.c).
// Chaque travail rend la radio au scan à son retour (l'arbitre force WIFI_MODE_STA).

// Evil twin (lab) : SoftAP ouvert clonant le SSID fourni, page de connexion factice qui remonte
// les identifiants soumis au C2. Durée dur_s (0 = MAINT_TIMEOUT_S).
esp_err_t job_submit_evil(const char *ssid, uint32_t dur_s);

// Pause : tient la radio au repos jusqu'à la commande resume (radio_stop_current()).
esp_err_t job_submit_pause(void);

// STA : connecte le boîtier à un réseau fourni (SSID + mot de passe, "" = ouvert).
esp_err_t job_submit_sta(const char *ssid, const char *pass, uint32_t timeout_s);
