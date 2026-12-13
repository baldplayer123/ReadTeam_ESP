#pragma once
#include <stdbool.h>
#include <stdint.h>
#include "esp_err.h"

// F15 : travaux prêts à l'emploi soumis à l'arbitre radio (components/control/radio.c).
// Chaque travail rend la radio au scan à son retour (l'arbitre force WIFI_MODE_STA).

// Evil twin : SoftAP ouvert clonant le SSID fourni, portail captif (DNS captif + page de
// connexion factice) qui remonte les identifiants soumis au C2. Durée dur_s (0 = MAINT_TIMEOUT_S).
esp_err_t job_submit_evil(const char *ssid, uint32_t dur_s);

// Deauth : rafales de désauthentification 802.11 vers le BSSID ciblé, sur son canal.
// `bssid` au format aa:bb:cc:dd:ee:ff ; `dur_s` borné à DEAUTH_MAX_S.
esp_err_t job_submit_deauth(const char *bssid, const char *client, uint32_t channel, uint32_t dur_s);

// PMKID : association WPA2 avec un mot de passe factice puis lecture du PMKID dans
// l'EAPOL M1 (canal de l'AP, mode promiscuous filtré sur le BSSID). Aucune trame de deauth et
// aucun repli vers le handshake. Le résultat (ligne Hashcat 22000 « WPA*01*… ») est publié sur
// ecole/<id>/ack avec cmd:pmkid.
// `bssid` au format aa:bb:cc:dd:ee:ff ; `ssid` en clair ; `timeout_s` borné à PMKID_TIMEOUT_MAX_S.
esp_err_t job_submit_pmkid(const char *bssid, const char *ssid, uint32_t channel, uint32_t timeout_s);

// Handshake : capture d'une paire WPA2 M1+M2 sur le canal du BSSID ciblé (rafales de deauth,
// écoute promiscuous) et publication du résultat au format Hashcat 22000 (« WPA*02*… ») sur ack
// avec cmd:handshake. Aucune association et aucune phase PMKID.
// `ssid` (1 à 32 octets) et `bssid` au format aa:bb:cc:dd:ee:ff ; `timeout_s` borné à HANDSHAKE_MAX_S.
esp_err_t job_submit_handshake(const char *bssid, const char *ssid, uint32_t channel, uint32_t timeout_s);

// WPS : détection passive des paramètres WPS des AP du canal ciblé (fenêtre d'écoute
// promiscuous des beacons et réponses de sonde, extraction de l'IE 221 WPS 1.0). Aucune trame
// émise, aucune association, aucune écriture NVS. Le relevé borné (BSSID, canal, RSSI, SSID,
// version, état, Selected Registrar, Device Password ID, Config Methods, fabricant, modèle,
// nom d'appareil, AP Setup Locked) est publié sur ecole/<id>/ack avec cmd:wps.
// `bssid` au format aa:bb:cc:dd:ee:ff (AP visé, classé en tête du relevé) ; `channel` son canal ;
// `dur_s` borné à WPS_MAX_S.
esp_err_t job_submit_wps(const char *bssid, uint32_t channel, uint32_t dur_s);

// Pause : tient la radio au repos jusqu'à la commande resume (radio_stop_current()).
esp_err_t job_submit_pause(void);

// STA : connecte le boîtier à un réseau fourni (SSID + mot de passe, "" = ouvert).
esp_err_t job_submit_sta(const char *ssid, const char *pass, uint32_t timeout_s);

// LAN : connexion STA (SSID + mot de passe) puis inventaire du réseau local autorisé —
// découverte ARP plafonnée à /24 et sondage TCP des ports usuels (22, 53, 80, 443, 445,
// 3389, 8080, 8443) depuis l'IP obtenue par DHCP. Seul un résumé JSON (hôtes, ports ouverts,
// statut d'isolation) est publié sur ecole/<id>/ack avec cmd:lan : aucun trafic n'est relayé.
// La 4G reste la route par défaut (MQTT) pendant tout le travail.
// `ssid` (1 à 32 octets), `pass` vide pour un réseau ouvert ; `dur_s` borné à LAN_DUR_MAX_S.
esp_err_t job_submit_lan(const char *ssid, const char *pass, uint32_t dur_s);
