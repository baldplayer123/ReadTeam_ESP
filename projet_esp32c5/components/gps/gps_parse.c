#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "civil_time.h"
#include "gps_parse.h"

// Deux formats acceptés (SIMCom A76xx) :
//   +CGNSSINFO: <mode>,<GPS-SV>,<GLONASS-SV>,<GALILEO-SV>,<BEIDOU-SV>,<lat>,<N/S>,<lon>,<E/W>,
//               <ddmmyy>,<hhmmss.s>,<alt>,<vitesse>,<cap>,<PDOP>,<HDOP>,<VDOP>
//   +CGPSINFO:  <lat>,<N/S>,<lon>,<E/W>,<ddmmyy>,<hhmmss.s>,<alt>,<vitesse>,<cap>
// Sans fix, tous les champs sont vides. Les coordonnées sont en degrés décimaux (dd.dddddd) ou en
// NMEA (ddmm.mmmm) selon la commande et le firmware : le format est reconnu au nombre de chiffres
// avant le point (latitude : 4 en NMEA, au plus 2 en décimal ; longitude : 5 / au plus 3).

#define MAX_FIELDS 24

typedef struct {
    const char *prefix;
    int min_fields;     // champs attendus avec un fix (au moins jusqu'à l'altitude)
    int lat, date, time, alt;
    int sv_first, sv_last, hdop;    // -1 si absent
} gnss_fmt_t;

static const gnss_fmt_t FMT_CGNSSINFO = {"+CGNSSINFO:", 12, 5, 9, 10, 11, 1, 4, 15};
static const gnss_fmt_t FMT_CGPSINFO  = {"+CGPSINFO:", 7, 0, 4, 5, 6, -1, -1, -1};

// Découpe sur ',' en conservant les champs vides (strtok les sauterait et décalerait tout).
static int split(char *s, char **f, int max)
{
    int n = 0;
    f[n++] = s;
    for (; *s != '\0' && n < max; s++) {
        if (*s == ',') {
            *s = '\0';
            f[n++] = s + 1;
        }
    }
    return n;
}

// Coordonnée non signée -> degrés. nmea_int_digits : 4 (latitude) ou 5 (longitude).
static bool coord_to_deg(const char *v, int nmea_int_digits, double *deg)
{
    char *end;
    double x = strtod(v, &end);
    if (end == v || *end != '\0' || x < 0) {
        return false;
    }
    size_t int_digits = strspn(v, "0123456789");
    if ((int)int_digits == nmea_int_digits) {       // NMEA ddmm.mmmm / dddmm.mmmm
        int d = (int)(x / 100);
        double min = x - d * 100.0;
        if (min >= 60.0) {
            return false;
        }
        *deg = d + min / 60.0;
        return true;
    }
    if ((int)int_digits <= nmea_int_digits - 2) {   // degrés décimaux
        *deg = x;
        return true;
    }
    return false;
}

static bool all_empty(char **f, int n)
{
    for (int i = 0; i < n; i++) {
        if (f[i][0] != '\0') {
            return false;
        }
    }
    return true;
}

bool gps_parse(const char *resp, gps_position_t *p)
{
    char buf[200];
    char *f[MAX_FIELDS];

    memset(p, 0, sizeof *p);
    if (resp == NULL) {
        return false;
    }
    const gnss_fmt_t *fmt = &FMT_CGNSSINFO;
    const char *s = strstr(resp, fmt->prefix);
    if (s == NULL) {
        fmt = &FMT_CGPSINFO;
        s = strstr(resp, fmt->prefix);
    }
    if (s == NULL) {
        return false;
    }
    s += strlen(fmt->prefix);
    while (*s == ' ') {
        s++;
    }
    size_t n = strcspn(s, "\r\n");
    if (n >= sizeof buf) {
        return false;
    }
    memcpy(buf, s, n);
    buf[n] = '\0';

    int nf = split(buf, f, MAX_FIELDS);
    if (nf >= 2 && all_empty(f, nf)) {
        return true;                                // pas de fix : réponse comprise, non valide
    }
    if (nf < fmt->min_fields) {
        return false;
    }

    const int L = fmt->lat;
    char ns = f[L + 1][0], ew = f[L + 3][0];
    double lat, lon;
    if ((ns != 'N' && ns != 'S') || (ew != 'E' && ew != 'W') ||
        !coord_to_deg(f[L], 4, &lat) || !coord_to_deg(f[L + 2], 5, &lon)) {
        return false;                               // champs présents mais illisibles
    }
    p->lat = ns == 'S' ? -lat : lat;                // le signe vient du champ N/S / E/W
    p->lon = ew == 'W' ? -lon : lon;
    p->alt_m = f[fmt->alt][0] != '\0' ? strtof(f[fmt->alt], NULL) : 0.0f;

    if (fmt->sv_first >= 0) {
        int sats = 0;
        for (int i = fmt->sv_first; i <= fmt->sv_last; i++) {
            sats += atoi(f[i]);
        }
        p->n_sat = (uint8_t)(sats > 255 ? 255 : sats);
    }
    if (fmt->hdop >= 0 && fmt->hdop < nf && f[fmt->hdop][0] != '\0') {
        p->hdop = strtof(f[fmt->hdop], NULL);
    }

    int dd, mo, yy, hh, mi, ss;
    if (strlen(f[fmt->date]) == 6 && sscanf(f[fmt->date], "%2d%2d%2d", &dd, &mo, &yy) == 3 &&
        sscanf(f[fmt->time], "%2d%2d%2d", &hh, &mi, &ss) == 3 &&
        mo >= 1 && mo <= 12 && dd >= 1 && dd <= 31 && hh <= 23 && mi <= 59 && ss <= 60) {
        p->utc = civil_to_unix(2000 + yy, mo, dd, hh, mi, ss);
    }

    p->valid = p->lat >= -90.0 && p->lat <= 90.0 && p->lon >= -180.0 && p->lon <= 180.0 &&
               !(p->lat == 0.0 && p->lon == 0.0);
    return true;
}
