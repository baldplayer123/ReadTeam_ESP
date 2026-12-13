#include <inttypes.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "esp_log.h"
#include "esp_system.h"
#include "esp_heap_caps.h"
#include "esp_timer.h"
#if CONFIG_HEAP_TRACING_STANDALONE
#include "esp_heap_trace.h"
#endif
#include "nvs_flash.h"
#include "esp_netif.h"
#include "esp_event.h"
#include "app_config.h"
#include "diag.h"
#include "cellular.h"
#include "gps.h"
#include "scanners.h"
#include "session.h"
#include "radio.h"
#include "jobs.h"
#include "wps.h"
#include "cloud.h"
#include "ota.h"
#include "wigle.h"
#include "civil_time.h"
#include "cJSON.h"
#include "status.h"
#include "esp_wifi_types.h"   // WIFI_AUTH_* / WIFI_CIPHER_TYPE_* (selftest F8)

static const char *TAG = "main";

void app_main(void);   // pas de prototype public dans ESP-IDF : requis par -Wmissing-prototypes

static void nvs_init(void)
{
    esp_err_t err = nvs_flash_init();
    if (err == ESP_ERR_NVS_NO_FREE_PAGES || err == ESP_ERR_NVS_NEW_VERSION_FOUND) {
        ESP_LOGW(TAG, "NVS à effacer (%s)", esp_err_to_name(err));
        ESP_ERROR_CHECK(nvs_flash_erase());
        err = nvs_flash_init();
    }
    ESP_ERROR_CHECK(err);
}

// F1-04 : passe en DEBUG les TAGs listés dans CONFIG_APP_LOG_DEBUG_TAGS ("gps,cellular").
static void apply_debug_tags(void)
{
    char buf[sizeof CONFIG_APP_LOG_DEBUG_TAGS];
    strlcpy(buf, CONFIG_APP_LOG_DEBUG_TAGS, sizeof buf);
    char *save = NULL;
    for (char *t = strtok_r(buf, ", ", &save); t != NULL; t = strtok_r(NULL, ", ", &save)) {
        esp_log_level_set(t, ESP_LOG_DEBUG);
        ESP_LOGI(TAG, "TAG \"%s\" en DEBUG", t);
    }
}

#if CONFIG_APP_SELFTEST
// F1-05 : une ligne W doit se retrouver dans le tampon des erreurs récentes.
static void selftest_f1(void)
{
    ESP_LOGW(TAG, "selftest F1-05 : ligne W de test");
    char lines[2][DIAG_ERR_LINE_LEN];
    int n = diag_recent_errors(lines, 2);
    bool ok = n > 0 && strstr(lines[n - 1], "selftest F1-05") != NULL;
    if (ok) {
        ESP_LOGI(TAG, "selftest F1-05 OK : \"%s\"", lines[n - 1]);
    } else {
        ESP_LOGE(TAG, "selftest F1-05 ÉCHEC (%d ligne(s) capturée(s))", n);
    }
}
#endif

#if CONFIG_APP_SELFTEST
// F2-T4 : une allocation impossible est journalisée (E diag) et le NULL est traité.
// 2 Mo en RAM *interne* : un malloc() ordinaire de 2 Mo réussirait en PSRAM.
static void selftest_f2_alloc_fail(void)
{
    void *p = heap_caps_malloc(2 * 1024 * 1024, MALLOC_CAP_INTERNAL);
    if (p == NULL) {
        ESP_LOGI(TAG, "selftest F2-T4 OK : NULL traité, voir la ligne E diag ci-dessus");
    } else {
        ESP_LOGE(TAG, "selftest F2-T4 ÉCHEC : allocation inattendue");
        heap_caps_free(p);
    }
}

#if CONFIG_HEAP_TRACING_STANDALONE
// F2-T2 : la méthode de recherche de fuite repère un malloc(1024) jamais libéré.
static void selftest_f2_leak(void)
{
    static heap_trace_record_t rec[32];             // RAM interne, debug uniquement
    ESP_ERROR_CHECK(heap_trace_init_standalone(rec, 32));
    ESP_ERROR_CHECK(heap_trace_start(HEAP_TRACE_LEAKS));
    void *leak = malloc(1024);                      // fuite volontaire
    ESP_ERROR_CHECK(heap_trace_stop());

    bool found = false;
    size_t n = heap_trace_get_count();
    for (size_t i = 0; i < n && !found; i++) {
        heap_trace_record_t r;
        if (heap_trace_get(i, &r) == ESP_OK && r.address == leak && r.size == 1024 && !r.freed) {
            found = true;
        }
    }
    heap_trace_dump();
    if (found) {
        ESP_LOGI(TAG, "selftest F2-T2 OK : fuite de 1024 o repérée à %p", leak);
    } else {
        ESP_LOGE(TAG, "selftest F2-T2 ÉCHEC : fuite non repérée (%u enregistrement(s))", (unsigned)n);
    }
    free(leak);                                     // on ne garde pas la fuite
}
#endif
#endif // CONFIG_APP_SELFTEST

#if CONFIG_APP_SELFTEST
// F5-T4 : conversion CSQ -> dBm.
static void selftest_f5(void)
{
    static const int in[]  = {0, 15, 31, 99};
    static const int out[] = {-113, -83, -51, 0};
    bool ok = true;
    for (size_t i = 0; i < sizeof in / sizeof in[0]; i++) {
        if (csq_to_dbm(in[i]) != out[i]) {
            ESP_LOGE(TAG, "selftest F5-T4 : csq_to_dbm(%d) = %d, attendu %d", in[i], csq_to_dbm(in[i]), out[i]);
            ok = false;
        }
    }
    if (ok) {
        ESP_LOGI(TAG, "selftest F5-T4 OK : csq_to_dbm 0/15/31/99 -> -113/-83/-51/0");
    }
}
#endif

#if CONFIG_APP_SELFTEST
// F6-T4 : analyse de l'horloge du modem.
static void selftest_f6(void)
{
    time_t t = 0;
    bool a = cclk_parse("+CCLK: \"26/12/07,13:33:00+04\"", &t) && (long long)t == 1796646780LL;
    time_t t2 = 0;
    bool b = cclk_parse("+CCLK: \"26/12/07,10:33:00-08\"", &t2) && (long long)t2 == 1796646780LL;
    bool c = !cclk_parse("+CCLK: \"80/01/06,00:00:12+00\"", &t);
    bool d = !cclk_parse("ERROR", &t);
    if (a && b && c && d) {
        ESP_LOGI(TAG, "selftest F6-T4 OK : CCLK +04 et -08 -> 1796646780, année 80 et ERROR refusés");
    } else {
        ESP_LOGE(TAG, "selftest F6-T4 ÉCHEC (+04 %d, -08 %d, année 80 %d, ERROR %d)", a, b, c, d);
    }
}
#endif

#if CONFIG_APP_SELFTEST
// F7-T1 : décodage de réponses GNSS (exemple du cahier, format réel A7670, sans fix, illisibles).
static bool near(double a, double b)
{
    return a - b < 1e-5 && b - a < 1e-5;
}

static void selftest_f7(void)
{
    gps_position_t p;
    bool a = gps_parse("+CGPSINFO: 4851.3960,N,00221.1320,E,071226,123300.0,35.0,0.0,0", &p) && p.valid &&
             near(p.lat, 48.85660) && near(p.lon, 2.35220) && p.utc == 1796646780LL;
    bool b = gps_parse("+CGPSINFO: 3345.123456,S,07037.654321,W,071226,123300.00,520.4,0.000,", &p) && p.valid &&
             near(p.lat, -33.752058) && near(p.lon, -70.627572);
    bool c = gps_parse("+CGPSINFO: ,,,,,,,,", &p) && !p.valid;
    bool d = !gps_parse("ERROR", &p) && !p.valid;
    bool e = !gps_parse("+CGPSINFO: 48A1.0,N,00221.1320,E,071226,123300.0,35.0,0.0,0", &p);
    bool f = gps_parse("+CGPSINFO: 0000.0000,N,00000.0000,E,071226,123300.0,0.0,0.0,0", &p) && !p.valid;
    // +CGNSSINFO (A76xx), degrés décimaux puis NMEA : satellites = 6+3+2+1, HDOP 0.9.
    bool g = gps_parse("+CGNSSINFO: 3,06,03,02,01,48.856600,N,2.352200,E,071226,123300.00,35.0,0.000,,1.5,0.9,1.2", &p) &&
             p.valid && near(p.lat, 48.8566) && near(p.lon, 2.3522) && p.n_sat == 12 && p.hdop > 0.89f &&
             p.hdop < 0.91f && p.utc == 1796646780LL;
    bool h = gps_parse("+CGNSSINFO: 3,06,03,02,01,4851.396000,N,00221.132000,E,071226,123300.00,35.0,0.000,,1.5,0.9,1.2", &p) &&
             p.valid && near(p.lat, 48.8566) && near(p.lon, 2.3522);
    bool i = gps_parse("+CGNSSINFO: ,,,,,,,,", &p) && !p.valid;
    // Forme réelle relevée sur l'A7670E (GLONASS vide, 16 GPS + 5 Galileo), coordonnées fictives.
    bool j = gps_parse("+CGNSSINFO: 3,16,,05,00,48.856600,N,2.352200,E,071226,123300.00,142.0,0.0,,2.1,1.5,1.4", &p) &&
             p.valid && p.n_sat == 21 && near(p.lat, 48.8566);
    if (a && b && c && d && e && f && g && h && i && j) {
        ESP_LOGI(TAG, "selftest F7-T1 OK : CGPSINFO (cahier, S/W, sans fix, illisible, (0,0)), ERROR, "
                      "CGNSSINFO (décimal, NMEA, sans fix, forme A7670E)");
    } else {
        ESP_LOGE(TAG, "selftest F7-T1 ÉCHEC (cahier %d, S/W %d, sans fix %d, ERROR %d, illisible %d, (0,0) %d, "
                      "CGNSS déc %d, CGNSS NMEA %d, CGNSS vide %d, A7670E %d)", a, b, c, d, e, f, g, h, i, j);
    }
}
#endif

