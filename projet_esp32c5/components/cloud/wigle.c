#include <inttypes.h>
#include <math.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include "scanners.h"       // wifi_caps_str() (F8)
#include "wigle.h"

// F12 : WiGLE CSV 1.6. Coordonnées et précision écrites en virgule fixe (entiers) : sortie bornée,
// identique d'une libc à l'autre, sans le coût de %f.

static const char *s_hdr = "";

void wigle_init(const char *hdr)
{
    s_hdr = hdr;
}

int wigle_freq_mhz(uint8_t ch)
{
    if (ch == 14) {
        return 2484;
    }
    return ch < 14 ? 2407 + 5 * ch : 5000 + 5 * ch;
}

void wigle_csv_str(char *b, size_t n, const char *s)
{
    if (n == 0) {
        return;
    }
    bool q = strpbrk(s, ",\"") != NULL;
    size_t k = 0;
    if (q && n > 2) {
        b[k++] = '"';
    }
    for (; *s && k + 3 < n; s++) {                  // place pour un guillemet doublé + fermant + \0
        char c = ((unsigned char)*s < 0x20 || *s == 0x7f) ? '?' : *s;
        if (c == '"') {
            b[k++] = '"';
        }
        b[k++] = c;
    }
    if (q && k + 1 < n) {
        b[k++] = '"';
    }
    b[k] = '\0';
}

// Degrés avec 7 décimales, ex. -0.5 -> "-0.5000000".
static void fmt_deg(char *b, size_t n, double v)
{
    long long u = llround(v * 1e7);
    const char *sg = "";
    if (u < 0) {
        sg = "-";
        u = -u;
    }
    snprintf(b, n, "%s%lld.%07lld", sg, u / 10000000, u % 10000000);
}

// Précision estimée (m, une décimale) : HDOP × GNSS_UERE_M, sinon GNSS_DEFAULT_ACC_M.
static void fmt_acc(char *b, size_t n, const gps_position_t *p)
{
    float a = p->hdop > 0.0f ? p->hdop * GNSS_UERE_M : GNSS_DEFAULT_ACC_M;
    long t = lroundf(a * 10.0f);
    snprintf(b, n, "%ld.%ld", t / 10, t % 10);
}

// Indice de la position valide la plus proche dans le temps de l'observation, ou -1 (F12-04).
static int fix_for(const scan_session_t *s, uint16_t t)
{
    int best = -1, bd = 1 << 30;
    for (int i = 0; i < 3; i++) {
        int d = abs((int)t - (int)s->fix_t_off[i]);
        if (s->fix[i].valid && d < bd) {
            bd = d;
            best = i;
        }
    }
    return best;
}

// Heure UTC de l'observation : heure GNSS de la position choisie de préférence, sinon heure système.
static bool row_time(const scan_session_t *s, int f, uint16_t t_off, char ts[20])
{
    int64_t t;
    if (s->fix[f].utc > 0) {
        t = s->fix[f].utc + (int64_t)t_off - s->fix_t_off[f];
    } else if (s->start_utc > 0) {
        t = s->start_utc + t_off;
    } else {
        return false;
    }
    time_t tt = (time_t)t;
    struct tm tm;
    gmtime_r(&tt, &tm);
    return strftime(ts, 20, "%Y-%m-%d %H:%M:%S", &tm) > 0;
}

// Position commune aux deux types de lignes : heure, lat, lon, altitude, précision.
typedef struct {
    char ts[20], lat[32], lon[32], acc[16];
    long alt;
} row_pos_t;

static bool row_pos(const scan_session_t *s, uint16_t t_off, row_pos_t *r)
{
    int f = fix_for(s, t_off);
    if (f < 0 || !row_time(s, f, t_off, r->ts)) {
        return false;
    }
    const gps_position_t *p = &s->fix[f];
    fmt_deg(r->lat, sizeof r->lat, p->lat);
    fmt_deg(r->lon, sizeof r->lon, p->lon);
    fmt_acc(r->acc, sizeof r->acc, p);
    r->alt = lroundf(p->alt_m);
    return true;
}

int wigle_wifi_row(char *b, size_t n, const scan_session_t *s, const wifi_obs_t *o)
{
    row_pos_t r;
    char ssid[72], auth[64];                        // SSID 32 o, guillemets doublés au pire : 66 o
    if (!row_pos(s, o->t_off_s, &r)) {
        return -1;
    }
    wigle_csv_str(ssid, sizeof ssid, o->ssid);
    wifi_caps_str(o, auth, sizeof auth);
    int k = snprintf(b, n, "%02x:%02x:%02x:%02x:%02x:%02x,%s,%s,%s,%u,%d,%d,%s,%s,%ld,%s,,,WIFI\n",
                     o->bssid[0], o->bssid[1], o->bssid[2], o->bssid[3], o->bssid[4], o->bssid[5],
                     ssid, auth, r.ts, (unsigned)o->channel, wigle_freq_mhz(o->channel), o->rssi,
                     r.lat, r.lon, r.alt, r.acc);
    return (k > 0 && (size_t)k < n) ? k : -1;
}

int wigle_ble_row(char *b, size_t n, const scan_session_t *s, const ble_obs_t *o)
{
    row_pos_t r;
    char name[72], mfgr[8] = "";
    if (!row_pos(s, o->t_off_s, &r)) {
        return -1;
    }
    wigle_csv_str(name, sizeof name, o->name);
    if (o->mfgr_id != 0xFFFF) {
        snprintf(mfgr, sizeof mfgr, "%u", (unsigned)o->mfgr_id);
    }
    int k = snprintf(b, n, "%02x:%02x:%02x:%02x:%02x:%02x,%s,Misc [LE],%s,0,,%d,%s,%s,%ld,%s,,%s,BLE\n",
                     o->addr[0], o->addr[1], o->addr[2], o->addr[3], o->addr[4], o->addr[5],
                     name, r.ts, o->rssi, r.lat, r.lon, r.alt, r.acc, mfgr);
    return (k > 0 && (size_t)k < n) ? k : -1;
}

int wigle_chunk(const scan_session_t *s, int *wi, int *bi, char *buf, size_t len, int *skipped)
{
    char row[320];
    int k = snprintf(buf, len, "%s", s_hdr);
    if (k < 0 || (size_t)k >= len) {
        return 0;                                   // tampon plus petit que les en-têtes
    }
    const int hdr = k;
    for (; *wi < s->wifi_count; (*wi)++) {
        int r = wigle_wifi_row(row, sizeof row, s, &s->wifi[*wi]);
        if (r < 0) {
            (*skipped)++;
            continue;
        }
        if ((size_t)(k + r) >= len) {
            return k;                               // plein : la suite au prochain message
        }
        memcpy(buf + k, row, (size_t)r + 1);
        k += r;
    }
    for (; *bi < s->ble_count; (*bi)++) {
        int r = wigle_ble_row(row, sizeof row, s, &s->ble[*bi]);
        if (r < 0) {
            (*skipped)++;
            continue;
        }
        if ((size_t)(k + r) >= len) {
            return k;
        }
        memcpy(buf + k, row, (size_t)r + 1);
        k += r;
    }
    return k == hdr ? 0 : k;
}
