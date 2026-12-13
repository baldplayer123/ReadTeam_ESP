#pragma once
#include "sdkconfig.h"
#include "secrets.h"     // identifiants : hors dépôt (copie de secrets.h.example)

// --- identité / cloud (F11-F13) ---
#define DEVICE_ID            "esp32c5-01"
// G-08 / F11-06 : chiffrement de la liaison MQTT, activable par Kconfig
// (menuconfig -> Application -> « MQTT chiffré (TLS, port 8883) », CONFIG_APP_MQTT_TLS).
// Désactivé par défaut : le broker de démonstration n'écoute encore qu'en clair sur 1883, et un
// module reflashé sans changer le VPS doit continuer à publier. Avec CONFIG_APP_MQTT_TLS=y, le
// client se connecte en mqtts://…:8883 et vérifie le certificat du broker (CA locale embarquée,
// components/cloud/certs/ca.crt, générée par server/setup.sh).
// MQTT_USER / MQTT_PASS : secrets.h (server/setup.sh)
#if CONFIG_APP_MQTT_TLS
#define MQTT_URI             "mqtts://151.80.87.13:8883"    // listener TLS de server/mqtt/mosquitto.conf
#else
#define MQTT_URI             "mqtt://151.80.87.13:1883"     // listener clair (démonstration)
#endif
#define MQTT_KEEPALIVE_S     60         // F11-01 ; LWT publié après 1,5 × keepalive
#define MQTT_RECONNECT_MS    10000      // F11-01 : nouvel essai toutes les 10 s
#define MQTT_NET_TIMEOUT_MS  10000
// F4/F11 : paliers de reconnexion MQTT. Pendant une panne 4G (PPP sans IP), chaque tentative
// échoue en « Host is unreachable » : à 10 s fixes, le journal utile est noyé et l'UART/PPP sont
// rechargés pour rien. On espace donc 10 s -> 30 s -> 60 s (puis 60 s) tant que l'échec est un
// échec de transport, et tout revient à 10 s dès qu'une connexion aboutit : un broker simplement
// relancé reste ainsi détecté en quelques secondes.
#define MQTT_BACKOFF_FIRST_S  (MQTT_RECONNECT_MS / 1000)   // 10 s : premier palier (comportement d'origine)
#define MQTT_BACKOFF_SECOND_S 30        // deuxième palier : la panne dure
#define MQTT_BACKOFF_MAX_S    60        // palier final : une tentative par minute
#define MQTT_RETRANSMIT_MS   5000       // renvoi d'un QoS 1 non acquitté (défaut esp-mqtt : 1 s)
#define PUBACK_TIMEOUT_MS    10000      // F12-07 : attente du PUBACK de chaque message
#define BOARD_NAME           "ESP32-C5-WROOM-1"

// --- mise à jour OTA par 4G (table dual OTA de partitions.csv + rollback) ---
#define OTA_URL_HOST         "ota.redteam.example"  // SEUL hôte accepté par la commande ota : doit être
                                                    // le SAN du certificat du serveur (à remplacer)
#define OTA_URL_MAX          192        // longueur maximale d'une URL acceptée
#define OTA_TASK_STACK       8192       // pile de la tâche OTA, en RAM interne (écriture Flash)
#define OTA_TASK_PRIO        4
#define OTA_HTTP_TIMEOUT_MS  15000      // < TWDT (30 s) : un appel bloqué ne déclenche pas la panique
#define OTA_HTTP_BUF         4096       // tampon de réception et d'écriture OTA, en RAM interne
#define OTA_RESTART_DELAY_MS 2000       // laisse partir l'ack MQTT avant le redémarrage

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
#define MODEM_UART_RX_BUF    8192
#define MODEM_UART_TX_BUF    4096
#define MODEM_DTE_BUF        4096
#define MODEM_TASK_STACK     4096
#define MODEM_TASK_PRIO      5
#define MODEM_SYNC_TRIES     15         // essais de AT (1 s d'écart) au démarrage
#define MODEM_PIN_WAIT_S     10         // attente de CPIN: READY après envoi du PIN
#define MODEM_SIM_WAIT_S     45         // SIM lisible (AT+CPIN?) après le démarrage du modem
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
#define RECOVERY_MAX_SIM_FAILS   2      // essais avec SIM pas prête avant redémarrage du modem
#define RECOVERY_MAX_PPP_FAILS   3      // relances CMUX+PPP sans IP avant redémarrage du modem

