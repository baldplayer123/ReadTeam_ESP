#pragma once
// Session de scan (F10). À part de types.h : dépend de app_config.h (WIFI_MAX, BLE_MAX), alors que
// types.h reste utilisable sur PC (tests de gps_parse, wigle).
#include "types.h"
#include "app_config.h"

// Écrite directement dans un emplacement de la file de cloud (F12), jamais copiée.
typedef struct {
    uint32_t       id;
    int64_t        start_utc;        // 0 si heure inconnue au début
    uint32_t       duration_ms;
    gps_position_t fix[3];           // début, entre Wi-Fi et BLE, fin
    uint16_t       fix_t_off[3];     // secondes depuis le début de session
    int16_t        wifi_count;       // -1 = scan en erreur
    uint16_t       wifi_ignored;
    int16_t        ble_count;        // -1 = scan en erreur
    uint16_t       ble_ignored;
    bool           time_valid;       // heure système valide au début (F6-05)
    wifi_obs_t     wifi[WIFI_MAX];
    ble_obs_t      ble[BLE_MAX];
} scan_session_t;
