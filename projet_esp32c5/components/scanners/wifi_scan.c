#include <stdio.h>
#include <string.h>
#include "esp_wifi.h"
#include "esp_netif.h"
#include "esp_timer.h"
#include "esp_check.h"
#include "esp_log.h"
#include "app_config.h"
#include "scanners.h"

// F8 : scan Wi-Fi. Le pilote garde les résultats dans sa liste interne ; on les lit un par un
// (esp_wifi_scan_get_ap_record), ce qui libère la liste au fur et à mesure : aucun tableau
// d'enregistrements du pilote sur la pile ni en statique.

static const char *TAG = "wifi_scan";

static bool s_ready;

// F15 : les netifs par défaut doivent exister AVANT esp_wifi_start(), sinon le netif STA rate
// WIFI_EVENT_STA_START et son client DHCP ne démarre jamais. Création unique : un second appel est
// refusé par esp_netif, l'existence est donc vérifiée par clé d'abord.
static esp_err_t wifi_netif_create_default(void)
{
    if (esp_netif_get_handle_from_ifkey("WIFI_STA_DEF") == NULL &&
        esp_netif_create_default_wifi_sta() == NULL) {
        ESP_LOGE(TAG, "netif STA non créé");
        return ESP_FAIL;                     // sans netif STA, ni scan ni travail sta possibles
    }
    if (esp_netif_get_handle_from_ifkey("WIFI_AP_DEF") == NULL &&
        esp_netif_create_default_wifi_ap() == NULL) {
        ESP_LOGW(TAG, "netif AP non créé : le travail evil sera indisponible");   // le scan reste utile
    }
    return ESP_OK;
}

esp_err_t wifi_scan_init(void)
{
    if (s_ready) {
        return ESP_OK;
    }
    wifi_init_config_t cfg = WIFI_INIT_CONFIG_DEFAULT();
    ESP_RETURN_ON_ERROR(esp_wifi_init(&cfg), TAG, "init");
    ESP_RETURN_ON_ERROR(esp_wifi_set_storage(WIFI_STORAGE_RAM), TAG, "stockage");     // F8-04
    ESP_RETURN_ON_ERROR(wifi_netif_create_default(), TAG, "netifs");
    ESP_RETURN_ON_ERROR(esp_wifi_set_mode(WIFI_MODE_STA), TAG, "mode");
    ESP_RETURN_ON_ERROR(esp_wifi_set_country_code(WIFI_COUNTRY, true), TAG, "pays");
    ESP_RETURN_ON_ERROR(esp_wifi_start(), TAG, "start");
    ESP_RETURN_ON_ERROR(esp_wifi_set_band_mode(WIFI_BAND_MODE_AUTO), TAG, "bandes");
    s_ready = true;
    ESP_LOGI(TAG, "prêt (%s, 2,4 + 5 GHz, aucune connexion)", WIFI_COUNTRY);
    return ESP_OK;
}

const char *wifi_auth_str(uint8_t auth)
{
    switch (auth) {
    case WIFI_AUTH_OPEN:                 return "OPEN";
    case WIFI_AUTH_WEP:                  return "WEP";
    case WIFI_AUTH_WPA_PSK:              return "WPA";
    case WIFI_AUTH_WPA2_PSK:             return "WPA2";
    case WIFI_AUTH_WPA_WPA2_PSK:         return "WPA/WPA2";
    case WIFI_AUTH_ENTERPRISE:           return "WPA2-EAP";
    case WIFI_AUTH_WPA3_PSK:             return "WPA3";
    case WIFI_AUTH_WPA2_WPA3_PSK:        return "WPA2/WPA3";
    case WIFI_AUTH_WAPI_PSK:             return "WAPI";
    case WIFI_AUTH_OWE:                  return "OWE";
    case WIFI_AUTH_WPA3_ENT_192:         return "WPA3-EAP192";
    case WIFI_AUTH_DPP:                  return "DPP";
    case WIFI_AUTH_WPA3_ENTERPRISE:      return "WPA3-EAP";
    case WIFI_AUTH_WPA2_WPA3_ENTERPRISE: return "WPA2/WPA3-EAP";
    case WIFI_AUTH_WPA_ENTERPRISE:       return "WPA-EAP";
    default:                             return "?";
    }
}

const char *wifi_cipher_str(uint8_t cipher)
{
    switch (cipher) {
    case WIFI_CIPHER_TYPE_NONE:        return "";
    case WIFI_CIPHER_TYPE_WEP40:
    case WIFI_CIPHER_TYPE_WEP104:      return "WEP";
    case WIFI_CIPHER_TYPE_TKIP:        return "TKIP";
    case WIFI_CIPHER_TYPE_CCMP:        return "CCMP";
    case WIFI_CIPHER_TYPE_TKIP_CCMP:   return "CCMP+TKIP";
    case WIFI_CIPHER_TYPE_AES_CMAC128: return "CMAC";
    case WIFI_CIPHER_TYPE_SMS4:        return "SMS4";
    case WIFI_CIPHER_TYPE_GCMP:        return "GCMP";
    case WIFI_CIPHER_TYPE_GCMP256:     return "GCMP-256";
    case WIFI_CIPHER_TYPE_AES_GMAC128: return "GMAC";
    case WIFI_CIPHER_TYPE_AES_GMAC256: return "GMAC-256";
    default:                           return "";       // inconnu : on n'invente pas de chiffrement
    }
}

