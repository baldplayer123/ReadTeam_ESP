#include <string.h>
#include "esp_log.h"
#include "scanners.h"

// F9-11 : classification passive des annonces BLE déjà captées (ble_adv_parse) — skimmers et
// trackers connus. Aucune émission radio : on ne lit que ce que l'appareil annonce lui-même
// (UUID16 de service, Company ID, apparence, nom) et jamais le RSSI comme preuve. Un skimmer
// n'est qu'un suspect : un nom de module d'usine et un profil d'annonce ne prouvent rien.
// Modes (app_config.h) : BLE_ALERT_STRICT=1 ne garde que les signatures fortes ; 0 ajoute des
// signatures faibles, plus bavardes mais sujettes aux faux positifs.

#if CONFIG_APP_SELFTEST
// Le classifieur est appelé depuis le callback NimBLE (tâche hôte) : aucun log hors du selftest.
static const char *TAG = "ble_match";
#endif

static const char *const s_skimmer_names[] = {BLE_ALERT_NAMES_SKIMMER};
#define N_SKIMMER_NAMES ((int)(sizeof s_skimmer_names / sizeof s_skimmer_names[0]))
#if !BLE_ALERT_STRICT
static const char *const s_tracker_names[] = {BLE_ALERT_NAMES_TRACKER};
#define N_TRACKER_NAMES ((int)(sizeof s_tracker_names / sizeof s_tracker_names[0]))
#endif

// Résumé de session et adresses déjà comptées. Écrits par le callback NimBLE (tâche hôte), lus par
// scan_task après la fin du scan (s_done) : jamais en même temps, aucun verrou nécessaire.
static ble_alerts_t s_alerts;
static uint8_t s_seen[BLE_ALERT_SEEN][6];
static uint8_t s_seen_n;

static char fold(char c)
{
    return (c >= 'A' && c <= 'Z') ? (char)(c - 'A' + 'a') : c;
}

// Fragment présent dans le nom annoncé, insensible à la casse (octets quelconques : on ne compare
// que de l'ASCII). Un fragment vide ne correspond à rien.
static bool name_contains(const char *name, const char *frag)
{
    size_t n = strlen(frag);
    if (n == 0) {
        return false;
    }
    for (const char *p = name; *p != '\0'; p++) {
        size_t k = 0;
        while (k < n && p[k] != '\0' && fold(p[k]) == fold(frag[k])) {
            k++;
        }
        if (k == n) {
            return true;
        }
    }
    return false;
}

static bool has_uuid16(const ble_obs_t *o, uint16_t u)
{
    for (int i = 0; i < o->n_uuid16; i++) {
        if (o->uuid16[i] == u) {
            return true;
        }
    }
    return false;
}

static bool is_hid_appearance(uint16_t a)
{
    return a >= BLE_ALERT_APP_HID_MIN && a <= BLE_ALERT_APP_HID_MAX;
}

static bool has_listed_skimmer_name(const ble_obs_t *o)
{
    for (int i = 0; i < N_SKIMMER_NAMES; i++) {
        if (name_contains(o->name, s_skimmer_names[i])) {
            return true;
        }
    }
    return false;
}

uint8_t ble_match_scan(const ble_obs_t *o)
{
    if (o == NULL) {
        return BLE_MATCH_NONE;
    }
    // Find My : Company ID Apple et service 0xFD6F, le couple qu'annoncent AirTag et accessoires.
    if (o->mfgr_id == BLE_ALERT_CID_APPLE && has_uuid16(o, BLE_ALERT_UUID_FINDMY)) {
        return BLE_MATCH_AIR_TAG;
    }
    // Trackers connus : UUID16 de service propriétaire (Tile, SmartTag, TrackR).
    if (has_uuid16(o, BLE_ALERT_UUID_TILE) || has_uuid16(o, BLE_ALERT_UUID_TILE_V1) ||
        has_uuid16(o, BLE_ALERT_UUID_SMARTTAG) || has_uuid16(o, BLE_ALERT_UUID_TRACKR)) {
        return BLE_MATCH_SMART_TAG;
    }
    // HID : apparence de clavier, souris, manette (AD 0x19).
    if (is_hid_appearance(o->appearance)) {
        return BLE_MATCH_HID;
    }
    // Skimmer : un module série-BLE générique qui s'annonce sous son nom d'usine (HC-05, HMSoft…).
    if (has_listed_skimmer_name(o)) {
        return BLE_MATCH_SKIMMER;
    }
#if !BLE_ALERT_STRICT
    // --- mode large : signatures faibles, publiées elles aussi comme des suspects ---
    // Nom de tracker connu sans UUID propriétaire (modèle ancien, application qui renomme).
    for (int i = 0; i < N_TRACKER_NAMES; i++) {
        if (name_contains(o->name, s_tracker_names[i])) {
            return name_contains(o->name, "AirTag") ? BLE_MATCH_AIR_TAG : BLE_MATCH_SMART_TAG;
        }
    }
    // Service HID annoncé sans apparence.
    if (has_uuid16(o, BLE_ALERT_UUID_HID)) {
        return BLE_MATCH_HID;
    }
    // Profil de skimmer : module générique connectable, sans nom, adresse statique, à portée.
    // Le RSSI ne fait qu'écarter le lointain ; les autres conditions portent la décision.
    if (o->name[0] == '\0' && (o->flags & BOBS_CONN) != 0 && o->addr_kind == BADDR_STATIC &&
        o->mfgr_id == BLE_ALERT_CID_GENERIC && o->rssi >= BLE_ALERT_NEAR_DBM) {
        return BLE_MATCH_SKIMMER;
    }
#endif
    return BLE_MATCH_NONE;
}

