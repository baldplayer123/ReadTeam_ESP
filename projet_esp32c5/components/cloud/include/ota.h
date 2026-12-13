#pragma once
#include <stdbool.h>
#include "esp_err.h"

// OTA : mise à jour du firmware par 4G (HTTPS) sur la table dual OTA de partitions.csv.
// La tâche de téléchargement est temporaire et sa pile vit en RAM interne : elle écrit en Flash,
// or le cache est coupé pendant une écriture, ce qui rend la PSRAM inaccessible.

// Vérifie l'URL (https://, hôte autorisé OTA_URL_HOST, chemin absolu, aucun identifiant) puis lance
// la tâche OTA. Appelée depuis la tâche MQTT : rend la main aussitôt, sans aucune E/S.
// ESP_ERR_INVALID_ARG : URL refusée ; ESP_ERR_INVALID_STATE : mise à jour déjà en cours ;
// ESP_ERR_NO_MEM : plus de RAM interne pour la pile.
esp_err_t ota_request(const char *url);

// À appeler une fois par seconde par main : confirme l'image en cours d'exécution auprès du
// bootloader une fois le démarrage sain ET la connexion MQTT constatés. Tant que ce n'est pas fait,
// une image installée par OTA reste en PENDING_VERIFY : si elle redémarre avant la confirmation,
// le bootloader revient seul à l'image précédente (CONFIG_BOOTLOADER_APP_ROLLBACK_CONFIRM_BY_APP).
// Conséquence assumée : sans 4G au démarrage, l'image n'est pas confirmée et sera remplacée au
// prochain redémarrage ; c'est le prix du rollback automatique.
void ota_confirm_tick(void);
