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

## F1 — Journalisation et identification du firmware (2026-12-07)

| Test | Résultat | Détail |
| --- | --- | --- |
| Builds | OK | Debug et release : zéro avertissement dans nos composants |
| Selftest F1-05 | OK | `selftest F1-05 OK : "W (3231) main: selftest F1-05 : ligne W de test"` |
| F1-01 (après flash) | OK | `diag: projet_esp32c5 6ef24b0-dirty (build Dec  7 2026 17:14:00), IDF v6.3-dev-132-gad20ded62a2` / `puce rév. v1.0, reset USB, démarrage n°2` |
| F1-T1 | non fait | Reporté (démarrage à froid POWERON non vérifié) |
| F1-T2 | non fait | Reporté : code prêt (`CONFIG_APP_F1_RESET_TEST`) |
| F1-T3 | non fait | Reporté : code prêt (`CONFIG_APP_LOG_DEBUG_TAGS`) |
| F1-T4 | OK | `grep -rn "printf(" components/ main/` : aucun printf (hors hook vsnprintf de F1-05) |

**Remarque environnement.** `nix-shell` définit `SOURCE_DATE_EPOCH=315532800` (1er janvier 1980), que GCC utilise pour `__DATE__` / `__TIME__` : date de build affichée « Jan 1 1980 ». Correction : `unset SOURCE_DATE_EPOCH` (à mettre dans le `shellHook`), puis supprimer `build-*/esp-idf/esp_app_format` pour forcer la recompilation.
