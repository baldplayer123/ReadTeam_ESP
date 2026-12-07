#pragma once
// F12 : format WiGLE CSV 1.6. Fonctions pures (aucun accès au réseau ni à l'heure système).
#include <stddef.h>
#include <stdint.h>
#include "session_types.h"

// Fixe les deux lignes d'en-tête (pré-en-tête WigleWifi-1.6 + noms de colonnes), copiées en tête
// de chaque message. La chaîne doit rester valide (pas de copie).
void wigle_init(const char *hdr);

// Fréquence centrale (MHz) d'une voie : 2,4 GHz 2407 + 5 × voie (2484 pour 14), 5 GHz 5000 + 5 × voie.
int wigle_freq_mhz(uint8_t ch);

// Copie s dans b (n octets) en champ CSV : entre guillemets s'il contient une virgule ou un guillemet
// (guillemets doublés), caractères de contrôle remplacés par '?'. Tronqué si b est trop petit.
void wigle_csv_str(char *b, size_t n, const char *s);

// Une ligne terminée par '\n' ; renvoie sa longueur, ou -1 si aucune position valide ou heure inconnue.
int wigle_wifi_row(char *b, size_t n, const scan_session_t *s, const wifi_obs_t *o);
int wigle_ble_row(char *b, size_t n, const scan_session_t *s, const ble_obs_t *o);

// Remplit buf (len octets) avec un fichier WiGLE complet (en-têtes + lignes), à partir des curseurs
// *wi / *bi qu'il avance. Renvoie la longueur, ou 0 s'il ne reste aucune ligne à émettre.
// *skipped est augmenté du nombre d'observations écartées faute de position (F12-04).
int wigle_chunk(const scan_session_t *s, int *wi, int *bi, char *buf, size_t len, int *skipped);