#if CONFIG_APP_SELFTEST
// F8 : fusion par BSSID (meilleur RSSI) et remplacement du plus faible quand le tableau est plein.
static wifi_obs_t obs(uint8_t id, int8_t rssi)
{
    wifi_obs_t o = {.bssid = {0x02, 0, 0, 0, 0, id}, .rssi = rssi};
    return o;
}

static void selftest_f8(void)
{
    wifi_obs_t t[2];
    int n = 0;
    uint16_t ign = 0;
    wifi_obs_t a = obs(1, -70), b = obs(2, -60), a2 = obs(1, -50), c = obs(3, -80), d = obs(4, -55);
    wifi_obs_merge(t, 2, &n, &a, &ign);
    wifi_obs_merge(t, 2, &n, &b, &ign);
    wifi_obs_merge(t, 2, &n, &a2, &ign);         // même BSSID : RSSI -70 -> -50, pas de doublon
    bool dedup = n == 2 && ign == 0 && t[0].rssi == -50;
    wifi_obs_merge(t, 2, &n, &c, &ign);          // plein, plus faible que tous : ignoré
    bool weak = n == 2 && ign == 1 && t[0].bssid[5] == 1 && t[1].bssid[5] == 2;
    wifi_obs_merge(t, 2, &n, &d, &ign);          // plein, -55 > -60 : remplace B
    bool repl = n == 2 && ign == 2 && t[1].bssid[5] == 4 && t[1].rssi == -55;
    // Capacités au format WiGLE / Android.
    static const struct {
        uint8_t auth, pairwise, flags;
        const char *expect;
    } caps[] = {
        {WIFI_AUTH_WPA2_PSK, WIFI_CIPHER_TYPE_CCMP, OBS_WPS, "[WPA2-PSK-CCMP][WPS][ESS]"},
        {WIFI_AUTH_WPA_WPA2_PSK, WIFI_CIPHER_TYPE_TKIP_CCMP, 0, "[WPA-PSK-CCMP+TKIP][WPA2-PSK-CCMP+TKIP][ESS]"},
        {WIFI_AUTH_WPA2_WPA3_PSK, WIFI_CIPHER_TYPE_CCMP, 0, "[WPA2-PSK-CCMP][WPA3-SAE-CCMP][ESS]"},
        {WIFI_AUTH_WPA3_PSK, WIFI_CIPHER_TYPE_CCMP, 0, "[WPA3-SAE-CCMP][ESS]"},
        {WIFI_AUTH_ENTERPRISE, WIFI_CIPHER_TYPE_CCMP, 0, "[WPA2-EAP-CCMP][ESS]"},
        {WIFI_AUTH_WEP, WIFI_CIPHER_TYPE_WEP40, 0, "[WEP][ESS]"},
        {WIFI_AUTH_OPEN, WIFI_CIPHER_TYPE_NONE, 0, "[ESS]"},
    };
    // Unicast non lu (NONE) mais groupe CCMP : forme relevée sur des box SFR WPA2/WPA3.
    wifi_obs_t sfr = {.auth = WIFI_AUTH_WPA2_WPA3_PSK, .pairwise = WIFI_CIPHER_TYPE_NONE,
                      .group = WIFI_CIPHER_TYPE_CCMP};
    char sfr_cs[64];
    wifi_caps_str(&sfr, sfr_cs, sizeof sfr_cs);
    bool sfr_ok = strcmp(sfr_cs, "[WPA2-PSK-CCMP][WPA3-SAE-CCMP][ESS]") == 0;
    if (!sfr_ok) {
        ESP_LOGE(TAG, "selftest F8 capacités (unicast absent) : \"%s\"", sfr_cs);
    }
    bool caps_ok = true;
    for (size_t k = 0; k < sizeof caps / sizeof caps[0]; k++) {
        wifi_obs_t o = {.auth = caps[k].auth, .pairwise = caps[k].pairwise, .flags = caps[k].flags};
        char cs[64];                                 // pas « b » : masquerait l'observation b (-Wshadow)
        wifi_caps_str(&o, cs, sizeof cs);
        if (strcmp(cs, caps[k].expect) != 0) {
            ESP_LOGE(TAG, "selftest F8 capacités : \"%s\", attendu \"%s\"", cs, caps[k].expect);
            caps_ok = false;
        }
    }
    char small[12];                                  // tampon trop petit : tronqué, jamais débordé
    wifi_obs_t big = {.auth = WIFI_AUTH_WPA2_WPA3_PSK, .pairwise = WIFI_CIPHER_TYPE_CCMP, .flags = OBS_WPS};
    wifi_caps_str(&big, small, sizeof small);
    caps_ok = caps_ok && sfr_ok && strlen(small) < sizeof small;
    if (dedup && weak && repl && caps_ok) {
        ESP_LOGI(TAG, "selftest F8 OK : fusion par BSSID, plus faible ignoré, plus faible remplacé, capacités WiGLE");
    } else {
        ESP_LOGE(TAG, "selftest F8 ÉCHEC (fusion %d, ignoré %d, remplacé %d, capacités %d)", dedup, weak, repl, caps_ok);
    }
}
#endif

#if CONFIG_APP_SELFTEST
// F9 : décodage AD et table des appareils.
static void selftest_f9(void)
{
    // Flags, nom court "Ab", UUID16 0x180F + 0xFE9F, Tx -8 dBm, apparence 0x00C1, fabricant 0x004C,
    // données de service 0xFD6F, puis nom complet "Montre" qui doit l'emporter.
    static const uint8_t adv[] = {
        0x02, 0x01, 0x06,
        0x03, 0x08, 'A', 'b',
        0x05, 0x03, 0x0F, 0x18, 0x9F, 0xFE,
        0x02, 0x0A, 0xF8,
        0x03, 0x19, 0xC1, 0x00,
        0x05, 0xFF, 0x4C, 0x00, 0x12, 0x34,
        0x05, 0x16, 0x6F, 0xFD, 0x01, 0x02,
        0x07, 0x09, 'M', 'o', 'n', 't', 'r', 'e',
    };
    ble_obs_t o = {.tx_power = 127, .mfgr_id = 0xFFFF};
    bool parse = ble_adv_parse(&o, adv, sizeof adv) && strcmp(o.name, "Montre") == 0 && o.name_complete &&
                 o.tx_power == -8 && o.appearance == 0x00C1 && o.mfgr_id == 0x004C && o.n_uuid16 == 3 &&
                 o.uuid16[0] == 0x180F && o.uuid16[1] == 0xFE9F && o.uuid16[2] == 0xFD6F;
    static const uint8_t trunc[] = {0x03, 0x08, 'X', 'Y', 0x09, 0x09, 'Z'};   // 2e structure tronquée
    ble_obs_t o2 = {.tx_power = 127, .mfgr_id = 0xFFFF};
    bool tr = !ble_adv_parse(&o2, trunc, sizeof trunc) && strcmp(o2.name, "XY") == 0;

    static const uint8_t a_static[6] = {0xC1, 1, 2, 3, 4, 5}, a_rpa[6] = {0x41, 1, 2, 3, 4, 5};
    bool kind = ble_addr_kind(false, a_static) == BADDR_STATIC && ble_addr_kind(false, a_rpa) == BADDR_RPA &&
                ble_addr_kind(true, a_rpa) == BADDR_PUBLIC;

    ble_obs_t t[2];
    int n = 0;
    uint16_t ign = 0;
    static const uint8_t A1[6] = {1}, A2[6] = {2}, A3[6] = {3}, A4[6] = {4};
    ble_obs_find_or_add(t, 2, &n, A1, 0, -70, 0, &ign);
    ble_obs_find_or_add(t, 2, &n, A2, 0, -60, 0, &ign);
    ble_obs_find_or_add(t, 2, &n, A1, 0, -50, 0, &ign);          // même adresse : RSSI max
    bool dedup = n == 2 && t[0].rssi == -50;
    bool weak = ble_obs_find_or_add(t, 2, &n, A3, 0, -80, 0, &ign) == NULL && ign == 1;
    bool repl = ble_obs_find_or_add(t, 2, &n, A4, 0, -55, 0, &ign) == &t[1] && t[1].addr[0] == 4 &&
                t[1].tx_power == 127 && t[1].mfgr_id == 0xFFFF;
    if (parse && tr && kind && dedup && weak && repl) {
        ESP_LOGI(TAG, "selftest F9 OK : AD (nom complet, Tx, apparence, fabricant, UUID), tronquée, "
                      "nature d'adresse, table");
    } else {
        ESP_LOGE(TAG, "selftest F9 ÉCHEC (AD %d, tronquée %d, adresse %d, fusion %d, ignoré %d, remplacé %d)",
                 parse, tr, kind, dedup, weak, repl);
    }
}
#endif