// Ajoute "[tag-chiffrement]" (ou "[tag]" sans chiffrement connu) en b[*k], sans jamais déborder.
static void add_tag(char *b, size_t n, size_t *k, const char *tag, const char *cipher)
{
    if (*k + 1 >= n) {
        return;
    }
    int w = cipher[0] != '\0' ? snprintf(b + *k, n - *k, "[%s-%s]", tag, cipher)
                              : snprintf(b + *k, n - *k, "[%s]", tag);
    if (w > 0) {
        *k = (*k + (size_t)w < n) ? *k + (size_t)w : n - 1;
    }
}

void wifi_caps_str(const wifi_obs_t *o, char *b, size_t n)
{
    const char *c = wifi_cipher_str(o->pairwise);
    if (c[0] == '\0') {
        c = wifi_cipher_str(o->group);      // unicast non lu par le pilote (vu sur des box WPA2/WPA3) :
    }                                       // le chiffrement de groupe est le meilleur indice disponible
    size_t k = 0;
    if (n == 0) {
        return;
    }
    b[0] = '\0';
    switch (o->auth) {
    case WIFI_AUTH_OPEN:                 break;
    case WIFI_AUTH_WEP:                  add_tag(b, n, &k, "WEP", ""); break;
    case WIFI_AUTH_WPA_PSK:              add_tag(b, n, &k, "WPA-PSK", c); break;
    case WIFI_AUTH_WPA2_PSK:             add_tag(b, n, &k, "WPA2-PSK", c); break;
    case WIFI_AUTH_WPA_WPA2_PSK:         add_tag(b, n, &k, "WPA-PSK", c); add_tag(b, n, &k, "WPA2-PSK", c); break;
    case WIFI_AUTH_WPA3_PSK:             add_tag(b, n, &k, "WPA3-SAE", c); break;
    case WIFI_AUTH_WPA2_WPA3_PSK:        add_tag(b, n, &k, "WPA2-PSK", c); add_tag(b, n, &k, "WPA3-SAE", c); break;
    case WIFI_AUTH_WPA_ENTERPRISE:       add_tag(b, n, &k, "WPA-EAP", c); break;
    case WIFI_AUTH_ENTERPRISE:           add_tag(b, n, &k, "WPA2-EAP", c); break;
    case WIFI_AUTH_WPA3_ENTERPRISE:      add_tag(b, n, &k, "WPA3-EAP", c); break;
    case WIFI_AUTH_WPA2_WPA3_ENTERPRISE: add_tag(b, n, &k, "WPA2-EAP", c); add_tag(b, n, &k, "WPA3-EAP", c); break;
    case WIFI_AUTH_WPA3_ENT_192:         add_tag(b, n, &k, "WPA3-EAP-SUITE-B-192", c); break;
    case WIFI_AUTH_OWE:                  add_tag(b, n, &k, "OWE", c); break;
    case WIFI_AUTH_DPP:                  add_tag(b, n, &k, "DPP", c); break;
    case WIFI_AUTH_WAPI_PSK:             add_tag(b, n, &k, "WAPI-PSK", c); break;
    default:                             add_tag(b, n, &k, "UNKNOWN", ""); break;
    }
    if (o->flags & OBS_WPS) {
        add_tag(b, n, &k, "WPS", "");
    }
    add_tag(b, n, &k, "ESS", "");
}

static void fill(wifi_obs_t *o, const wifi_ap_record_t *r, uint16_t t)
{
    memset(o, 0, sizeof *o);
    memcpy(o->bssid, r->bssid, sizeof o->bssid);
    memcpy(o->ssid, r->ssid, sizeof o->ssid - 1);
    o->ssid[sizeof o->ssid - 1] = '\0';
    o->rssi     = r->rssi;
    o->channel  = r->primary;
    o->second   = (uint8_t)r->second;
    o->bw       = (uint8_t)r->bandwidth;
    o->auth     = (uint8_t)r->authmode;
    o->pairwise = (uint8_t)r->pairwise_cipher;
    o->group    = (uint8_t)r->group_cipher;
    o->phy      = (uint8_t)((r->phy_11b ? PHY_B : 0) | (r->phy_11g ? PHY_G : 0) | (r->phy_11n ? PHY_N : 0) |
                            (r->phy_11a ? PHY_A : 0) | (r->phy_11ac ? PHY_AC : 0) | (r->phy_11ax ? PHY_AX : 0) |
                            (r->phy_lr ? PHY_LR : 0));
    o->flags    = (uint8_t)((r->wps ? OBS_WPS : 0) | (r->ftm_responder ? OBS_FTM_RESP : 0) |
                            (r->ftm_initiator ? OBS_FTM_INIT : 0) | (o->ssid[0] ? 0 : OBS_HIDDEN));
    memcpy(o->country, r->country.cc, 2);
    o->country[2] = '\0';
    o->t_off_s  = t;
}