// --- sessions (F10) ---
#define SCAN_INTERVAL_S      300        // 0 = continu ; sinon 60..3600
#define SESSION_MAX_MS       60000      // durée max d'une session (budget F10)
#define SCAN_TASK_STACK      4096
#define SCAN_TASK_PRIO       3
#define WDT_SLICE_MS         10000      // attente découpée pour nourrir le watchdog (F10)
#define SCAN_PARK_TIMEOUT_MS (SESSION_MAX_MS + 5000)   // F15 : délai laissé au scan pour se garer
#define SCAN_GATE_POLL_MS    250        // F15 : pas de sondage de radio_scan_gate()
#define SCAN_WAIT_SLICE_MS   500        // F15 : tranche d'attente d'intervalle ; avec
                                        // SCAN_GATE_POLL_MS, parking en moins d'une seconde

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
#define WIFI_SCAN_PASSES     2          // défaut ; modifiable à distance (F13, 1..3)
#define WIFI_PASSES_MIN      1
#define WIFI_PASSES_MAX      3
#define WIFI_ACTIVE_MIN_MS   30
#define WIFI_ACTIVE_MAX_MS   120
#define WIFI_PASSIVE_MS      200
#define WIFI_PASSIVE_EVERY   5          // 1 passe passive toutes les N sessions

// --- scan BLE (F9) ---
#define BLE_SCAN_MS          10000      // défaut ; modifiable à distance (F13, 0 ou 3000..20000)
#define BLE_MS_MIN           3000       // 0 = pas de scan BLE
#define BLE_MS_MAX           20000
#define BLE_CODED            1          // 1 = ajoute le PHY Coded (longue portee)

// --- détection passive des skimmers et des trackers connus (F9-11) ---
// Uniquement les annonces déjà décodées : aucune émission, aucun paquet supplémentaire.
// Un skimmer n'est jamais publié comme une certitude : la remontée dit « suspect ».
#define BLE_ALERT_STRICT     1          // 1 = signatures fortes seules ; 0 = mode large (plus de rappels)
#define BLE_ALERT_MSG_MAX    512        // taille maximale du message publié sur ecole/<id>/ext
#define BLE_ALERT_NAME_MAX   16         // longueur utile du nom recopié dans un exemple
#define BLE_ALERT_EXAMPLES   3          // appareils cités dans le résumé publié
#define BLE_ALERT_SEEN       16         // appareils mémorisés pour n'être comptés qu'une fois
#define BLE_ALERT_NEAR_DBM   (-75)      // proximité exigée par le mode large (jamais suffisante seule)

// Company ID remarquables (AD 0xFF).
#define BLE_ALERT_CID_APPLE  0x004C     // Apple : réseau Find My (AirTag et accessoires)
#define BLE_ALERT_CID_GENERIC 0x02E5    // modules génériques (Espressif) : profil de skimmer du mode large

// UUID16 de service remarquables (AD 0x02/0x03/0x16).
#define BLE_ALERT_UUID_FINDMY   0xFD6F  // accessoire Find My / notification d'exposition
#define BLE_ALERT_UUID_TILE     0xFEEC  // Tile
#define BLE_ALERT_UUID_TILE_V1  0xFE9F  // Tile (génération précédente)
#define BLE_ALERT_UUID_SMARTTAG 0xFD5A  // Samsung Galaxy SmartTag
#define BLE_ALERT_UUID_TRACKR   0xFEA4  // TrackR
#define BLE_ALERT_UUID_HID      0x1812  // HID over GATT (repli du mode large)

// Apparences HID (AD 0x19) : 0x03C0 générique, 0x03C1 clavier, 0x03C2 souris, 0x03C4 manette.
#define BLE_ALERT_APP_HID_MIN  0x03C0
#define BLE_ALERT_APP_HID_MAX  0x03C4

// Noms d'usine des modules série-BLE génériques que l'on retrouve derrière un skimmer de lecteur
// de cartes. Comparaison insensible à la casse, sur un fragment du nom annoncé.
#define BLE_ALERT_NAMES_SKIMMER "HC-05", "HC-06", "HMSoft", "JDY-", "BT04", "CC41", "AT-09", "MLT-BT05"
// Noms de trackers connus : repli du mode large quand l'UUID propriétaire manque.
#define BLE_ALERT_NAMES_TRACKER "Tile", "TrackR", "SmartTag", "Chipolo", "AirTag"

// --- écoute passive (F8, F9, F13) ---
#define SCAN_PASSIVE_ONLY    0          // défaut ; 1 = aucune émission : Wi-Fi et BLE passifs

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
#define AP_SSID              "esp32c5-cfg"   // SoftAP OUVERT (portail captif, sans mot de passe)
#define AP_CHANNEL           6
#define AP_MAX_CONN          4
#define PORTAL_AP_IP_ADDR    "192.168.4.1"   // adresse fixe du SoftAP (DHCP lwIP)
#define PORTAL_DNS_STACK     3072       // tâche DNS captif, vit le temps du travail portal
#define PORTAL_DNS_PORT      53         // DNS captif (toute requête -> 192.168.4.1)
#define PORTAL_HTTP_STACK    4096       // pile du serveur HTTP du portail
#define PORTAL_HTTP_SOCKETS  4          // connexions HTTP simultanées
#define STA_TIMEOUT_S        60         // travail sta : attente de l'IP

