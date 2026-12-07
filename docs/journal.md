# Journal de bord — firmware ESP32-C5

Preuves des tests (annexe B du cahier) : date, commit, résultat, valeurs mesurées.

## Environnement

| Élément | Valeur |
| --- | --- |
| ESP-IDF | v6.3-dev-132-gad20ded62a2 (branche master) |
| Puce | ESP32-C5, révision v1.0 |
| Module | ESP32-C5-WROOM-1 N16R8 (Waveshare) : Flash 16 Mo, PSRAM 8 Mo |
| Modem | SIMCom A7670E / A7670X (variante exacte à relever) |
| Composants gérés | esp_modem 2.1.0, mqtt 1.1.0, cjson 1.7.19~2 (`dependencies.lock`) |

## F0 — Squelette du projet et build (2026-12-07)

| Test | Résultat | Détail |
| --- | --- | --- |
| C-T1 / F0-T1 | OK | Build debug et release : zéro avertissement dans `components/` et `main/` (seules des NOTE Kconfig Bluedroid internes à ESP-IDF) |
| F0-T2 | OK | Flash + moniteur (debug) : `I main: démarrage`, pas de boucle de redémarrage ; PSRAM 8192 Ko ajoutée au tas ; partition coredump trouvée @ 0x310000 (64 Ko) |
| F0-T3 | OK | `#include "gps.h"` dans `scanners` : `fatal error: gps.h: No such file or directory` |
| F0-T4 | OK | Référence mémoire (release), ci-dessous |

**Référence mémoire F0 (release, `idf.py size`)**

| Zone | Utilisé | Total |
| --- | --- | --- |
| Flash (.text + .rodata…) | 145 114 o | — |
| HP SRAM | 58 110 o (18,11 %) : .text 42 066, .data 8 740, .bss 7 304 | 320 928 o |
| LP SRAM | 24 o | 16 384 o |
| Image totale | 195 856 o (partition factory 3 Mo, 94 % libre) | |

Tas au démarrage (debug) : 297 Kio + 11 Kio de RAM interne, 15 Kio de RTCRAM, 8 Mio de PSRAM (32 Kio réservés en interne pour le DMA).

**Remarques relevées au démarrage**

- `W esp_psram` : sur le C5 rev v1.0, le contenu de la PSRAM n'est pas chiffré ; ne pas y mettre de données sensibles (pas de `CONFIG_MBEDTLS_EXTERNAL_MEM_ALLOC` pour TLS, à retenir en F11).
- `W spi_flash` : CPU à 240 MHz, limité à 80 MHz pendant une écriture Flash chiffrée (sans objet : pas de chiffrement Flash).
- Démarrage jusqu'à `app_main` : environ 3,2 s en debug (test de la PSRAM inclus).