#if CONFIG_APP_SELFTEST
// F12 : lignes WiGLE (F12-T1, F12-T2) et découpage en messages (F12-T3).
static void selftest_f12(void)
{
    static const char hdr[] = "WigleWifi-1.6,appRelease=test\nMAC,SSID,AuthMode,FirstSeen,Channel,Frequency,RSSI,"
                              "CurrentLatitude,CurrentLongitude,AltitudeMeters,AccuracyMeters,RCOIs,MfgrId,Type\n";
    scan_session_t *s = heap_caps_calloc(1, sizeof *s, MALLOC_CAP_SPIRAM);
    char *buf = heap_caps_malloc(MSG_MAX_BYTES, MALLOC_CAP_SPIRAM);
    if (s == NULL || buf == NULL) {
        ESP_LOGE(TAG, "selftest F12 : pas de mémoire");
        free(s);
        free(buf);
        return;
    }
    wigle_init(hdr);                                 // remplacé par le vrai en-tête dans cloud_start()

    // F12-T1 : deux positions (t = 0 s et 20 s), Wi-Fi vu à 17 s -> position de t = 20 s, 12:33:17.
    int64_t t20 = civil_to_unix(2026, 12, 7, 12, 33, 20);
    s->fix[0] = (gps_position_t){.valid = true, .lat = 48.8566, .lon = 2.3522, .alt_m = 35, .hdop = 0.9f,
                                 .utc = t20 - 20};
    s->fix[1] = (gps_position_t){.valid = true, .lat = 48.857, .lon = 2.353, .alt_m = 36, .utc = t20};
    s->fix_t_off[0] = 0;
    s->fix_t_off[1] = 20;
    wifi_obs_t w = {.bssid = {0xa4, 0x2b, 0xb0, 0x11, 0x22, 0x33}, .ssid = "Caf\xc3\xa9, \"libre\"", .rssi = -67,
                    .channel = 149, .auth = WIFI_AUTH_WPA2_PSK, .pairwise = WIFI_CIPHER_TYPE_CCMP, .t_off_s = 17};
    ble_obs_t b = {.addr = {0xd0, 0x03, 0xdf, 0xc1, 0xed, 0xad}, .name = "Galaxy Buds", .rssi = -77,
                   .mfgr_id = 117, .t_off_s = 5};
    char row[320];
    wigle_wifi_row(row, sizeof row, s, &w);
    bool t1w = strcmp(row, "a4:2b:b0:11:22:33,\"Caf\xc3\xa9, \"\"libre\"\"\",[WPA2-PSK-CCMP][ESS],2026-12-07 12:33:17,"
                           "149,5745,-67,48.8570000,2.3530000,36,10.0,,,WIFI\n") == 0;
    if (!t1w) ESP_LOGE(TAG, "selftest F12-T1 Wi-Fi : %s", row);
    wigle_ble_row(row, sizeof row, s, &b);           // t = 5 s -> position de t = 0, HDOP 0,9 -> 4,5 m
    bool t1b = strcmp(row, "d0:03:df:c1:ed:ad,Galaxy Buds,Misc [LE],2026-12-07 12:33:05,0,,-77,48.8566000,"
                           "2.3522000,35,4.5,,117,BLE\n") == 0;
    if (!t1b) ESP_LOGE(TAG, "selftest F12-T1 BLE : %s", row);
    s->fix[0].lat = -0.05;                           // signe des coordonnées en virgule fixe
    s->fix[0].lon = -70.6543211;
    b.mfgr_id = 0xFFFF;                              // fabricant absent : colonne vide
    wigle_ble_row(row, sizeof row, s, &b);
    bool neg = strstr(row, ",-0.0500000,-70.6543211,35,4.5,,,BLE\n") != NULL;
    if (!neg) ESP_LOGE(TAG, "selftest F12 coordonnées négatives : %s", row);

    // F12-T2 : fréquences.
    bool t2 = wigle_freq_mhz(1) == 2412 && wigle_freq_mhz(13) == 2472 && wigle_freq_mhz(14) == 2484 &&
              wigle_freq_mhz(36) == 5180 && wigle_freq_mhz(165) == 5825;

    // F12-T3 : session pleine, SSID et noms de longueur maximale -> messages <= MSG_MAX_BYTES.
    s->wifi_count = WIFI_MAX;
    s->ble_count = BLE_MAX;
    for (int i = 0; i < WIFI_MAX; i++) {
        s->wifi[i] = w;
        s->wifi[i].bssid[5] = (uint8_t)i;
        memset(s->wifi[i].ssid, 'x', 32);
        s->wifi[i].ssid[32] = '\0';
        s->wifi[i].auth = WIFI_AUTH_WPA2_WPA3_PSK;
        s->wifi[i].flags = OBS_WPS;
    }
    for (int i = 0; i < BLE_MAX; i++) {
        s->ble[i] = b;
        s->ble[i].addr[5] = (uint8_t)i;
        memset(s->ble[i].name, 'y', 31);
        s->ble[i].name[31] = '\0';
    }
    int wi = 0, bi = 0, skipped = 0, parts = 0, rows = 0, len;
    bool sizes = true;
    while ((len = wigle_chunk(s, &wi, &bi, buf, MSG_MAX_BYTES, &skipped)) > 0) {
        parts++;
        sizes = sizes && len < MSG_MAX_BYTES && strncmp(buf, hdr, sizeof hdr - 1) == 0;
        for (int k = 0; k < len; k++) rows += buf[k] == '\n';
        rows -= 2;
    }
    bool t3a = sizes && rows == WIFI_MAX + BLE_MAX && skipped == 0;
    for (int i = 0; i < 3; i++) s->fix[i].valid = false;      // aucune position : aucune ligne
    wi = bi = skipped = 0;
    bool t3b = wigle_chunk(s, &wi, &bi, buf, MSG_MAX_BYTES, &skipped) == 0 && skipped == WIFI_MAX + BLE_MAX;

    if (t1w && t1b && neg && t2 && t3a && t3b) {
        ESP_LOGI(TAG, "selftest F12 OK : lignes WiGLE, fréquences, session pleine en %d messages de <= %d o "
                 "(%d lignes), sans position : %d nofix", parts, MSG_MAX_BYTES, rows, WIFI_MAX + BLE_MAX);
    } else {
        ESP_LOGE(TAG, "selftest F12 ÉCHEC (T1 Wi-Fi %d, T1 BLE %d, négatif %d, T2 %d, T3 %d (%d messages, %d lignes, "
                 "tailles %d), T3 sans position %d)", t1w, t1b, neg, t2, t3a, parts, rows, sizes, t3b);
    }
    free(s);
    free(buf);
}
#endif

