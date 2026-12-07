#pragma once
// Date/heure UTC du calendrier grégorien -> secondes Unix. Calcul pur, indépendant du fuseau
// du système (contrairement à mktime) : utilisable sur PC pour les tests. Utilisé par F6 et F7.
#include <stdint.h>

static inline int64_t civil_to_unix(int y, int m, int d, int hh, int mi, int ss)
{
    // Algorithme « days from civil » (H. Hinnant) : jours depuis le 1970-01-01.
    y -= m <= 2;
    const int era = (y >= 0 ? y : y - 399) / 400;
    const int yoe = y - era * 400;                                   // [0, 399]
    const int doy = (153 * (m + (m > 2 ? -3 : 9)) + 2) / 5 + d - 1;  // [0, 365]
    const int doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;           // [0, 146096]
    const int64_t days = (int64_t)era * 146097 + doe - 719468;
    return days * 86400 + hh * 3600 + mi * 60 + ss;
}
