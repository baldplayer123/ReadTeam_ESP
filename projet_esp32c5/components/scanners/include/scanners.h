#pragma once
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include "esp_err.h"
#include "app_config.h"
#include "types.h"

// --- F8 : scan Wi-Fi (2,4 + 5 GHz, points d'accès seulement, jamais de connexion) ---

// Démarre le pilote Wi-Fi en station, configuration en RAM, code pays WIFI_COUNTRY, deux bandes.
esp_err_t wifi_scan_init(void);

// passes balayages (WIFI_PASSES_MIN..WIFI_PASSES_MAX), fusionnés par BSSID dans out[0..max-1]
// (meilleur RSSI gardé). t0_us : début de session (esp_timer). passive_only : toutes les passes en
// écoute passive ; sinon passive_last impose la dernière en passive (F8-07).
// *ignored : réseaux écartés faute de place (tableau plein). Retour : nombre gardé, -1 si toutes
// les passes ont échoué ou si passes est hors bornes. Bloquant : quelques secondes par passe.
int wifi_scan_run(wifi_obs_t *out, int max, int64_t t0_us, int passes, bool passive_only,
                  bool passive_last, uint16_t *ignored);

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

// --- F9 : scan BLE (BLE 5 étendu, 1M + Coded PHY, observateur seul) ---

// Démarre NimBLE (contrôleur + hôte) et attend la synchronisation (5 s au plus).
esp_err_t ble_scan_init(void);

// Scan de duration_ms (BLE_MS_MIN..BLE_MS_MAX) ; appareils dédoublonnés par adresse dans
// out[0..max-1]. passive : pas de scan request (aucune émission).
// Rend la main au plus tard duration_ms + 2 s après (F9-06). Retour : nombre d'appareils, -1 si erreur.
int ble_scan_run(ble_obs_t *out, int max, int duration_ms, int64_t t0_us, bool passive,
                 uint16_t *ignored);

// Décode les structures AD d'une annonce dans o (nom, Company ID, puissance, apparence, UUID 16 bits).
// Faux si une structure est tronquée (les précédentes sont gardées). Pure.
bool ble_adv_parse(ble_obs_t *o, const uint8_t *d, size_t len);

// Nature d'une adresse (addr[0] = octet de poids fort). Pure.
uint8_t ble_addr_kind(bool is_public, const uint8_t addr[6]);

// Cherche l'appareil, sinon l'ajoute ; table pleine : remplace le plus faible s'il est plus faible,
// compte un rapport ignoré. Garde le RSSI max. NULL si ignoré. Pure.
ble_obs_t *ble_obs_find_or_add(ble_obs_t *out, int max, int *n, const uint8_t addr[6], uint8_t kind,
                               int8_t rssi, uint16_t t_off_s, uint16_t *ignored);

// --- F9-11 : détection passive des skimmers BLE et des trackers connus ---
// Classification d'une annonce déjà décodée, sans aucune émission radio. Un skimmer n'est jamais
// qu'un suspect : un nom de module et un profil d'annonce ne prouvent rien.
#define BLE_MATCH_NONE      0       // rien de remarquable
#define BLE_MATCH_SKIMMER   1       // module générique : skimmer possible (jamais certain)
#define BLE_MATCH_AIR_TAG   2       // accessoire du réseau Find My (Apple)
#define BLE_MATCH_SMART_TAG 3       // tracker connu (Tile, TrackR, SmartTag)
#define BLE_MATCH_HID       4       // périphérique HID (clavier, souris, manette)
#define BLE_MATCH_KINDS     5       // nombre de classifications (index 0..4)

// Classe une observation terminée (uuid16, mfgr_id, appearance, name, flags, addr_kind). Le RSSI
// n'est jamais un critère à lui seul : il ne sert qu'à la proximité du mode large. Pure.
uint8_t ble_match_scan(const ble_obs_t *o);

// Nom court de la classification ("skimmer", "airtag", "tag", "hid", ""), pour le journal.
const char *ble_match_str(uint8_t kind);

// Résumé d'une session : compteurs par classification et quelques exemples bornés. L'appareil
// reste désigné par son adresse (ordre d'affichage) et son nom rendu imprimable.
typedef struct {
    uint16_t suspects;                          // appareils classés, toutes classes confondues
    uint16_t count[BLE_MATCH_KINDS];            // index BLE_MATCH_*
    uint8_t  n_examples;
    struct {
        uint8_t kind;                           // BLE_MATCH_*
        uint8_t addr[6];                        // ordre d'affichage
        int8_t  rssi;
        char    name[BLE_ALERT_NAME_MAX + 1];   // nom imprimable, tronqué
    } ex[BLE_ALERT_EXAMPLES];
} ble_alerts_t;

// Remet le résumé à zéro : appelé au début de chaque scan BLE (ble_scan.c).
void ble_match_reset(void);

// Classe l'appareil retenu et l'ajoute au résumé de session, une seule fois par adresse. Appelé
// depuis le callback NimBLE (tâche hôte) : ni attente, ni allocation, ni log.
// Vrai si l'appareil est classé (déjà compté compris).
bool ble_match_observe(const ble_obs_t *o);

// Copie le résumé courant (lecture après la fin du scan, aucun verrou nécessaire).
void ble_match_alerts(ble_alerts_t *out);

#if CONFIG_APP_SELFTEST
// Selftest du classifieur (annonce Find My, Tile, HID, neutre, données tronquées). Appelé par
// ble_scan_init() : app_main.c ne le connaît pas, le test reste dans le composant qui le teste.
void ble_match_selftest(void);
#endif