#if CONFIG_APP_SELFTEST
// F15 : parseur d'IE WPS (commande wps), sur un IE réel anonymisé et des cas tronqués.
static void selftest_f15(void)
{
    // IE 221 d'un AP de laboratoire (identité anonymisée) : OUI 00:50:F2 type 4, version 1.0,
    // état configuré, Device Password ID PushButton, Config Methods écran+clavier+bouton
    // (0x0188), AP Setup Locked à 0, fabricant « ACME », modèle « RT-9000 », nom « ACME-RT9000 ».
    static const uint8_t wps_ie[] = {
        0x00, 0x50, 0xF2, 0x04,
        0x10, 0x4A, 0x00, 0x01, 0x10,
        0x10, 0x44, 0x00, 0x01, 0x02,
        0x10, 0x12, 0x00, 0x02, 0x00, 0x04,
        0x10, 0x08, 0x00, 0x02, 0x01, 0x88,
        0x10, 0x57, 0x00, 0x01, 0x00,
        0x10, 0x21, 0x00, 0x04, 'A', 'C', 'M', 'E',
        0x10, 0x23, 0x00, 0x07, 'R', 'T', '-', '9', '0', '0', '0',
        0x10, 0x11, 0x00, 0x0B, 'A', 'C', 'M', 'E', '-', 'R', 'T', '9', '0', '0', '0',
    };
    // Même AP en cours d'appairage : Selected Registrar et AP Setup Locked à 1, PIN par défaut
    // (Device Password ID 0x0000) et Config Methods bouton (0x0040).
    static const uint8_t wps_ie_locked[] = {
        0x00, 0x50, 0xF2, 0x04,
        0x10, 0x4A, 0x00, 0x01, 0x10,
        0x10, 0x41, 0x00, 0x01, 0x01,
        0x10, 0x57, 0x00, 0x01, 0x01,
        0x10, 0x12, 0x00, 0x02, 0x00, 0x00,
        0x10, 0x08, 0x00, 0x02, 0x00, 0x40,
    };
    // IE 221 d'un autre constructeur (OUI 00:0F:AC) : jamais pris pour du WPS.
    static const uint8_t other_ie[] = { 0x00, 0x0F, 0xAC, 0x04, 0x10, 0x4A, 0x00, 0x01, 0x10 };
    // Fabricant contenant un 0x00 : remplacé, la chaîne C reste lisible.
    static const uint8_t nul_ie[] = {
        0x00, 0x50, 0xF2, 0x04, 0x10, 0x21, 0x00, 0x03, 'A', 0x00, 'C',
    };

    wps_info_t info;
    const bool full = wps_parse_ie(wps_ie, sizeof wps_ie, &info) && info.present &&
                      info.version == 0x10 && info.state == 0x02 && !info.selected_registrar &&
                      !info.locked && info.dp_id == 0x0004 && info.config_methods == 0x0188 &&
                      strcmp(info.manufacturer, "ACME") == 0 &&
                      strcmp(info.model, "RT-9000") == 0 &&
                      strcmp(info.device_name, "ACME-RT9000") == 0;
    const bool locked = wps_parse_ie(wps_ie_locked, sizeof wps_ie_locked, &info) && info.present &&
                        info.selected_registrar && info.locked && info.dp_id == 0x0000 &&
                        info.config_methods == 0x0040;
    const bool other = !wps_parse_ie(other_ie, sizeof other_ie, &info) && !info.present;
    const bool aside = !wps_parse_ie(NULL, 0, &info) && !wps_parse_ie(wps_ie, sizeof wps_ie, NULL);
    const bool ctrl = wps_parse_ie(nul_ie, sizeof nul_ie, &info) &&
                      strcmp(info.manufacturer, "A?C") == 0;
    // Troncatures : entrée trop courte, en-tête seul, milieu d'un attribut, longueur annoncée
    // au-delà de la charge : jamais de lecture hors tampon, les attributs déjà lus sont gardés.
    const bool trunc_short = !wps_parse_ie(wps_ie, 3, &info);
    const bool trunc_hdr = wps_parse_ie(wps_ie, 4, &info) && info.present &&
                           info.version == 0 && info.manufacturer[0] == '\0';
    const bool trunc_attr = wps_parse_ie(wps_ie, 14, &info) && info.version == 0x10 &&
                            info.state == 0x02 && info.dp_id == 0 && info.manufacturer[0] == '\0';
    const bool trunc_mid = wps_parse_ie(wps_ie, 29, &info) && info.dp_id == 0x0004 &&
                           info.config_methods == 0x0188 && info.manufacturer[0] == '\0';
    const bool trunc_len = wps_parse_ie(wps_ie, 37, &info) && !info.locked &&
                           info.manufacturer[0] == '\0' && info.device_name[0] == '\0';
    if (full && locked && other && aside && ctrl && trunc_short && trunc_hdr && trunc_attr &&
        trunc_mid && trunc_len) {
        ESP_LOGI(TAG, "selftest F15 OK : IE WPS complet, verrouillé, OUI étranger, 0x00, troncatures");
    } else {
        ESP_LOGE(TAG, "selftest F15 ÉCHEC (complet %d, verrouillé %d, étranger %d, arguments %d, "
                 "contrôle %d, tronqué court %d/en-tête %d/attribut %d/milieu %d/longueur %d)",
                 full, locked, other, aside, ctrl, trunc_short, trunc_hdr, trunc_attr, trunc_mid,
                 trunc_len);
    }
}
#endif

#if CONFIG_APP_F8_SCAN_LOOP || CONFIG_APP_F9_SCAN_LOOP
// SSID / nom affichable : octets de contrôle remplacés par '?'.
static void printable_ssid(const char *in, char *out, size_t len)
{
    size_t i = 0;
    for (; in[i] != '\0' && i + 1 < len; i++) {
        unsigned char ch = (unsigned char)in[i];
        out[i] = (ch < 0x20 || ch == 0x7f) ? '?' : (char)ch;
    }
    out[i] = '\0';
}
#endif

#if CONFIG_APP_F9_SCAN_LOOP
static int cmp_ble_rssi_desc(const void *a, const void *b)
{
    return ((const ble_obs_t *)b)->rssi - ((const ble_obs_t *)a)->rssi;
}

static void print_ble_table(ble_obs_t *t, int n)
{
    static const char *const KIND[] = {"public", "statique", "RPA", "NRPA"};
    qsort(t, (size_t)n, sizeof *t, cmp_ble_rssi_desc);
    ESP_LOGI(TAG, "F9-T1 : %d appareils (adresse / nature / dBm / Tx / fabricant / apparence / UUID16 / "
                  "drapeaux / nom)", n);
    for (int i = 0; i < n; i++) {
        const ble_obs_t *o = &t[i];
        char name[32], mfg[12] = "-", tx[12] = "-", app[12] = "-", uu[20] = "";  // 12 : -Wformat-truncation=2
        printable_ssid(o->name, name, sizeof name);
        if (o->mfgr_id != 0xFFFF) {
            snprintf(mfg, sizeof mfg, "%04X", o->mfgr_id);
        }
        if (o->tx_power != 127) {
            snprintf(tx, sizeof tx, "%d", o->tx_power);
        }
        if (o->appearance != 0) {
            snprintf(app, sizeof app, "%04X", o->appearance);
        }
        for (int k = 0, p = 0; k < o->n_uuid16 && p < (int)sizeof uu - 6; k++) {
            p += snprintf(uu + p, sizeof uu - (size_t)p, "%s%04X", k ? "," : "", o->uuid16[k]);
        }
        ESP_LOGI(TAG, "%02x:%02x:%02x:%02x:%02x:%02x %-8s %4d %4s %-4s %-4s %-14s %s%s%s%s%s %s%s",
                 o->addr[0], o->addr[1], o->addr[2], o->addr[3], o->addr[4], o->addr[5],
                 KIND[o->addr_kind & 3], o->rssi, tx, mfg, app, uu[0] ? uu : "-",
                 (o->flags & BOBS_CONN) ? "C" : "-", (o->flags & BOBS_SCAN) ? "S" : "-",
                 (o->flags & BOBS_RSP) ? "R" : "-", (o->flags & BOBS_EXT) ? "E" : "-",
                 (o->flags & BOBS_CODED) ? "L" : "-", name, (o->name[0] && !o->name_complete) ? " (court)" : "");
    }
}

