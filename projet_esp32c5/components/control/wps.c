#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include <string.h>
#include "esp_log.h"
#include "esp_timer.h"
#include "esp_wifi.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "app_config.h"
#include "radio.h"
#include "wps.h"

// F15 : travail wps, strictement passif. Aucune trame émise, aucune association, aucune écriture
// NVS : la radio prêtée par l'arbitre sert uniquement à écouter le canal ciblé.

static const char *TAG = "wps";

/* En-tête de gestion et paramètres fixes d'un beacon / d'une réponse de sonde. */
#define FC_TYPE_MASK        0x000C
#define FC_TYPE_MGMT_VAL    0x0000
#define FC_SUBTYPE_MASK     0x00F0
#define SUBTYPE_PROBE_RESP  0x05
#define SUBTYPE_BEACON      0x08
#define MGMT_HDR_LEN        24
#define BEACON_FIXED_LEN    12         // horodatage(8) + intervalle(2) + capacités(2)
#define FCS_LEN             4          // queue de trame comprise dans rx_ctrl.sig_len

/* Éléments d'information lus dans la trame. */
#define IE_ID_SSID          0
#define IE_ID_VENDOR        221
#define WPS_OUI_LEN         4          // OUI 00:50:F2 puis type 0x04
#define WPS_OUI_0           0x00
#define WPS_OUI_1           0x50
#define WPS_OUI_2           0xF2
#define WPS_OUI_TYPE        0x04

/* Attributs WPS lus dans l'IE 221 (WSC 1.0). */
#define WPS_ATTR_VERSION            0x104A
#define WPS_ATTR_STATE              0x1044
#define WPS_ATTR_SELECTED_REGISTRAR 0x1041
#define WPS_ATTR_DP_ID              0x1012
#define WPS_ATTR_CONFIG_METHODS     0x1008
#define WPS_ATTR_MANUFACTURER       0x1021
#define WPS_ATTR_MODEL_NAME         0x1023
#define WPS_ATTR_DEVICE_NAME        0x1011
#define WPS_ATTR_AP_SETUP_LOCKED    0x1057
#define WPS_ATTR_HDR_LEN            4  // type(2) + longueur(2)

/* Fenêtre d'écoute ouverte et relevé en cours. Le callback promiscuous (tâche Wi-Fi) n'écrit
 * que lorsque s_listen est vrai ; le travail l'éteint avant de relire le relevé. */
static volatile bool s_listen;
static wps_result_t *volatile s_scan;

static uint16_t be16(const uint8_t *p)
{
    return (uint16_t)(((uint16_t)p[0] << 8) | p[1]);
}

// Copie un attribut texte : tronqué à la capacité, octets non imprimables remplacés (un 0x00
// couperait la chaîne C et un caractère de contrôle fausserait le JSON publié).
static void text_copy(char *dst, size_t cap, const uint8_t *src, size_t len)
{
    size_t n = 0;
    for (; n < len && n + 1 < cap; n++) {
        const uint8_t c = src[n];
        dst[n] = (c >= 0x20 && c <= 0x7E) ? (char)c : '?';
    }
    dst[n] = '\0';
}

bool wps_parse_ie(const uint8_t *ie, size_t len, wps_info_t *out)
{
    if (ie == NULL || out == NULL) {
        return false;
    }
    memset(out, 0, sizeof *out);
    if (len < WPS_OUI_LEN || ie[0] != WPS_OUI_0 || ie[1] != WPS_OUI_1 ||
        ie[2] != WPS_OUI_2 || ie[3] != WPS_OUI_TYPE) {
        return false;
    }
    out->present = true;

    // Attributs TLV : la lecture s'arrête au premier attribut qui dépasse la charge utile
    // (IE tronqué), en conservant ceux déjà lus. Les valeurs numériques suivent la dernière
    // occurrence, les textes la première non vide.
    size_t pos = WPS_OUI_LEN;
    while (len - pos >= WPS_ATTR_HDR_LEN) {
        const uint16_t type = be16(ie + pos);
        const uint16_t alen = be16(ie + pos + 2);
        pos += WPS_ATTR_HDR_LEN;
        if ((size_t)alen > len - pos) {
            break;
        }
        const uint8_t *val = ie + pos;
        switch (type) {
        case WPS_ATTR_VERSION:
            if (alen >= 1) {
                out->version = val[0];
            }
            break;
        case WPS_ATTR_STATE:
            if (alen >= 1) {
                out->state = val[0];
            }
            break;
        case WPS_ATTR_SELECTED_REGISTRAR:
            if (alen >= 1) {
                out->selected_registrar = (val[0] != 0);
            }
            break;
        case WPS_ATTR_AP_SETUP_LOCKED:
            if (alen >= 1) {
                out->locked = (val[0] != 0);
            }
            break;
        case WPS_ATTR_DP_ID:
            if (alen >= 2) {
                out->dp_id = be16(val);
            }
            break;
        case WPS_ATTR_CONFIG_METHODS:
            if (alen >= 2) {
                out->config_methods = be16(val);
            }
            break;
        case WPS_ATTR_MANUFACTURER:
            if (out->manufacturer[0] == '\0') {
                text_copy(out->manufacturer, sizeof out->manufacturer, val, alen);
            }
            break;
        case WPS_ATTR_MODEL_NAME:
            if (out->model[0] == '\0') {
                text_copy(out->model, sizeof out->model, val, alen);
            }
            break;
        case WPS_ATTR_DEVICE_NAME:
            if (out->device_name[0] == '\0') {
                text_copy(out->device_name, sizeof out->device_name, val, alen);
            }
            break;
        default:
            break;                       // attribut sans intérêt pour le ciblage
        }
        pos += alen;
    }
    return true;
}

