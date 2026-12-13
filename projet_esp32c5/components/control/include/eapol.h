#pragma once
#include <stdbool.h>
#include <stdint.h>
#include "app_config.h"
#include "esp_err.h"

// F15 : capture WPA2 unifiée. Une seule session radio (canal fixé, écoute promiscuous) alimente
// les deux formats Hashcat 22000 :
//   - PMKID (WPA*01*) lu dans l'EAPOL M1 : l'ESP32 s'associe à l'AP ciblé avec un mot de passe
//     factice et la plupart des AP WPA2-PSK renvoient le PMKID (KDE constructeur OUI 00:0F:AC
//     type 4) avant toute vérification du mot de passe, sans couper de client ;
//   - Handshake (WPA*02*) : paire M1+M2 d'un vrai client, obtenue en réveillant les clients par
//     des rafales de deauth quand l'AP n'annonce pas de PMKID.
// La fenêtre commence par le PMKID seul, puis enchaîne automatiquement sur le handshake dans la
// même exécution : le premier hash valide gagne.

typedef enum {
    EAPOL_CAP_PMKID = 0,           // hash WPA*01*
    EAPOL_CAP_HANDSHAKE = 1,       // hash WPA*02*
} eapol_capture_type_t;

typedef struct {
    eapol_capture_type_t type;     // format du hash capturé
    uint8_t bssid[6];              // AP cible
    uint8_t sta[6];                // client du hash (notre MAC aléatoire pour un PMKID)
    char hash[EAPOL_HASH_MAX];     // ligne Hashcat 22000 complète
} eapol_capture_t;

// À appeler depuis un travail radio (radio_task), qui a déjà le mode STA : la fonction randomise
// la MAC, fixe le canal, écoute en mode promiscuous puis restaure la MAC d'origine et coupe
// promiscuous/association avant de rendre la radio à l'arbitre.
// `bssid` : 6 octets ; `ssid` : nom en clair (1 à 32 octets) ; `channel` : canal de l'AP ;
// `timeout_s` : fenêtre d'écoute (0 = valeur par défaut de la variante).
// ESP_OK et `out` remplie si un hash est capturé, ESP_ERR_NOT_FOUND sinon.

// PMKID seul (commande « pmkid ») : association avec mot de passe factice, aucun deauth.
esp_err_t eapol_pmkid_capture(const uint8_t bssid[6], const char *ssid, uint8_t channel,
                              uint32_t timeout_s, eapol_capture_t *out);

// Handshake seul (commande « handshake ») : rafales de deauth puis paire M1+M2, sans association.
esp_err_t eapol_handshake_capture(const uint8_t bssid[6], const char *ssid, uint8_t channel,
                                  uint32_t timeout_s, eapol_capture_t *out);

// Capture unifiée (commande « capture ») : PMKID d'abord pendant PMKID_PHASE_S, puis repli
// handshake M1+M2 pendant le reste de `timeout_s`, dans la même fenêtre d'écoute.
esp_err_t eapol_capture_wpa(const uint8_t bssid[6], const char *ssid, uint8_t channel,
                            uint32_t timeout_s, eapol_capture_t *out);