void wifi_obs_merge(wifi_obs_t *out, int max, int *n, const wifi_obs_t *o, uint16_t *ignored)
{
    for (int i = 0; i < *n; i++) {
        if (memcmp(out[i].bssid, o->bssid, sizeof o->bssid) == 0) {     // déjà vu : meilleur RSSI
            if (o->rssi > out[i].rssi) {
                out[i].rssi = o->rssi;
                out[i].t_off_s = o->t_off_s;
            }
            if (out[i].ssid[0] == '\0' && o->ssid[0] != '\0') {          // SSID appris entre-temps
                memcpy(out[i].ssid, o->ssid, sizeof out[i].ssid);
            }
            return;
        }
    }
    int slot = *n;
    if (*n >= max) {                                                    // plein : remplacer le plus faible
        int w = 0;
        for (int i = 1; i < max; i++) {
            if (out[i].rssi < out[w].rssi) {
                w = i;
            }
        }
        (*ignored)++;                                                   // l'un des deux est écarté
        if (out[w].rssi >= o->rssi) {
            return;
        }
        slot = w;
    } else {
        (*n)++;
    }
    out[slot] = *o;
}

static esp_err_t one_pass(bool passive, wifi_obs_t *out, int max, int *n, int64_t t0_us, uint16_t *ignored)
{
    wifi_scan_config_t sc = {
        .show_hidden = true,
        .scan_type = passive ? WIFI_SCAN_TYPE_PASSIVE : WIFI_SCAN_TYPE_ACTIVE,
        .scan_time.active = {.min = WIFI_ACTIVE_MIN_MS, .max = WIFI_ACTIVE_MAX_MS},
        .scan_time.passive = WIFI_PASSIVE_MS,
    };
    int64_t t = esp_timer_get_time();
    int before = *n;
    esp_err_t err = esp_wifi_scan_start(&sc, true);                     // bloquant
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "passe %s : %s", passive ? "passive" : "active", esp_err_to_name(err));
        esp_wifi_clear_ap_list();                                       // toujours vider la liste du pilote
        return err;
    }
    uint16_t total = 0;
    esp_wifi_scan_get_ap_num(&total);
    uint16_t now_s = (uint16_t)((esp_timer_get_time() - t0_us) / 1000000);
    wifi_ap_record_t r;                                                 // un seul enregistrement à la fois
    wifi_obs_t o;
    while (esp_wifi_scan_get_ap_record(&r) == ESP_OK) {                 // libère la liste au fur et à mesure
        fill(&o, &r, now_s);
        ESP_LOGD(TAG, "%02x:%02x:%02x:%02x:%02x:%02x %4d dBm voie %3u %-9s \"%s\"", o.bssid[0], o.bssid[1],
                 o.bssid[2], o.bssid[3], o.bssid[4], o.bssid[5], o.rssi, o.channel, wifi_auth_str(o.auth), o.ssid);
        wifi_obs_merge(out, max, n, &o, ignored);
    }
    esp_wifi_clear_ap_list();                                           // sans effet si déjà vide
    ESP_LOGI(TAG, "passe %s : %u vus, %d nouveaux, %d gardés au total, %lld ms", passive ? "passive" : "active",
             total, *n - before, *n, (long long)((esp_timer_get_time() - t) / 1000));
    return ESP_OK;
}

int wifi_scan_run(wifi_obs_t *out, int max, int64_t t0_us, int passes, bool passive_only,
                  bool passive_last, uint16_t *ignored)
{
    int n = 0, ok = 0;
    *ignored = 0;
    if (!s_ready) {
        ESP_LOGE(TAG, "wifi_scan_init() non appelé");
        return -1;
    }
    if (passes < WIFI_PASSES_MIN || passes > WIFI_PASSES_MAX) {
        ESP_LOGE(TAG, "%d passes hors bornes (%d..%d)", passes, WIFI_PASSES_MIN, WIFI_PASSES_MAX);
        return -1;
    }
    for (int p = 0; p < passes; p++) {
        bool passive = passive_only || (passive_last && p == passes - 1);
        if (one_pass(passive, out, max, &n, t0_us, ignored) == ESP_OK) {
            ok++;
        }
    }
    return ok > 0 ? n : -1;
}
