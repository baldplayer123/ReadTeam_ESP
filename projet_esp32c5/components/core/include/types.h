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

// Observation BLE (F9) : un appareil vu pendant une session.
#define BOBS_CONN   0x01      // connectable
#define BOBS_SCAN   0x02      // scannable
#define BOBS_RSP    0x04      // réponse de scan reçue
#define BOBS_EXT    0x08      // annonce étendue (BLE 5)
#define BOBS_CODED  0x10      // reçue sur Coded PHY (longue portée)

// Nature de l'adresse
#define BADDR_PUBLIC    0
#define BADDR_STATIC    1     // aléatoire statique
#define BADDR_RPA       2     // aléatoire résolvable (change toutes les ~15 min)
#define BADDR_NRPA      3     // aléatoire non résolvable

typedef struct {
    uint8_t  addr[6];         // ordre d'affichage (octet de poids fort en premier)
    uint8_t  addr_kind;       // BADDR_*
    int8_t   rssi;            // max de la session
    int8_t   tx_power;        // dBm annoncés, 127 = absent
    uint8_t  flags;           // BOBS_*
    uint8_t  n_uuid16;
    uint8_t  name_complete;   // 1 si name est le nom complet (AD 0x09)
    uint16_t mfgr_id;         // Company ID, 0xFFFF = absent
    uint16_t appearance;      // 0 = absent
    uint16_t uuid16[3];
    char     name[32];        // octets quelconques (échapper en F12)
    uint16_t t_off_s;         // secondes depuis le début de session (premier rapport)
} ble_obs_t;

