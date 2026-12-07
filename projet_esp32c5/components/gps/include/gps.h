#pragma once
#include "esp_err.h"
#include "types.h"
#include "gps_parse.h"

// F7 : position GNSS du modem, lue par le canal AT partagé (F5) pendant que PPP reste actif.

// Allume le GNSS (une fois, au démarrage : chaque allumage repart d'un démarrage plus froid).
esp_err_t gps_init(void);

// Interroge la position chaque seconde jusqu'au fix ou jusqu'à wait_s secondes (+ 2 s au plus).
// ESP_OK : pos->valid vrai. ESP_ERR_TIMEOUT : pas de fix, pos->valid faux.
// Rallume le GNSS si le modem a redémarré entre-temps (récupération F4). Pile appelante : 4 Ko.
esp_err_t gps_read(gps_position_t *pos, int wait_s);

// Secondes depuis le dernier fix valide lu par gps_read(), -1 si jamais (F14, commande status).
int gps_last_fix_age_s(void);
