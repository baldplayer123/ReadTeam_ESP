#pragma once
#include "esp_err.h"
#include "session_types.h"
#include <stdbool.h>
#include <stdint.h>
// MQTT, export WiGLE, file hors ligne, commandes, supervision (F11 à F14).

// Démarre le client MQTT (F11) ; il échoue puis réessaie seul tant qu'il n'y a pas d'IP.
esp_err_t cloud_start(void);

// Vrai uniquement entre MQTT_EVENT_CONNECTED et MQTT_EVENT_DISCONNECTED (F11-04).
bool cloud_is_connected(void);

// Arrête puis redémarre le client MQTT (F14-06). Jamais depuis le handler de commandes.
esp_err_t cloud_restart(void);

// Nombre de connexions et de déconnexions au broker depuis le démarrage (F11-07). NULL accepté.
void cloud_get_stats(uint32_t *connects, uint32_t *disconnects);

// --- File des sessions (F12) : CLOUD_QUEUE_LEN sessions en PSRAM, envoyées par cloud_task ---
// Emplacement libre où scan_task écrit directement la session suivante (jamais NULL).
// cloud_start() doit avoir été appelé avant.
scan_session_t *cloud_session_begin(void);

// Ajoute en fin de file la session écrite dans l'emplacement donné par cloud_session_begin().
// File pleine : la plus ancienne qui n'est pas en cours d'envoi est jetée et comptée (F12-08).
void cloud_session_commit(void);

// Sessions en attente d'envoi.
int cloud_queue_len(void);

typedef struct {
    uint32_t sent;          // sessions envoyées en entier (résumé acquitté)
    uint32_t dropped;       // jetées, file pleine
    uint32_t failed;        // tentatives d'envoi interrompues (reprises ensuite)
    uint32_t rows;          // lignes WiGLE envoyées
    uint32_t nofix;         // observations sans position, non émises
    uint32_t queued;        // en attente
} cloud_stats_t;

void cloud_get_queue_stats(cloud_stats_t *out);

// --- Commandes (F13) : ecole/<id>/cmd -> handler fourni par main -> réponse sur ecole/<id>/ack ---
// Le handler reçoit le nom de la commande et la requête JSON, complète la réponse (rep) et renvoie
// ESP_OK, ESP_ERR_NOT_FOUND (commande inconnue -> "unknown") ou ESP_ERR_INVALID_ARG ("range").
// Il tourne dans la tâche MQTT (pile en PSRAM) : actions instantanées seulement, ni commande AT,
// ni attente, ni écriture flash/NVS.
struct cJSON;
typedef esp_err_t (*cloud_cmd_handler_t)(const char *cmd, const struct cJSON *req, struct cJSON *rep);

// À appeler avant cloud_start().
void cloud_set_command_handler(cloud_cmd_handler_t fn);

// --- État d'un travail radio (F15) : publie nom + résultat sur ecole/<id>/ack ---
esp_err_t cloud_publish_job_state(const char *job, esp_err_t err);

// --- Capture du portail « evil twin » : publie les identifiants soumis sur ecole/<id>/ack ---
esp_err_t cloud_publish_capture(const char *ssid, const char *user, const char *pass);

// --- Capture PMKID : publie bssid, ssid et la ligne Hashcat 22000 sur ecole/<id>/ack ---
// `found` faux : aucun PMKID reçu (l'AP n'en envoie pas) ; `hc22000` est alors vide.
esp_err_t cloud_publish_pmkid(const uint8_t bssid[6], const char *ssid, const char *hc22000,
                              bool found);

// --- Handshake WPA2 : publie la paire M1+M2 au format Hashcat 22000 sur ecole/<id>/ack ---
esp_err_t cloud_publish_handshake(const char *bssid, const char *ssid, const char *sta, const char *hash);

// --- Inventaire LAN (F15) : publie tel quel un objet JSON déjà formé sur ecole/<id>/ack ---
// Réservé aux résumés compacts (aucun trafic brut) : le format reste à la charge de l'appelant.
esp_err_t cloud_publish_ack_json(const char *body);

// --- Alertes BLE (F9-11) : publie le résumé de session sur ecole/<id>/ext ---
// Lit le résumé rempli par le scan BLE (ble_match_alerts) : compteurs par classification et
// quelques exemples. Rien à signaler : aucune publication (ESP_OK). Le message reste borné à
// BLE_ALERT_MSG_MAX octets. Aucune écriture NVS/Flash : appelable depuis scan_task.
esp_err_t cloud_publish_ble_alerts(void);
