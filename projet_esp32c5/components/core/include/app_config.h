#pragma once
#include "sdkconfig.h"
#include "secrets.h"     // AP_PASS, identifiants : hors dépôt (copie de secrets.h.example)

// --- identité / cloud (F11-F13) ---
#define DEVICE_ID            "esp32c5-01"
#define MQTT_URI             "mqtt://broker.exemple:1883"   // identifiants/TLS : hors dépôt
#define BOARD_NAME           "ESP32-C5-WROOM-1"

// --- sessions (F10) ---
#define SCAN_INTERVAL_S      300        // 0 = continu ; sinon 60..3600
#define SESSION_MAX_MS       60000      // durée max d'une session (budget F10)
#define SCAN_TASK_STACK      4096
#define SCAN_TASK_PRIO       3
#define WDT_SLICE_MS         10000      // attente découpée pour nourrir le watchdog (F10)

// --- GNSS (F7) : commandes selon le modem, A VERIFIER ---
#define GNSS_CMD_ON          "AT+CGPS=1"
#define GNSS_CMD_READ        "AT+CGPSINFO"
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

// --- gestionnaire de radio + portail (F15) ---
#define RADIO_TASK_PRIO      4
#define RADIO_TASK_STACK     4096
#define RADIO_QUEUE_LEN      4          // file FIFO des travaux
#define AP_SSID              "esp32c5-cfg"
// AP_PASS (>= 8 car.) : dans secrets.h
#define AP_CHANNEL           6
#define AP_MAX_CONN          4
#define PORTAL_DNS_STACK     3072       // tâche DNS captif, vit le temps du travail portal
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