// --- travail deauth ---
#define WIFI_CHANNEL_MIN     1          // bornes des canaux acceptés (2,4 et 5 GHz)
#define WIFI_CHANNEL_MAX     196
#define DEAUTH_MAX_S         60         // durée maximale d'un travail deauth
#define DEAUTH_DEFAULT_S     15
#define DEAUTH_BURST         16         // trames par rafale
#define DEAUTH_BURST_MS      20         // écart entre deux trames d'une rafale
#define DEAUTH_PERIOD_MS     100        // écart entre deux rafales

// --- travail handshake WPA2 ---
#define HANDSHAKE_TIMEOUT_S   20         // écoute M1/M2 après la rafale initiale de deauth
#define HANDSHAKE_MAX_S       60         // durée maximale demandée par le C2 (bornage)
#define HANDSHAKE_MARGIN_S    5          // marge de l'échéance radio (canal, promiscuous, formatage)
#define HANDSHAKE_DEAUTH_BURST 5         // trames 0xC0 par rafale (même trame que le travail deauth)
#define HANDSHAKE_DEAUTH_MS   30         // écart entre deux trames d'une rafale
#define HANDSHAKE_REBURST_MS  3000       // nouvelle rafale tant qu'aucun M1 n'a été vu
#define HANDSHAKE_POLL_MS     100        // pas de sondage des fenêtres d'écoute
#define HANDSHAKE_EAPOL_MAX   256        // trame EAPOL M2 gardée (format Hashcat 22000)
#define HANDSHAKE_HASH_MAX    768        // ligne WPA*02* complète (711 octets utiles)

#define MAINT_TIMEOUT_S      600

// --- travail pmkid ---
#define PMKID_TIMEOUT_S      15         // fenêtre d'écoute de l'EAPOL M1 après l'association
#define PMKID_TIMEOUT_MAX_S  60         // durée maximale d'un travail pmkid
#define PMKID_FAKE_PASS      "pmkid-lab-only"   // mot de passe factice (jamais vérifié dans M1)
#define PMKID_LEN            16         // PMKID : KDE constructeur OUI 00:0F:AC type 4

// --- travail lan : inventaire du LAN local après connexion STA ---
#define LAN_TIMEOUT_S          30        // attente du bail DHCP (association comprise)
#define LAN_DUR_S              60        // durée de l'audit après le bail (défaut C2)
#define LAN_DUR_MAX_S          120       // durée maximale demandée par le C2 (bornage)
#define LAN_MARGIN_S           5         // marge de l'échéance radio (association, nettoyage)
#define LAN_HOST_MAX           16        // hôtes retenus (passerelle incluse)
#define LAN_ARP_SLOTS          16        // entrées lues dans la table ARP lwIP (10 par défaut)
#define LAN_ARP_BATCH          8         // requêtes ARP par lot (table lwIP = 10 entrées)
#define LAN_ARP_WAIT_MS        200       // attente des réponses ARP entre deux lots
#define LAN_ARP_PASSES         2         // passes sur le sous-réseau (plafonné à /24)
#define LAN_PREFIX_MIN         24        // plancher du sous-réseau balayé (254 adresses au plus)
#define LAN_SOCK_BATCH         8         // sockets TCP simultanés au maximum
#define LAN_SOCK_TIMEOUT_MS    300       // attente d'une réponse par port et par socket
#define LAN_SOCK_POLL_MS       20        // pas de sondage de l'avancement des connexions

// --- travail wps : détection passive des paramètres WPS (IE 221) ---
#define WPS_DEFAULT_S          20        // fenêtre d'écoute par défaut (C2)
#define WPS_MAX_S              60        // fenêtre d'écoute maximale (bornage C2)
#define WPS_MARGIN_S           5         // marge de l'échéance radio (canal, promiscuous, publication)
#define WPS_POLL_MS            100       // pas de sondage de la fenêtre d'écoute
#define WPS_AP_MAX             16        // AP WPS retenus dans le relevé publié
#define WPS_SSID_MAX           32        // SSID d'un AP (octets utiles)
#define WPS_STR_MAX            32        // attribut texte WPS (fabricant, modèle, nom)

// --- écoute EAPOL (pmkid, handshake) ---
#define EAPOL_CHANNEL_RETRY     20      // tentatives de esp_wifi_set_channel() (scan en cours)
#define EAPOL_CHANNEL_RETRY_MS  50      // écart entre deux tentatives
#define EAPOL_CONNECT_RETRY     3       // tentatives d'association avec le mot de passe factice
#define EAPOL_M1_SLOTS          4       // M1 mémorisés en parallèle (un par client reconnecté)
#define EAPOL_HASH_MAX          HANDSHAKE_HASH_MAX   // ligne Hashcat 22000 (PMKID ou handshake)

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
