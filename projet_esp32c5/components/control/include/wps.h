#pragma once
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include "app_config.h"
#include "esp_err.h"

// F15 : travail wps, strictement passif. Une fenêtre d'écoute promiscuous sur le canal ciblé
// collecte les beacons et réponses de sonde des AP qui annoncent l'IE 221 (OUI 00:50:F2, type 4)
// et en extrait les paramètres WPS : version, état, Selected Registrar, Device Password ID,
// Config Methods, fabricant, modèle, nom d'appareil et verrouillage AP Setup Locked.
// Aucune trame n'est émise, aucune association n'est tentée et la NVS n'est pas touchée.

// Paramètres WPS d'un AP. Les attributs absents restent à zéro (chaîne vide pour les textes) :
// le parseur retient la première occurrence de chaque attribut et s'arrête proprement sur un IE
// tronqué, sans jamais dépasser la charge utile reçue.
typedef struct {
    bool present;                             // IE WPS reconnu (OUI 00:50:F2 type 4)
    uint8_t version;                          // attribut 0x104A : 0x10 = WPS 1.0
    uint8_t state;                            // attribut 0x1044 : 0x02 configuré, 0x01 non configuré
    bool selected_registrar;                  // attribut 0x1041 : registrar sélectionné
    uint16_t dp_id;                           // attribut 0x1012 : Device Password ID
    uint16_t config_methods;                  // attribut 0x1008 : Config Methods (bitmask)
    bool locked;                              // attribut 0x1057 : AP Setup Locked
    char manufacturer[WPS_STR_MAX + 1];       // attribut 0x1021
    char model[WPS_STR_MAX + 1];              // attribut 0x1023
    char device_name[WPS_STR_MAX + 1];        // attribut 0x1011
} wps_info_t;

// Un AP du relevé : identité radio et paramètres WPS lus dans ses beacons.
typedef struct {
    uint8_t bssid[6];
    uint8_t channel;
    int8_t rssi;
    char ssid[WPS_SSID_MAX + 1];              // "" si le SSID est masqué
    wps_info_t info;
} wps_ap_t;

// Relevé d'une fenêtre d'écoute, borné à WPS_AP_MAX AP.
typedef struct {
    uint8_t channel;                          // canal écouté
    uint32_t dur_s;                           // fenêtre effectivement appliquée
    size_t n;                                 // entrées valides dans ap[]
    wps_ap_t ap[WPS_AP_MAX];
} wps_result_t;

// Parseur pur (sans radio, testable) : analyse la charge utile d'un IE 221 WPS, c'est-à-dire
// l'OUI 00:50:F2, le type 0x04 puis les attributs TLV. Renvoie true si l'IE est bien du WPS,
// false sinon (OUI/type différents, charge trop courte ou arguments invalides). Un IE tronqué
// renvoie true avec les seuls attributs lus avant la troncature.
bool wps_parse_ie(const uint8_t *ie, size_t len, wps_info_t *out);

// Fenêtre d'écoute passive sur `channel` : fixe le canal (mêmes précautions que la capture
// EAPOL), active un filtre promiscuous limité aux trames de gestion, écoute au plus `dur_s`
// secondes (0 = WPS_DEFAULT_S, plafonné à WPS_MAX_S), puis coupe promiscuous et rend la radio.
// `out` doit rester valide pendant l'appel (le relevé y est écrit par le callback) et de
// préférence statique : la structure dépasse la pile des tâches du projet.
// ESP_OK si la fenêtre s'est déroulée, même sans aucun AP WPS entendu (out->n == 0).
esp_err_t wps_scan(uint8_t channel, uint32_t dur_s, wps_result_t *out);