static void radio_loop_task(void *arg)
{
    (void)arg;
    wifi_obs_t *w = heap_caps_calloc(WIFI_MAX, sizeof *w, MALLOC_CAP_SPIRAM);
    ble_obs_t *b = heap_caps_calloc(BLE_MAX, sizeof *b, MALLOC_CAP_SPIRAM);
    if (w == NULL || b == NULL) {
        ESP_LOGE(TAG, "F9 : pas de mémoire pour les tables");
        free(w);
        free(b);
        vTaskDelete(NULL);
        return;
    }
    size_t min_start = heap_caps_get_minimum_free_size(MALLOC_CAP_INTERNAL);
    int errors = 0, max_b = 0, max_named = 0;
    uint32_t max_ms = 0;
    for (int k = 1; k <= CONFIG_APP_F9_SCAN_COUNT; k++) {
        uint16_t ign_w = 0, ign_b = 0;
        int64_t t0 = esp_timer_get_time();
        int nw = wifi_scan_run(w, WIFI_MAX, t0, WIFI_SCAN_PASSES, false, false, &ign_w);
        int64_t tb = esp_timer_get_time();
        int nb = ble_scan_run(b, BLE_MAX, BLE_SCAN_MS, t0, false, &ign_b);
        uint32_t ms_b = (uint32_t)((esp_timer_get_time() - tb) / 1000);
        if (nw < 0 || nb < 0) {
            errors++;
            continue;
        }
        int named = 0, ext = 0, coded = 0;
        for (int i = 0; i < nb; i++) {
            named += b[i].name[0] != '\0';
            ext += (b[i].flags & BOBS_EXT) != 0;
            coded += (b[i].flags & BOBS_CODED) != 0;
        }
        ESP_LOGI(TAG, "F9 cycle %d/%d : Wi-Fi %d réseaux ; BLE %d appareils (%d nommés, %d étendus, %d Coded), "
                      "%u rapports ignorés, %" PRIu32 " ms",
                 k, CONFIG_APP_F9_SCAN_COUNT, nw, nb, named, ext, coded, ign_b, ms_b);
        if (k == 1) {
            print_ble_table(b, nb);
        }
        if (nb > max_b) {
            max_b = nb;
        }
        if (named > max_named) {
            max_named = named;
        }
        if (ms_b > max_ms) {
            max_ms = ms_b;
        }
        if (k % 5 == 0) {
            diag_print_mem("Wi-Fi + BLE");
        }
        vTaskDelay(pdMS_TO_TICKS(1000));
    }
    size_t min_end = heap_caps_get_minimum_free_size(MALLOC_CAP_INTERNAL);
    ESP_LOGI(TAG, "F9-T5 terminé : %d cycles, %d erreur(s), max %d appareils BLE (%d nommés), scan BLE le plus "
                  "long %" PRIu32 " ms, minimum RAM interne %u -> %u o (%d o)",
             CONFIG_APP_F9_SCAN_COUNT, errors, max_b, max_named, max_ms, (unsigned)min_start, (unsigned)min_end,
             (int)min_end - (int)min_start);
    diag_print_stack("radio_loop", NULL);
    free(w);
    free(b);
    vTaskDelete(NULL);
}
#endif

#if CONFIG_APP_F8_SCAN_LOOP
static int cmp_rssi_desc(const void *a, const void *b)
{
    return ((const wifi_obs_t *)b)->rssi - ((const wifi_obs_t *)a)->rssi;
}

static void print_obs_table(wifi_obs_t *t, int n)
{
    static const char *const BW[] = {"?", "20", "40", "80", "160", "80+80"};
    qsort(t, (size_t)n, sizeof *t, cmp_rssi_desc);
    ESP_LOGI(TAG, "F8-T1 : %d réseaux (BSSID / dBm / voie / MHz / capacités WiGLE / chiffr. groupe / PHY / pays / SSID)", n);
    for (int i = 0; i < n; i++) {
        const wifi_obs_t *o = &t[i];
        char ssid[33], caps[64];
        printable_ssid(o->ssid, ssid, sizeof ssid);
        wifi_caps_str(o, caps, sizeof caps);
        const char *grp = wifi_cipher_str(o->group);
        ESP_LOGI(TAG, "%02x:%02x:%02x:%02x:%02x:%02x %4d %3u %-5s %-42s %-9s %s%s%s%s%s%s %-2s %s",
                 o->bssid[0], o->bssid[1], o->bssid[2], o->bssid[3], o->bssid[4], o->bssid[5], o->rssi,
                 o->channel, BW[o->bw < 6 ? o->bw : 0], caps, grp[0] != '\0' ? grp : "-",
                 (o->phy & PHY_B) ? "b" : "", (o->phy & PHY_G) ? "g" : "", (o->phy & PHY_N) ? "n" : "",
                 (o->phy & PHY_A) ? "a" : "", (o->phy & PHY_AC) ? "ac" : "", (o->phy & PHY_AX) ? "ax" : "",
                 o->country, (o->flags & OBS_HIDDEN) ? "<caché>" : ssid);
    }
}

static void wifi_loop_task(void *arg)
{
    (void)arg;
    wifi_obs_t *t = heap_caps_calloc(WIFI_MAX, sizeof *t, MALLOC_CAP_SPIRAM);
    if (t == NULL) {
        t = calloc(WIFI_MAX, sizeof *t);
    }
    if (t == NULL) {
        ESP_LOGE(TAG, "F8 : pas de mémoire pour %d observations", WIFI_MAX);
        vTaskDelete(NULL);
        return;
    }
    size_t min_start = heap_caps_get_minimum_free_size(MALLOC_CAP_INTERNAL);
    int errors = 0, max_n = 0;
    uint32_t max_ms = 0;
    for (int k = 1; k <= CONFIG_APP_F8_SCAN_COUNT; k++) {
        uint16_t ign = 0;
        bool passive = (k % WIFI_PASSIVE_EVERY) == 0;
        int64_t t0 = esp_timer_get_time();
        int n = wifi_scan_run(t, WIFI_MAX, t0, WIFI_SCAN_PASSES, false, passive, &ign);
        uint32_t ms = (uint32_t)((esp_timer_get_time() - t0) / 1000);
        if (n < 0) {
            errors++;
            continue;
        }
        int n5 = 0;
        for (int i = 0; i < n; i++) {
            n5 += t[i].channel > 14;
        }
        ESP_LOGI(TAG, "F8 scan %d/%d%s : %d réseaux (2,4 GHz %d, 5 GHz %d), ignorés %u, %" PRIu32 " ms",
                 k, CONFIG_APP_F8_SCAN_COUNT, passive ? " (passe passive)" : "", n, n - n5, n5, ign, ms);
        if (k == 1) {
            print_obs_table(t, n);
        }
        if (n > max_n) {
            max_n = n;
        }
        if (!passive && ms > max_ms) {
            max_ms = ms;
        }
        if (k % 10 == 0) {
            diag_print_mem("scan Wi-Fi");
        }
        vTaskDelay(pdMS_TO_TICKS(1000));
    }
    size_t min_end = heap_caps_get_minimum_free_size(MALLOC_CAP_INTERNAL);
    ESP_LOGI(TAG, "F8-T4 terminé : %d scans, %d erreur(s), max %d réseaux, scan actif le plus long %" PRIu32
                  " ms, minimum RAM interne %u -> %u o (%d o)",
             CONFIG_APP_F8_SCAN_COUNT, errors, max_n, max_ms, (unsigned)min_start, (unsigned)min_end,
             (int)min_end - (int)min_start);
    diag_print_stack("wifi_loop", NULL);
    free(t);
    vTaskDelete(NULL);
}
#endif

#if CONFIG_APP_F7_GPS_LOOP
// F7-T2/T3/T4 : lectures en boucle, PPP actif ; la supervision (F4) tourne en parallèle dans main.
static void gps_loop_task(void *arg)
{
    (void)arg;
    uint32_t reads = 0, fixes = 0, timeouts = 0, ip_lost = 0;
    int64_t next_report = esp_timer_get_time() + 60 * 1000000LL;
    for (;;) {
        gps_position_t p;
        int64_t t0 = esp_timer_get_time();
        esp_err_t err = gps_read(&p, GPS_WAIT_S);
        uint32_t ms = (uint32_t)((esp_timer_get_time() - t0) / 1000);
        reads++;
        if (err == ESP_OK) {
            fixes++;
        } else {
            timeouts++;
            if (ms > (GPS_WAIT_S + 2) * 1000U) {
                ESP_LOGE(TAG, "F7-T4 : gps_read a rendu la main en %" PRIu32 " ms (> %d s)", ms, GPS_WAIT_S + 2);
            }
        }
        if (!cellular_is_connected()) {
            ip_lost++;
        }
        if (esp_timer_get_time() >= next_report) {
            ESP_LOGI(TAG, "F7 boucle : %" PRIu32 " lectures, %" PRIu32 " fix, %" PRIu32 " sans fix, "
                          "IP absente %" PRIu32 " fois, dernière lecture %" PRIu32 " ms",
                     reads, fixes, timeouts, ip_lost, ms);
            diag_print_stack("gps_loop", NULL);
            next_report += 60 * 1000000LL;
        }
        vTaskDelay(pdMS_TO_TICKS(1000));
    }
}
#endif

#if CONFIG_APP_GNSS_PROBE
// F7 étape 2 : relever les vraies réponses du modem avant d'écrire gps_parse().
static void gnss_probe_cmd(const char *cmd, uint32_t timeout_ms)
{
    char r[CELLULAR_AT_BUF_LEN];
    esp_err_t err = cellular_at(cmd, r, sizeof r, timeout_ms);
    ESP_LOGI(TAG, "sonde GNSS %-15s -> %-16s \"%s\"", cmd, esp_err_to_name(err), r);
}

