#include <string.h>
#include "scanners.h"

// F9 : décodage des structures AD d'une annonce BLE et table des appareils. Sans NimBLE :
// fonctions pures, testées par le selftest.
// Une annonce est une suite de [longueur][type][données], longueur = 1 + taille des données.

#define AD_UUID16_INCOMPLETE  0x02
#define AD_UUID16_COMPLETE    0x03
#define AD_NAME_SHORT         0x08
#define AD_NAME_COMPLETE      0x09
#define AD_TX_POWER           0x0A
#define AD_SVC_DATA_UUID16    0x16
#define AD_APPEARANCE         0x19
#define AD_MFG_DATA           0xFF

static void add_uuid16(ble_obs_t *o, uint16_t u)
{
    for (int j = 0; j < o->n_uuid16; j++) {
        if (o->uuid16[j] == u) {
            return;
        }
    }
    if (o->n_uuid16 < 3) {
        o->uuid16[o->n_uuid16++] = u;
    }
}

bool ble_adv_parse(ble_obs_t *o, const uint8_t *d, size_t len)
{
    size_t i = 0;
    while (i < len) {
        uint8_t l = d[i];
        if (l == 0) {                       // fin anticipée (remplissage)
            break;
        }
        if (i + 1 + l > len) {
            return false;                   // structure tronquée : on garde ce qui précède
        }
        uint8_t type = d[i + 1];
        const uint8_t *v = d + i + 2;
        size_t vl = (size_t)l - 1;
        switch (type) {
        case AD_NAME_COMPLETE:
        case AD_NAME_SHORT:
            // le nom complet l'emporte ; un nom court ne remplace qu'un nom absent
            if (vl > 0 && (type == AD_NAME_COMPLETE || o->name[0] == '\0')) {
                size_t n = vl < sizeof o->name - 1 ? vl : sizeof o->name - 1;
                memcpy(o->name, v, n);
                o->name[n] = '\0';
                o->name_complete = type == AD_NAME_COMPLETE;
            }
            break;
        case AD_TX_POWER:
            if (vl >= 1) {
                o->tx_power = (int8_t)v[0];
            }
            break;
        case AD_APPEARANCE:
            if (vl >= 2) {
                o->appearance = (uint16_t)(v[0] | v[1] << 8);
            }
            break;
        case AD_MFG_DATA:
            if (vl >= 2) {
                o->mfgr_id = (uint16_t)(v[0] | v[1] << 8);          // little-endian
            }
            break;
        case AD_UUID16_INCOMPLETE:
        case AD_UUID16_COMPLETE:
            for (size_t k = 0; k + 1 < vl; k += 2) {
                add_uuid16(o, (uint16_t)(v[k] | v[k + 1] << 8));
            }
            break;
        case AD_SVC_DATA_UUID16:
            if (vl >= 2) {
                add_uuid16(o, (uint16_t)(v[0] | v[1] << 8));
            }
            break;
        default:
            break;
        }
        i += 1 + (size_t)l;
    }
    return true;
}

uint8_t ble_addr_kind(bool is_public, const uint8_t addr[6])
{
    if (is_public) {
        return BADDR_PUBLIC;
    }
    switch (addr[0] >> 6) {                 // addr[0] = octet de poids fort
    case 3:  return BADDR_STATIC;
    case 1:  return BADDR_RPA;
    default: return BADDR_NRPA;
    }
}

ble_obs_t *ble_obs_find_or_add(ble_obs_t *out, int max, int *n, const uint8_t addr[6], uint8_t kind,
                               int8_t rssi, uint16_t t_off_s, uint16_t *ignored)
{
    for (int i = 0; i < *n; i++) {
        if (memcmp(out[i].addr, addr, 6) == 0) {
            if (rssi > out[i].rssi) {
                out[i].rssi = rssi;
            }
            return &out[i];
        }
    }
    int slot = *n;
    if (*n >= max) {                        // plein : remplacer le plus faible s'il est plus faible
        int w = 0;
        for (int i = 1; i < max; i++) {
            if (out[i].rssi < out[w].rssi) {
                w = i;
            }
        }
        (*ignored)++;
        if (out[w].rssi >= rssi) {
            return NULL;
        }
        slot = w;
    } else {
        (*n)++;
    }
    ble_obs_t *o = &out[slot];
    memset(o, 0, sizeof *o);
    memcpy(o->addr, addr, 6);
    o->addr_kind = kind;
    o->rssi = rssi;
    o->tx_power = 127;
    o->mfgr_id = 0xFFFF;
    o->t_off_s = t_off_s;
    return o;
}