// Ajoute ou met à jour un AP du relevé (même BSSID vu plusieurs fois). Aucun log ici : le
// callback tourne dans la tâche Wi-Fi. Relevé plein : les AP suivants sont ignorés.
// Le canal retenu est celui de la fenêtre : rx_ctrl.channel est un champ de 4 bits, insuffisant
// pour les canaux 5 GHz.
static void ap_store(const uint8_t bssid[6], int8_t rssi, const uint8_t *ssid, size_t ssid_len,
                     const wps_info_t *info)
{
    wps_result_t *const r = s_scan;
    if (r == NULL) {
        return;
    }
    wps_ap_t *ap = NULL;
    for (size_t i = 0; i < r->n; i++) {
        if (memcmp(r->ap[i].bssid, bssid, 6) == 0) {
            ap = &r->ap[i];
            break;
        }
    }
    if (ap == NULL) {
        if (r->n >= WPS_AP_MAX) {
            return;
        }
        ap = &r->ap[r->n++];
        memset(ap, 0, sizeof *ap);
        memcpy(ap->bssid, bssid, 6);
    }
    ap->channel = r->channel;
    ap->rssi = rssi;
    ap->info = *info;
    if (ssid != NULL && ssid_len > 0) {
        const size_t n = (ssid_len > WPS_SSID_MAX) ? WPS_SSID_MAX : ssid_len;
        memcpy(ap->ssid, ssid, n);
        ap->ssid[n] = '\0';
    }
}

// Callback promiscuous (tâche Wi-Fi) : seuls les beacons et réponses de sonde portant un IE WPS
// sont retenus. Aucun log, aucune allocation, aucune écriture Flash/NVS.
static void wps_rx_cb(void *buf, wifi_promiscuous_pkt_type_t type)
{
    if (!s_listen || type != WIFI_PKT_MGMT || buf == NULL) {
        return;
    }
    const wifi_promiscuous_pkt_t *const pkt = (const wifi_promiscuous_pkt_t *)buf;
    const uint16_t sig_len = pkt->rx_ctrl.sig_len;
    if (sig_len < (uint16_t)(MGMT_HDR_LEN + BEACON_FIXED_LEN + FCS_LEN + 2)) {
        return;
    }
    const uint8_t *const f = pkt->payload;
    const uint16_t fc = (uint16_t)(f[0] | ((uint16_t)f[1] << 8));
    if ((fc & FC_TYPE_MASK) != FC_TYPE_MGMT_VAL) {
        return;
    }
    const uint16_t subtype = (uint16_t)((fc & FC_SUBTYPE_MASK) >> 4);
    if (subtype != SUBTYPE_BEACON && subtype != SUBTYPE_PROBE_RESP) {
        return;
    }

    const uint8_t *ie = f + MGMT_HDR_LEN + BEACON_FIXED_LEN;
    // sig_len comprend le FCS : il est retiré pour ne pas lire la queue de trame comme un IE.
    uint16_t left = (uint16_t)(sig_len - FCS_LEN - (MGMT_HDR_LEN + BEACON_FIXED_LEN));
    const uint8_t *ssid = NULL;
    size_t ssid_len = 0;
    wps_info_t info;
    memset(&info, 0, sizeof info);
    while (left >= 2) {
        const uint8_t id = ie[0];
        const uint16_t len = ie[1];
        if ((uint16_t)(2 + len) > left) {
            break;                       // IE tronqué
        }
        if (id == IE_ID_SSID && ssid == NULL) {
            ssid = ie + 2;
            ssid_len = len;
        } else if (id == IE_ID_VENDOR && len >= WPS_OUI_LEN && ie[2] == WPS_OUI_0 &&
                   ie[3] == WPS_OUI_1 && ie[4] == WPS_OUI_2 && ie[5] == WPS_OUI_TYPE) {
            (void)wps_parse_ie(ie + 2, len, &info);
        }
        ie += 2 + len;
        left = (uint16_t)(left - 2 - len);
    }
    if (!info.present) {
        return;                          // AP sans WPS annoncé : hors du relevé
    }
    // addr3 (f+16) porte le BSSID dans un beacon comme dans une réponse de sonde.
    ap_store(f + 16, pkt->rx_ctrl.rssi, ssid, ssid_len, &info);
}