static void gnss_probe(void)
{
    ESP_LOGW(TAG, "sonde GNSS : réponses brutes à copier pour F7");
    gnss_probe_cmd("ATI", 1000);                    // modèle et révision du firmware du modem
    gnss_probe_cmd("AT+CGMR", 1000);
    gnss_probe_cmd("AT+CGNSSPWR?", 1000);           // série A76xx
    gnss_probe_cmd("AT+CGNSSPWR=1", 3000);
    vTaskDelay(pdMS_TO_TICKS(5000));
    gnss_probe_cmd("AT+CGNSSPWR?", 1000);
    gnss_probe_cmd("AT+CGPS?", 1000);               // série SIM7600 (pour comparaison)
    for (int i = 0; i < 6; i++) {
        gnss_probe_cmd("AT+CGNSSINFO", 2000);
        gnss_probe_cmd("AT+CGPSINFO", 2000);
        vTaskDelay(pdMS_TO_TICKS(5000));
    }
    ESP_LOGW(TAG, "sonde GNSS terminée");
}
#endif

#if CONFIG_APP_F5_AT_STRESS
// F5-T1 : chaque réponse doit correspondre à sa commande ; F5-T3 : pendant une récupération,
// cellular_at() doit rendre ESP_ERR_INVALID_STATE immédiatement.
typedef struct {
    const char *cmd;
    const char *prefix;
} at_stress_t;

static void at_stress_task(void *arg)
{
    const at_stress_t *t = arg;
    char resp[CELLULAR_AT_BUF_LEN];
    uint32_t ok = 0, mismatch = 0, timeout = 0, invalid = 0, fail = 0, inv_max_ms = 0;
    int64_t end = esp_timer_get_time() + (int64_t)CONFIG_APP_F5_AT_STRESS_S * 1000000;
    int64_t next_report = esp_timer_get_time() + 30 * 1000000LL;

    while (esp_timer_get_time() < end) {
        int64_t t0 = esp_timer_get_time();
        esp_err_t err = cellular_at(t->cmd, resp, sizeof resp, 1000);
        uint32_t ms = (uint32_t)((esp_timer_get_time() - t0) / 1000);
        if (err == ESP_OK) {
            if (strstr(resp, t->prefix) != NULL) {
                ok++;
            } else {
                mismatch++;
                ESP_LOGE(TAG, "F5-T1 %s : réponse croisée \"%s\"", t->cmd, resp);
            }
        } else if (err == ESP_ERR_TIMEOUT) {
            timeout++;
        } else if (err == ESP_ERR_INVALID_STATE) {
            invalid++;
            if (ms > inv_max_ms) {
                inv_max_ms = ms;
            }
        } else {
            fail++;
        }
        if (esp_timer_get_time() >= next_report) {
            ESP_LOGI(TAG, "F5-T1 %-9s ok %" PRIu32 ", croisées %" PRIu32 ", délai %" PRIu32 ", ERROR %" PRIu32
                          ", récupération %" PRIu32 " (max %" PRIu32 " ms), IP %s",
                     t->cmd, ok, mismatch, timeout, fail, invalid, inv_max_ms, cellular_is_connected() ? "oui" : "non");
            next_report += 30 * 1000000LL;
        }
        vTaskDelay(pdMS_TO_TICKS(20));
    }
    ESP_LOGI(TAG, "F5-T1 %s terminé : ok %" PRIu32 ", croisées %" PRIu32 " -> %s",
             t->cmd, ok, mismatch, (mismatch == 0 && ok > 0) ? "OK" : "ÉCHEC");
    diag_print_stack(t->cmd, NULL);
    vTaskDelete(NULL);
}

// F5-T2 : une commande longue avec un délai court expire ; on mesure quand le canal redevient utilisable.
static void at_stress_f5t2(void)
{
    char resp[CELLULAR_AT_BUF_LEN];
    esp_err_t err = cellular_at("AT+COPS=?", resp, sizeof resp, 1000);
    ESP_LOGI(TAG, "F5-T2 AT+COPS=? (1 s) -> %s", esp_err_to_name(err));
    int64_t t0 = esp_timer_get_time();
    for (int i = 0; i < 180; i++) {
        err = cellular_at("AT+CSQ", resp, sizeof resp, 1000);
        if (err == ESP_OK && strstr(resp, "+CSQ:") != NULL) {
            ESP_LOGI(TAG, "F5-T2 : AT+CSQ de nouveau OK après %lld ms (\"%s\")",
                     (long long)((esp_timer_get_time() - t0) / 1000), resp);
            return;
        }
        vTaskDelay(pdMS_TO_TICKS(1000));
    }
    ESP_LOGE(TAG, "F5-T2 : canal AT toujours inutilisable après 3 min");
}

static void at_stress_start(void)
{
    static at_stress_t a = {"AT+CSQ", "+CSQ:"};       // non const : passé en void * (-Wcast-qual)
    static at_stress_t b = {"AT+CEREG?", "+CEREG:"};
    ESP_LOGW(TAG, "test F5-T1 : 2 tâches AT pendant %d s", CONFIG_APP_F5_AT_STRESS_S);
    xTaskCreate(at_stress_task, "at_csq", 3072, &a, 2, NULL);
    xTaskCreate(at_stress_task, "at_cereg", 3072, &b, 2, NULL);
}
#endif

#if CONFIG_APP_F1_RESET_TEST
// F1-T2 : POWERON -> esp_restart() (reset SW) -> abort() (reset PANIC) -> démarrage normal.
static void f1_reset_test(void)
{
    esp_reset_reason_t r = esp_reset_reason();
    if (r == ESP_RST_POWERON) {
        ESP_LOGW(TAG, "test F1-T2 : esp_restart() dans 3 s");
        vTaskDelay(pdMS_TO_TICKS(3000));
        esp_restart();
    } else if (r == ESP_RST_SW) {
        ESP_LOGW(TAG, "test F1-T2 : abort() dans 3 s");
        vTaskDelay(pdMS_TO_TICKS(3000));
        abort();
    }
    ESP_LOGI(TAG, "test F1-T2 terminé");
}
#endif

// F13 : entier JSON exact (60.5, -1, "60" refusés). Champ absent : valeur courante conservée.
static bool json_u32(const cJSON *req, const char *name, uint32_t *out)
{
    const cJSON *v = cJSON_GetObjectItemCaseSensitive(req, name);
    if (v == NULL) {
        return true;
    }
    if (!cJSON_IsNumber(v) || v->valuedouble < 0 || v->valuedouble > (double)UINT32_MAX ||
        v->valuedouble != (double)(uint32_t)v->valuedouble) {
        return false;
    }
    *out = (uint32_t)v->valuedouble;
    return true;
}

// Champ booléen strict, absent = valeur courante conservée.
static bool json_bool(const cJSON *req, const char *name, bool *out)
{
    const cJSON *v = cJSON_GetObjectItemCaseSensitive(req, name);
    if (v == NULL) {
        return true;
    }
    if (!cJSON_IsBool(v)) {
        return false;
    }
    *out = cJSON_IsTrue(v);
    return true;
}