const char *ble_match_str(uint8_t kind)
{
    switch (kind) {
    case BLE_MATCH_SKIMMER:   return "skimmer";   // suspect, jamais certain
    case BLE_MATCH_AIR_TAG:   return "airtag";
    case BLE_MATCH_SMART_TAG: return "tag";
    case BLE_MATCH_HID:       return "hid";
    default:                  return "";
    }
}

void ble_match_reset(void)
{
    memset(&s_alerts, 0, sizeof s_alerts);
    memset(s_seen, 0, sizeof s_seen);
    s_seen_n = 0;
}

// Nom rendu imprimable et tronqué : les octets de nom sont quelconques, un cJSON les échappe mais
// le journal et le serveur restent lisibles.
static void copy_name(char *dst, const char *src)
{
    size_t n = 0;
    for (; src[n] != '\0' && n < BLE_ALERT_NAME_MAX; n++) {
        unsigned char c = (unsigned char)src[n];
        dst[n] = (c >= 0x20 && c < 0x7F) ? (char)c : '?';
    }
    dst[n] = '\0';
}

bool ble_match_observe(const ble_obs_t *o)
{
    if (o == NULL) {
        return false;
    }
    uint8_t kind = ble_match_scan(o);
    if (kind == BLE_MATCH_NONE || kind >= BLE_MATCH_KINDS) {
        return false;
    }
    for (int i = 0; i < s_seen_n; i++) {
        if (memcmp(s_seen[i], o->addr, 6) == 0) {
            return true;                        // déjà compté dans cette session
        }
    }
    if (s_seen_n < BLE_ALERT_SEEN) {
        memcpy(s_seen[s_seen_n], o->addr, 6);
        s_seen_n++;
    }
    s_alerts.count[kind]++;
    s_alerts.suspects++;
    if (s_alerts.n_examples < BLE_ALERT_EXAMPLES) {
        uint8_t k = s_alerts.n_examples;
        s_alerts.ex[k].kind = kind;
        memcpy(s_alerts.ex[k].addr, o->addr, 6);
        s_alerts.ex[k].rssi = o->rssi;
        copy_name(s_alerts.ex[k].name, o->name);
        s_alerts.n_examples++;
    }
    return true;
}

void ble_match_alerts(ble_alerts_t *out)
{
    if (out != NULL) {
        *out = s_alerts;
    }
}

