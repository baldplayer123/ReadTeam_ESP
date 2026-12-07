#pragma once
// Types partagés (positions, observations Wi-Fi/BLE, session) : remplis à partir de F7.
#include <stdint.h>
#include <stdbool.h>

// Position GNSS (F7). Coordonnées WGS84 en degrés décimaux, négatives au sud / à l'ouest.
typedef struct {
    bool    valid;      // fix présent, coordonnées dans les bornes et différentes de (0, 0)
    double  lat;        // [-90, 90]
    double  lon;        // [-180, 180]
    float   alt_m;      // altitude (m)
    float   hdop;       // 0 si inconnu (fourni par AT+CGNSSINFO, pas par AT+CGPSINFO)
    uint8_t n_sat;      // 0 si inconnu
    int64_t utc;        // heure UTC du fix (secondes Unix), 0 si inconnue
} gps_position_t;