// F13 : commandes reçues par MQTT. Tourne dans la tâche MQTT : actions instantanées seulement.
static esp_err_t on_command(const char *cmd, const cJSON *req, cJSON *rep)
{
    if (strcmp(cmd, "scan") == 0) {
        session_request_now();
        return ESP_OK;
    }
    if (strcmp(cmd, "interval") == 0) {
        const cJSON *s = cJSON_GetObjectItemCaseSensitive(req, "s");
        // Entier exact seulement : 60.5, -1, "60" refusés (F13-T2).
        if (!cJSON_IsNumber(s) || s->valuedouble < 0 || s->valuedouble > 3600 ||
            s->valuedouble != (double)(uint32_t)s->valuedouble) {
            return ESP_ERR_INVALID_ARG;
        }
        esp_err_t err = session_set_interval((uint32_t)s->valuedouble);
        if (err != ESP_OK) {
            return err;
        }
        cJSON_AddNumberToObject(rep, "s", session_get_interval());
        return ESP_OK;
    }
    if (strcmp(cmd, "config") == 0) {
        // Réglages de session (F13) : champs absents inchangés, tout ou rien.
        session_cfg_t c;
        uint32_t v;
        session_get_config(&c);
        if (!json_u32(req, "interval", &c.interval_s)) {
            return ESP_ERR_INVALID_ARG;
        }
        if (json_u32(req, "wifi_passes", &v)) {
            if (v > UINT8_MAX) {
                return ESP_ERR_INVALID_ARG;
            }
            c.wifi_passes = (uint8_t)v;
        } else {
            return ESP_ERR_INVALID_ARG;
        }
        if (json_u32(req, "ble_ms", &v)) {
            if (v > UINT16_MAX) {
                return ESP_ERR_INVALID_ARG;
            }
            c.ble_ms = (uint16_t)v;
        } else {
            return ESP_ERR_INVALID_ARG;
        }
        if (!json_bool(req, "passive_only", &c.passive_only)) {
            return ESP_ERR_INVALID_ARG;
        }
        esp_err_t err = session_set_config(&c);
        if (err != ESP_OK) {
            return err;
        }
        session_get_config(&c);                             // valeurs retenues
        cJSON_AddNumberToObject(rep, "interval", c.interval_s);
        cJSON_AddNumberToObject(rep, "wifi_passes", c.wifi_passes);
        cJSON_AddNumberToObject(rep, "ble_ms", c.ble_ms);
        cJSON_AddBoolToObject(rep, "passive_only", c.passive_only);
        return ESP_OK;
    }
    if (strcmp(cmd, "status") == 0) {
        app_status_json(rep);
        return ESP_OK;
    }
    if (strcmp(cmd, "ota") == 0) {
        // Mise à jour OTA : l'URL est vérifiée (https, hôte autorisé) et une tâche dédiée, en RAM
        // interne, fait le téléchargement. Ici, rien de long : cloud_task a sa pile en PSRAM.
        const cJSON *url = cJSON_GetObjectItemCaseSensitive(req, "url");
        if (!cJSON_IsString(url) || url->valuestring == NULL) {
            return ESP_ERR_INVALID_ARG;
        }
        esp_err_t e = ota_request(url->valuestring);
        if (e == ESP_OK) {
            cJSON_AddStringToObject(rep, "state", "pending");
        }
        return e;
    }
    // F15 : travaux radio (l'arbitre les sérialise et rend la radio au scan).
    if (strcmp(cmd, "deauth") == 0) {
        const cJSON *bssid = cJSON_GetObjectItemCaseSensitive(req, "bssid");
        const cJSON *ch = cJSON_GetObjectItemCaseSensitive(req, "ch");
        const cJSON *d = cJSON_GetObjectItemCaseSensitive(req, "dur");
        if (!cJSON_IsString(bssid) || bssid->valuestring == NULL) {
            return ESP_ERR_INVALID_ARG;
        }
        const cJSON *sta = cJSON_GetObjectItemCaseSensitive(req, "sta");
        const char *client = (cJSON_IsString(sta) && sta->valuestring != NULL) ? sta->valuestring : NULL;
        uint32_t channel = (cJSON_IsNumber(ch) && ch->valuedouble > 0) ? (uint32_t)ch->valuedouble : 0;
        uint32_t dur = (cJSON_IsNumber(d) && d->valuedouble > 0) ? (uint32_t)d->valuedouble : 0;
        esp_err_t e = job_submit_deauth(bssid->valuestring, client, channel, dur);
        if (e == ESP_OK) {
            cJSON_AddStringToObject(rep, "state", "pending");
        }
        return e;
    }
    if (strcmp(cmd, "pmkid") == 0) {
        const cJSON *bssid = cJSON_GetObjectItemCaseSensitive(req, "bssid");
        const cJSON *ssid = cJSON_GetObjectItemCaseSensitive(req, "ssid");
        const cJSON *ch = cJSON_GetObjectItemCaseSensitive(req, "ch");
        const cJSON *d = cJSON_GetObjectItemCaseSensitive(req, "dur");
        if (!cJSON_IsString(bssid) || bssid->valuestring == NULL ||
            !cJSON_IsString(ssid) || ssid->valuestring == NULL) {
            return ESP_ERR_INVALID_ARG;
        }
        uint32_t channel = (cJSON_IsNumber(ch) && ch->valuedouble > 0) ? (uint32_t)ch->valuedouble : 0;
        uint32_t timeout_s = (cJSON_IsNumber(d) && d->valuedouble > 0) ? (uint32_t)d->valuedouble : 0;
        esp_err_t e = job_submit_pmkid(bssid->valuestring, ssid->valuestring, channel, timeout_s);
        if (e == ESP_OK) {
            cJSON_AddStringToObject(rep, "state", "pending");
        }
        return e;
    }
    if (strcmp(cmd, "handshake") == 0) {
        const cJSON *bssid = cJSON_GetObjectItemCaseSensitive(req, "bssid");
        const cJSON *ssid = cJSON_GetObjectItemCaseSensitive(req, "ssid");
        const cJSON *ch = cJSON_GetObjectItemCaseSensitive(req, "ch");
        const cJSON *d = cJSON_GetObjectItemCaseSensitive(req, "dur");
        if (!cJSON_IsString(bssid) || bssid->valuestring == NULL ||
            !cJSON_IsString(ssid) || ssid->valuestring == NULL) {
            return ESP_ERR_INVALID_ARG;
        }
        uint32_t channel = (cJSON_IsNumber(ch) && ch->valuedouble > 0) ? (uint32_t)ch->valuedouble : 0;
        uint32_t timeout_s = (cJSON_IsNumber(d) && d->valuedouble > 0) ? (uint32_t)d->valuedouble : 0;
        esp_err_t e = job_submit_handshake(bssid->valuestring, ssid->valuestring, channel, timeout_s);
        if (e == ESP_OK) {
            cJSON_AddStringToObject(rep, "state", "pending");
        }
        return e;
    }
    if (strcmp(cmd, "wps") == 0) {
        // F15 : détection passive des paramètres WPS du canal ciblé (aucune émission).
        const cJSON *bssid = cJSON_GetObjectItemCaseSensitive(req, "bssid");
        const cJSON *ch = cJSON_GetObjectItemCaseSensitive(req, "ch");
        const cJSON *d = cJSON_GetObjectItemCaseSensitive(req, "dur");
        if (!cJSON_IsString(bssid) || bssid->valuestring == NULL) {
            return ESP_ERR_INVALID_ARG;
        }
        uint32_t channel = (cJSON_IsNumber(ch) && ch->valuedouble > 0) ? (uint32_t)ch->valuedouble : 0;
        uint32_t dur_s = (cJSON_IsNumber(d) && d->valuedouble > 0) ? (uint32_t)d->valuedouble : 0;
        esp_err_t e = job_submit_wps(bssid->valuestring, channel, dur_s);
        if (e == ESP_OK) {
            cJSON_AddStringToObject(rep, "state", "pending");
        }
        return e;
    }
    if (strcmp(cmd, "evil") == 0) {
        const cJSON *ssid = cJSON_GetObjectItemCaseSensitive(req, "ssid");
        const cJSON *d = cJSON_GetObjectItemCaseSensitive(req, "dur");
        uint32_t dur = (cJSON_IsNumber(d) && d->valuedouble > 0) ? (uint32_t)d->valuedouble : 0;
        if (!cJSON_IsString(ssid) || ssid->valuestring == NULL) {
            return ESP_ERR_INVALID_ARG;
        }
        esp_err_t e = job_submit_evil(ssid->valuestring, dur);
        if (e == ESP_OK) {
            cJSON_AddStringToObject(rep, "state", "pending");
        }
        return e;
    }
    if (strcmp(cmd, "pause") == 0) {
        esp_err_t e = job_submit_pause();
        if (e == ESP_OK) {
            cJSON_AddStringToObject(rep, "state", "pending");
        }
        return e;
    }
    if (strcmp(cmd, "resume") == 0) {
        radio_stop_current();
        return ESP_OK;
    }
    if (strcmp(cmd, "sta") == 0) {
        const cJSON *ssid = cJSON_GetObjectItemCaseSensitive(req, "ssid");
        const cJSON *pass = cJSON_GetObjectItemCaseSensitive(req, "pass");
        if (!cJSON_IsString(ssid) || ssid->valuestring == NULL) {
            return ESP_ERR_INVALID_ARG;
        }
        const char *p = (cJSON_IsString(pass) && pass->valuestring != NULL) ? pass->valuestring : NULL;
        esp_err_t e = job_submit_sta(ssid->valuestring, p, 0);
        if (e == ESP_OK) {
            cJSON_AddStringToObject(rep, "state", "pending");
        }
        return e;
    }
    if (strcmp(cmd, "lan") == 0) {
        // F15 : connexion STA puis inventaire du LAN autorisé (résumé JSON seulement).
        const cJSON *ssid = cJSON_GetObjectItemCaseSensitive(req, "ssid");
        const cJSON *pass = cJSON_GetObjectItemCaseSensitive(req, "pass");
        const cJSON *d = cJSON_GetObjectItemCaseSensitive(req, "dur");
        if (!cJSON_IsString(ssid) || ssid->valuestring == NULL) {
            return ESP_ERR_INVALID_ARG;
        }
        const char *p = (cJSON_IsString(pass) && pass->valuestring != NULL) ? pass->valuestring : NULL;
        uint32_t dur = (cJSON_IsNumber(d) && d->valuedouble > 0) ? (uint32_t)d->valuedouble : 0;
        esp_err_t e = job_submit_lan(ssid->valuestring, p, dur);
        if (e == ESP_OK) {
            cJSON_AddStringToObject(rep, "state", "pending");
        }
        return e;
    }
    return ESP_ERR_NOT_FOUND;
}

