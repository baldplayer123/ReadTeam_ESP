#pragma once
// Décodage des réponses GNSS du modem (F7-04). Sans ESP-IDF : compilable et testable sur PC.
#include <stdbool.h>
#include "types.h"

// "+CGNSSINFO: ..." (A76xx : satellites, HDOP) ou "+CGPSINFO: ..." ; formats détaillés dans gps_parse.c.
// Retour : false = réponse illisible ; true = réponse comprise, p->valid dit s'il y a un fix.
// Sans fix (champs vides) : true et p->valid = false.
bool gps_parse(const char *resp, gps_position_t *p);