// Fixe le canal et le relit : après une session de scan, le pilote peut refuser le changement
// tant qu'une bascule est en cours (mêmes précautions que la capture EAPOL). Sans le bon canal,
// aucun beacon du réseau visé n'est entendu.
static esp_err_t channel_set(uint8_t channel)
{
    esp_err_t err = ESP_FAIL;
    for (int attempt = 0; attempt < EAPOL_CHANNEL_RETRY; attempt++) {
        err = esp_wifi_set_channel(channel, WIFI_SECOND_CHAN_NONE);
        if (err == ESP_OK) {
            uint8_t primary = 0;
            wifi_second_chan_t second = WIFI_SECOND_CHAN_NONE;
            if (esp_wifi_get_channel(&primary, &second) == ESP_OK && primary == channel) {
                return ESP_OK;
            }
            err = ESP_ERR_INVALID_STATE;       // le pilote est resté sur un autre canal
        }
        vTaskDelay(pdMS_TO_TICKS(EAPOL_CHANNEL_RETRY_MS));
        radio_wdt_reset();
    }
    return err;
}

// Filtre promiscuous limité aux trames de gestion : beacons et réponses de sonde, rien d'autre.
static esp_err_t promiscuous_open(void)
{
    const wifi_promiscuous_filter_t filt = {
        .filter_mask = WIFI_PROMIS_FILTER_MASK_MGMT,
    };
    esp_err_t err = esp_wifi_set_promiscuous_filter(&filt);
    if (err == ESP_OK) {
        err = esp_wifi_set_promiscuous_rx_cb(wps_rx_cb);
    }
    if (err == ESP_OK) {
        err = esp_wifi_set_promiscuous(true);
    }
    if (err != ESP_OK) {
        esp_wifi_set_promiscuous_rx_cb(NULL);
        esp_wifi_set_promiscuous(false);
    }
    return err;
}

esp_err_t wps_scan(uint8_t channel, uint32_t dur_s, wps_result_t *out)
{
    if (out == NULL || channel < WIFI_CHANNEL_MIN || channel > WIFI_CHANNEL_MAX) {
        return ESP_ERR_INVALID_ARG;
    }
    if (dur_s == 0) {
        dur_s = WPS_DEFAULT_S;
    }
    if (dur_s > WPS_MAX_S) {
        dur_s = WPS_MAX_S;
    }
    memset(out, 0, sizeof *out);
    out->channel = channel;
    out->dur_s = dur_s;

    esp_err_t err = channel_set(channel);
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "wps : canal %u indisponible (%s)", (unsigned)channel, esp_err_to_name(err));
        return err;
    }

    err = promiscuous_open();
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "wps : mode promiscuous refusé (%s)", esp_err_to_name(err));
        return err;
    }
    s_scan = out;
    s_listen = true;
    ESP_LOGW(TAG, "wps : canal %u, %u s d'écoute passive (aucune émission)", (unsigned)channel,
             (unsigned)dur_s);

    const int64_t end = esp_timer_get_time() + (int64_t)dur_s * 1000000;
    while (!radio_should_stop() && esp_timer_get_time() < end) {
        vTaskDelay(pdMS_TO_TICKS(WPS_POLL_MS));
        radio_wdt_reset();
    }

    // Fermer la fenêtre AVANT de relire le relevé et de rendre la radio : plus aucun callback
    // ne peut écrire dans out.
    s_listen = false;
    esp_wifi_set_promiscuous(false);
    esp_wifi_set_promiscuous_rx_cb(NULL);
    s_scan = NULL;

    if (radio_should_stop()) {
        ESP_LOGW(TAG, "wps : écoute interrompue, %u AP WPS retenu(s)", (unsigned)out->n);
    } else {
        ESP_LOGW(TAG, "wps : terminé, %u AP WPS retenu(s) sur le canal %u", (unsigned)out->n,
                 (unsigned)channel);
    }
    return ESP_OK;
}
