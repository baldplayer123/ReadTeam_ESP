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

// Observation Wi-Fi (F8) : un point d'accès vu pendant une session.
#define OBS_WPS        0x01
#define OBS_FTM_RESP   0x02
#define OBS_FTM_INIT   0x04
#define OBS_HIDDEN     0x08

// Bits de wifi_obs_t.phy
#define PHY_B   0x01
#define PHY_G   0x02
#define PHY_N   0x04
#define PHY_A   0x08
#define PHY_AC  0x10
#define PHY_AX  0x20
#define PHY_LR  0x40

typedef struct {
    uint8_t  bssid[6];
    char     ssid[33];          // terminée par \0 ; vide si caché ; octets quelconques (échapper en F12)
    int8_t   rssi;              // meilleur RSSI de la session (dBm)
    uint8_t  channel;           // voie primaire
    uint8_t  second;            // wifi_second_chan_t
    uint8_t  bw;                // wifi_bandwidth_t (1 = 20 MHz … 5 = 80+80)
    uint8_t  auth;              // wifi_auth_mode_t
    uint8_t  pairwise, group;   // wifi_cipher_type_t
    uint8_t  phy;               // PHY_*
    uint8_t  flags;             // OBS_*
    char     country[3];        // ex. "FR", vide si non annoncé
    uint16_t t_off_s;           // secondes depuis le début de session (instant du meilleur RSSI)
} wifi_obs_t;