void app_main(void)
{
    setenv("TZ", "UTC0", 1);                        // F6-04 : tout en UTC (gmtime/localtime identiques)
    tzset();
    diag_log_capture_start();                       // F1-05, avant tout autre log applicatif
    diag_init();                                    // F2-05 : allocations échouées journalisées
    nvs_init();
    g_boot_count = diag_boot_count_increment();
    diag_print_boot_info(g_boot_count);
    apply_debug_tags();

#if CONFIG_APP_SELFTEST
    selftest_f1();
    selftest_f2_alloc_fail();
    selftest_f5();
    selftest_f6();
    selftest_f7();
    selftest_f8();
    selftest_f9();
    selftest_f12();
    selftest_f15();
#if CONFIG_HEAP_TRACING_STANDALONE
    selftest_f2_leak();
#endif
#endif
#if CONFIG_APP_F1_RESET_TEST
    f1_reset_test();
#endif

    // F3 : liaison 4G. Un échec est journalisé par cellular_start() et ne bloque pas le reste.
    ESP_ERROR_CHECK(esp_netif_init());
    ESP_ERROR_CHECK(esp_event_loop_create_default());
    diag_print_mem("avant modem");                  // F3-T5
    uint32_t t0 = esp_log_timestamp();
    esp_err_t err = cellular_start();
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "liaison 4G indisponible (%s)", esp_err_to_name(err));
    } else if (cellular_wait_ip(MODEM_IP_TIMEOUT_MS)) {
        ESP_LOGI(TAG, "IP obtenue en %" PRIu32 " ms après le début de cellular_start()", esp_log_timestamp() - t0);
        diag_print_mem("après IP");                 // F3-T5
        // F6 : heure UTC par SNTP, repli sur l'horloge du modem.
        time_start();
        if (time_sync_wait(TIME_SYNC_WAIT_MS) != ESP_OK) {
            ESP_LOGW(TAG, "pas de synchronisation SNTP en %d s", TIME_SYNC_WAIT_MS / 1000);
            if (time_from_modem() != ESP_OK) {
                ESP_LOGW(TAG, "heure toujours invalide : les sessions porteront t = 0");
            }
        }
        int dbm = 0;
        if (cellular_get_signal_dbm(&dbm) == ESP_OK) {
            ESP_LOGI(TAG, "signal %d dBm (cellular_get_signal_dbm, F5-04)", dbm);
        }
#if CONFIG_APP_F5_AT_STRESS
        at_stress_start();
#endif
#if CONFIG_APP_GNSS_PROBE
        gnss_probe();
#endif
    } else {
        ESP_LOGE(TAG, "pas d'IP en %d s (APN, couverture ?)", MODEM_IP_TIMEOUT_MS / 1000);
    }

    // F11 : client MQTT. Démarré même sans IP : il échoue puis réessaie seul toutes les 10 s.
    cloud_set_command_handler(on_command);          // F13 : avant la première connexion
    if (cloud_start() != ESP_OK) {
        ESP_LOGE(TAG, "client MQTT non démarré");
    }

    if (gps_init() != ESP_OK) {                     // F7-01 : GNSS allumé une fois, au démarrage
        ESP_LOGW(TAG, "GNSS non allumé : nouvel essai à la première lecture");
    }
#if CONFIG_APP_F7_GPS_LOOP
    xTaskCreate(gps_loop_task, "gps_loop", 4096, NULL, 2, NULL);
#endif

    diag_print_mem("avant Wi-Fi");                  // F8 étape 1 : coût du pilote Wi-Fi
    bool wifi_ok = wifi_scan_init() == ESP_OK;
    if (wifi_ok) {
        diag_print_mem("après Wi-Fi");
#if CONFIG_APP_F8_SCAN_LOOP
        xTaskCreate(wifi_loop_task, "wifi_loop", 4096, NULL, 2, NULL);
#endif
    } else {
        ESP_LOGE(TAG, "Wi-Fi indisponible : pas de scan");
    }

    if (ble_scan_init() == ESP_OK) {                // F9 étape 1 : coût de NimBLE
        diag_print_mem("après BLE");
#if CONFIG_APP_F9_SCAN_LOOP
        xTaskCreate(radio_loop_task, "radio_loop", 4096, NULL, 2, NULL);
#endif
    } else {
        ESP_LOGE(TAG, "BLE indisponible : pas de scan");
    }

    if (wifi_ok && radio_start() != ESP_OK) {       // F15 : arbitre prêt avant la première session
        ESP_LOGE(TAG, "arbitre radio non démarré");
    }

#if !CONFIG_APP_F8_SCAN_LOOP && !CONFIG_APP_F9_SCAN_LOOP    // les tests F8/F9 occupent déjà la radio
    if (session_start() != ESP_OK) {                // F10 ; relit l'intervalle sauvegardé (F13-03)
        ESP_LOGE(TAG, "scan_task non créée");
    }
#if CONFIG_APP_SESSION_INTERVAL_S >= 0
    // Après session_start() : sinon l'intervalle sauvegardé l'écraserait. Sauvegardé comme une commande.
    session_set_interval(CONFIG_APP_SESSION_INTERVAL_S);
#endif
#endif

    diag_print_mem("boot");                         // F2-01
    diag_print_stack("main", NULL);                 // F2-02 (scan_task / cloud_task à partir de F10 / F11)
    diag_print_tasks();                             // F2-04 (debug)
    ESP_LOGI(TAG, "démarrage terminé");

    // Supervision de la liaison chaque seconde (F4). Reste ici (main n'est pas surveillée par le watchdog) :
    // une récupération du modem peut bloquer ~45 s, plus que le TWDT de cloud_task (30 s). Voir F14.
    uint32_t last_reconnects = 0, last_hw_resets = 0;
#if CONFIG_APP_F5_AT_STRESS
    int64_t f5t2_at = esp_timer_get_time() + ((int64_t)CONFIG_APP_F5_AT_STRESS_S + 10) * 1000000;
#endif
#if CONFIG_APP_F10_API_TEST
    int64_t f10_t0 = esp_timer_get_time();
    int f10_step = 0;
#endif
    for (;;) {
#if CONFIG_APP_F10_API_TEST
        int64_t f10_s = (esp_timer_get_time() - f10_t0) / 1000000;
        if (f10_step == 0 && f10_s >= 10) {
            ESP_LOGW(TAG, "F10-T4 (2) : demande pendant une session -> une seule session juste après");
            session_request_now();
            session_request_now();                  // deux demandes : toujours une seule session
            f10_step++;
        } else if (f10_step == 1 && f10_s >= 150) {
            ESP_LOGW(TAG, "F10-T4 (1) : demande pendant l'attente -> session en moins de 1 s");
            session_request_now();
            f10_step++;
        } else if (f10_step == 2 && f10_s >= 200) {
            ESP_LOGW(TAG, "F10-T5 : 59 et 3601 refusés, puis 60");
            session_set_interval(59);
            session_set_interval(3601);
            session_set_interval(60);
            f10_step++;
        }
#endif
#if CONFIG_APP_F5_AT_STRESS
        if (f5t2_at != 0 && esp_timer_get_time() >= f5t2_at) {
            f5t2_at = 0;
            at_stress_f5t2();                       // après la fin des deux tâches de F5-T1
        }
#endif
        cellular_supervise();
        supervision_tick();                         // F14 : santé, signal, RAM, relance MQTT
        ota_confirm_tick();                         // OTA : image confirmée après boot sain + MQTT
        uint32_t rc, hw;
        cellular_get_stats(&rc, &hw);
        if (rc != last_reconnects || hw != last_hw_resets) {
            ESP_LOGI(TAG, "liaison : %" PRIu32 " relance(s) PPP, %" PRIu32 " redémarrage(s) du modem", rc, hw);
            diag_print_mem("après récupération");   // F4-T4 : le minimum doit rester stable
            last_reconnects = rc;
            last_hw_resets = hw;
        }
        vTaskDelay(pdMS_TO_TICKS(1000));
    }
}