#if CONFIG_APP_SELFTEST
// F9-11 : annonce Find My, Tile, HID, module générique, annonce neutre, données tronquées.
void ble_match_selftest(void)
{
    ble_obs_t findmy = {.addr = {0xA1, 0, 0, 0, 0, 1}, .addr_kind = BADDR_RPA, .rssi = -70,
                        .mfgr_id = BLE_ALERT_CID_APPLE, .n_uuid16 = 1,
                        .uuid16 = {BLE_ALERT_UUID_FINDMY}};
    ble_obs_t tile = {.addr = {0x41, 0, 0, 0, 0, 2}, .addr_kind = BADDR_RPA, .rssi = -62,
                      .mfgr_id = 0xFFFF, .n_uuid16 = 1, .uuid16 = {BLE_ALERT_UUID_TILE}};
    ble_obs_t hid = {.addr = {0x11, 0, 0, 0, 0, 3}, .addr_kind = BADDR_STATIC, .rssi = -55,
                     .flags = BOBS_CONN, .mfgr_id = 0xFFFF, .appearance = 0x03C1, .name = "Clavier"};
    ble_obs_t mod = {.addr = {0x05, 0, 0, 0, 0, 4}, .addr_kind = BADDR_STATIC, .rssi = -48,
                     .flags = BOBS_CONN, .mfgr_id = 0xFFFF, .name = "HC-05"};
    // Neutre : très proche (RSSI -40) et pourtant rien de remarquable — le RSSI n'est pas un critère.
    ble_obs_t neutre = {.addr = {0xC1, 0, 0, 0, 0, 5}, .addr_kind = BADDR_STATIC, .rssi = -40,
                        .mfgr_id = 0xFFFF, .n_uuid16 = 1, .uuid16 = {0x180F}, .name = "Montre"};
    bool findmy_ok = ble_match_scan(&findmy) == BLE_MATCH_AIR_TAG;
    bool tile_ok = ble_match_scan(&tile) == BLE_MATCH_SMART_TAG;
    bool hid_ok = ble_match_scan(&hid) == BLE_MATCH_HID;
    bool mod_ok = ble_match_scan(&mod) == BLE_MATCH_SKIMMER;
    bool neutre_ok = ble_match_scan(&neutre) == BLE_MATCH_NONE;

    // Données tronquées : la première structure donne le Company ID Apple, la seconde est coupée.
    // Le service 0xFD6F manque : aucune alerte, et rien n'est lu au-delà de ce qui a été décodé.
    static const uint8_t trunc[] = {0x05, 0xFF, 0x4C, 0x00, 0x12, 0x19, 0x09, 0x09, 'A'};
    ble_obs_t tr = {.tx_power = 127, .mfgr_id = 0xFFFF, .rssi = -60};
    bool tr_ok = !ble_adv_parse(&tr, trunc, sizeof trunc) && ble_match_scan(&tr) == BLE_MATCH_NONE;
    bool nil_ok = ble_match_scan(NULL) == BLE_MATCH_NONE;
#if !BLE_ALERT_STRICT
    // Mode large : nom de tracker sans UUID (seul le mode large le retient).
    ble_obs_t par_nom = {.addr = {0x61, 0, 0, 0, 0, 6}, .mfgr_id = 0xFFFF, .rssi = -66, .name = "Tile-4711"};
    bool large_ok = ble_match_scan(&par_nom) == BLE_MATCH_SMART_TAG;
#else
    bool large_ok = true;
#endif

    // Résumé de session : quatre alertes distinctes, la même adresse n'est comptée qu'une fois,
    // trois exemples au plus, aucun nom non imprimable.
    ble_match_reset();
    bool obs = ble_match_observe(&findmy) && ble_match_observe(&tile) && ble_match_observe(&hid) &&
               ble_match_observe(&mod) && !ble_match_observe(&neutre) && ble_match_observe(&tile);
    ble_alerts_t a;
    ble_match_alerts(&a);
    bool sum = obs && a.suspects == 4 && a.count[BLE_MATCH_SKIMMER] == 1 &&
               a.count[BLE_MATCH_AIR_TAG] == 1 && a.count[BLE_MATCH_SMART_TAG] == 1 &&
               a.count[BLE_MATCH_HID] == 1 && a.n_examples == BLE_ALERT_EXAMPLES &&
               a.ex[0].kind == BLE_MATCH_AIR_TAG && strcmp(a.ex[2].name, "Clavier") == 0;
    ble_match_reset();
    ble_match_alerts(&a);
    bool clr = a.suspects == 0 && a.n_examples == 0;

    if (findmy_ok && tile_ok && hid_ok && mod_ok && neutre_ok && tr_ok && nil_ok && large_ok && sum && clr) {
        ESP_LOGI(TAG, "selftest F9-11 OK : Find My, Tile, HID, module générique, neutre (RSSI seul), "
                      "tronquée, résumé de session (%s)", BLE_ALERT_STRICT ? "strict" : "large");
    } else {
        ESP_LOGE(TAG, "selftest F9-11 ÉCHEC (findmy %d, tile %d, hid %d, module %d, neutre %d, "
                      "tronquée %d, NULL %d, large %d, résumé %d, remise à zéro %d)", findmy_ok, tile_ok,
                 hid_ok, mod_ok, neutre_ok, tr_ok, nil_ok, large_ok, sum, clr);
    }
}
#endif
