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

## F2 — Mesure et affichage de la RAM (2026-12-07)

| Test | Résultat | Détail |
| --- | --- | --- |
| Builds | OK | Debug et release : zéro avertissement dans nos composants |
| F2-01 / F2-03 | OK | `[boot] RAM interne : libre 308231 o, min 275172 o, plus gros bloc 249844 o, frag 19 %` ; `PSRAM : libre 8386052 o, plus gros bloc 8257524 o` ; pas d'alerte (seuil 20480 o) |
| F2-02 | OK (partiel) | `pile main : 2920 o jamais utilisés` (pile de 3584 o) ; `scan_task` / `cloud_task` en F10 / F11 |
| F2-04 | OK | Tableau des tâches (main, IDLE, esp_timer) et temps CPU affichés |
| F2-T4 / F2-05 | OK | `E diag: heap_caps_malloc : allocation de 2097152 o impossible (caps 0x800)` puis `selftest F2-T4 OK` |
| F2-T2 / F2-06 | OK | Heap trace : `1024 bytes (@ 0x4085d0f4, Internal)` non libérés, `selftest F2-T2 OK` |
| F2-T1, F2-T3, F2-T5 | reporté | Nécessitent les sessions (F10) et une endurance de 2 h |

**À revoir plus tard.** Au démarrage, `esp_timer` apparaît à 88 % du temps CPU : mesure prise sur 3 s de démarrage seulement, à relire quand le système tourne depuis plusieurs minutes (F10 / F14).

## F3 — Liaison modem : UART, esp_modem, CMUX, PPP (2026-12-07)

Câblage : A7670E RX ← GPIO4, TX → GPIO5, sans RTS/CTS, UART1 115 200 bauds, APN `free`, DCE `ESP_MODEM_DCE_GENERIC`.

| Test | Résultat | Détail |
| --- | --- | --- |
| Builds | OK | Debug et release : zéro avertissement dans nos composants |
| F3-01 / F3-05 | OK | AT → PIN envoyé et accepté (1,3 s) → CSQ 24 (−65 dBm) → opérateur `20815` (Free), AcT 7 (LTE) → enregistré (domicile) → CMUX → `PPP connecté, IP 10.31.93.1, passerelle 10.64.64.64` ; **IP en 2 500 ms** |
| F3-02 | OK | `cellular_wait_ip()` rend la main sur l'événement `IP_EVENT_PPP_GOT_IP` |
| F3-T5 | OK | RAM interne libre 285 703 → 271 111 o (**≈ 14,6 Ko** pour la liaison) ; minimum 253 684 → 235 796 o ; PSRAM ≈ 7,5 Ko |
| F3-T1 | partiel | 1 démarrage sur 10 |
| F3-T2, F3-T3, F3-T4 | reporté | Signal + DNS en boucle, SIM absente / modem éteint, APN faux |
| Reflash sans couper le modem | ÉCHEC puis corrigé | Détection logicielle : mode 3 (`CMUX_MANUAL`) détecté, sortie OK et AT répond, mais le nouveau passage en CMUX échoue (`cellular_start(272): passage en CMUX`). Remplacé par un cycle d'alimentation via la broche PWR du HAT câblée sur GPIO2 (actif haut) + relecture de la SIM jusqu'à 15 s après le redémarrage du modem : **OK sur deux reflashs successifs** (≈ 16 s de plus au démarrage dans ce cas) |

**Mesures.** Pile de `main` : 7 132 o jamais utilisés sur 8 192 (≈ 1 Ko utilisé : réductible). Nouvelles tâches : `uart_task` (esp_modem, marge 3 200 o), `tcpip` (2 424 o), `sys_evt` (1 884 o). Le compteur CPU d'`esp_timer` reste figé à ≈ 1,18 s depuis le démarrage (88 % → 30 %) : artefact du démarrage, pas une charge réelle.

## F4 — Reconnexion et récupération du modem (2026-12-07)

| Test | Résultat | Détail |
| --- | --- | --- |
| Log noyé par esp_modem | corrigé | Modem débranché : ~100 W/s (`uart_terminal: Rx Break`, `CMUX: Restarting CMUX state machine`) ; ces deux TAGs passent en ERROR |
| F4-T2 (binaire sans le correctif PPP) | OK, détection lente | Alim du HAT coupée puis rétablie (le modem ne redémarre pas seul). `ppp: Connection timeout` / `PPP : erreur 9` à 93 s, mais `IP_EVENT_PPP_LOST_IP` seulement à 201 s : la supervision n'écoutait que ce dernier. Puis essai 1 : sortie de CMUX impossible (mode 2) → état esp_modem réinitialisé → `modem muet : redémarrage matériel 1/2` → PIN, CSQ 18 (−77 dBm), enregistré, CMUX → `IP de retour après 65 s et 1 essai` ; compteur : 2 redémarrages du modem |
| F4-T2 (avec le correctif) | OK | `erreur 9, liaison perdue` à 131 s → premier essai à 162 s → cycle PWR 1/2 (HAT encore débranché : `ESP_ERR_TIMEOUT`) → essai 2 à 218 s → cycle PWR 2/2 → PIN, CSQ 19 (−75 dBm), enregistré en 2 s, CMUX → `IP de retour après 107 s et 2 essai(s)` ; aucun redémarrage de l'ESP32 ; RAM interne minimum inchangé (235 656 o) |
| F4-05 | OK | Modem éteint ou resté en CMUX au démarrage : cycle PWR dans `cellular_start()` (validé en F3) |
| F4-T1 / F4-T5 | à faire | Perte de couverture modem allumé (boîte métallique) : branche « pas de couverture : on attend » puis relance CMUX + PPP ; à noter : le modem peut répondre lui-même aux échos LCP sans réseau, la panne silencieuse sera détectée par MQTT (F11) |

## F5 — Commandes AT partagées et qualité du signal (2026-12-07)

| Test | Résultat | Détail |
| --- | --- | --- |
| Builds | OK | Debug et release : zéro avertissement ; aucun `esp_modem_*` hors du composant `cellular` |
| F5-T4 | OK | `selftest F5-T4 OK : csq_to_dbm 0/15/31/99 -> -113/-83/-51/0` |
| F5-04 | OK | `signal -67 dBm (cellular_get_signal_dbm)` |
| F5-T1 | OK (30 s) | Deux tâches `AT+CSQ` / `AT+CEREG?` : 1 488 et 1 487 réponses en 30 s, **0 croisée**, 0 délai dépassé, 0 ERROR, IP conservée ; durée raccourcie (5 min prévues) |
| F5-T2, F5-T3 | reporté | `AT+COPS=?` 1 s ; appel pendant une récupération |

RAM : avec les deux tâches de test (2 × 3 Ko de pile), RAM interne libre 264 411 o, minimum 232 032 o.

## F6 — Heure système (2026-12-07)

| Test | Résultat | Détail |
| --- | --- | --- |
| Builds | OK | Debug et release : zéro avertissement |
| F6-T4 | ÉCHEC puis OK | `80/01/06` (horloge modem non réglée) accepté comme 2080 ; années limitées à 2025..2069 ; relancé : OK (+04, −08, année 80, ERROR) |
| F6-T1 / F6-01 | OK | `SNTP démarré (pool.ntp.org)` à 29,67 s → `heure réglée (SNTP) : 2026-12-07 17:09:59 UTC` à 30,51 s (0,84 s après le démarrage de SNTP) ; cohérent avec l'heure du PC |
| F6-T2 (serveur SNTP inexistant → repli modem) | reporté | |
| F6-T3 (session avant l'IP : t = 0) | en F10 | |

## F7 — Position GNSS (2026-12-07)

Sonde des commandes (firmware modem `A011B05A7670M7_F`) : `AT+CGNSSPWR?` → `+CGNSSPWR: 0,0,1,0` ; `AT+CGNSSPWR=1` → OK (`1,0,1,0` après 5 s) ; `AT+CGPS?` → ERROR (commande SIM7600) ; `AT+CGNSSINFO` et `AT+CGPSINFO` → ERROR pendant ~5 s après l'allumage, puis `,,,,,,,,` sans fix. Retenu : allumage `AT+CGNSSPWR=1`, lecture `AT+CGNSSINFO` (satellites + HDOP, comme dans le projet précédent `redteam_esp`). Forme réelle avec fix : `+CGNSSINFO: 3,16,,05,00,<lat décimal>,N,<lon décimal>,E,…` (champ GLONASS vide).

| Test | Résultat | Détail |
| --- | --- | --- |
| Builds | OK | Debug et release : zéro avertissement |
| F7-T1 | OK | `gps_parse()` : CGPSINFO (cahier, S/W, sans fix, illisible, (0,0)), ERROR, CGNSSINFO (décimal, NMEA, sans fix, forme A7670E) |
| F7-T4 / F7-02 | OK | Intérieur, 17 lectures : `pas de fix en 10 s`, chaque lecture rend la main en 10 002 ms, IP jamais perdue |
| F7-T5 / F7-06 | OK | Antenne à la fenêtre, démarrage à froid : `premier fix 51 s après l'allumage du GNSS (80 s après le démarrage)`, 21 satellites, HDOP 1,5 à 2,8 |
| F7-T2 | OK (partiel) | Une lecture par seconde, chaque fois avec fix (15 ms) ; position cohérente avec le lieu réel (vérifiée sur carte) ; dérive de quelques dizaines de mètres près de la fenêtre |
| F7-T3 | partiel | Lectures chaque seconde pendant ~30 s avec PPP actif : aucune perte d'IP ; à refaire 10 min avec MQTT (F11) |

Pile de `gps_loop` (4 096 o) : 2 572 o jamais utilisés (avec `%f` dans les logs).

## F8 — Scan Wi-Fi (2026-12-07)

Aucun SSID ni BSSID relevé ici : ce sont des réseaux de particuliers.

| Test | Résultat | Détail |
| --- | --- | --- |
| Builds | OK | Debug et release : zéro avertissement |
| Selftest F8 | OK | Fusion par BSSID, plus faible ignoré, plus faible remplacé ; capacités WiGLE (7 modes, tampon trop petit, unicast absent) |
| F8-01 / F8-03 | OK | 38 à 51 réseaux par scan (≈ 2/3 en 2,4 GHz, 1/3 en 5 GHz, voies DFS 52–116 incluses) ; réseaux cachés marqués ; largeur 20 à 160 MHz, PHY b/g/n/a/ac/ax, WPS, pays |
| Capacités | corrigé | Format WiGLE `[WPA2-PSK-CCMP][WPS][ESS]` + chiffrement de groupe ; vu : WPA seul en TKIP, WPA/WPA2 CCMP+TKIP, WPA3-SAE, WPA2/WPA3. Box WPA2/WPA3 dont le pilote ne lit pas l'unicast (`NONE`) : repli sur le chiffrement de groupe |
| F8-T2 | mesuré | 2e passe active : 0 à 10 réseaux en plus (≈ 5 en moyenne, +12 %) pour 5,2 s ; passe passive : 5 à 9 en plus pour 8,5 s. `WIFI_SCAN_PASSES` = 2 gardé ; à arbitrer dans le budget de F10 |
| F8-T3 | OK | Passe active 5,1–5,3 s (< 8 s) ; passe passive 8,5 s ; scan de session (2 passes) ≈ 10,4 s, 13,7 s avec la passe passive |
| F8-T4 | en cours | 18 scans sans erreur (1er essai), puis 10 ; bilan final à relever |
| F8-T1 | à faire | Comparaison avec un analyseur Wi-Fi de téléphone |
| F8-04 / F8-T7 | OK | Stockage RAM, aucun `esp_wifi_connect()` |

**RAM interne (minimum).** 232 104 o avant le Wi-Fi → 113 840 o avec les réglages par défaut (≈ 120 Ko). Réglages ajoutés (`sdkconfig.defaults`) : pas d'optimisation IRAM ni d'AMPDU, 4 tampons RX statiques, sans WPA-Enterprise, tampons Wi-Fi/lwIP en PSRAM (73 Ko déplacés) → **131 804 o**. Reste ≈ 100 Ko : ≈ 55 Ko fixes à la compilation (le début du tas passe de 0x40815530 à 0x40823120 : code IRAM imposé par le pilote et la radio) et ≈ 45 Ko à l'initialisation. Budget à revoir avec BLE (F9) et TLS (F11).

## F9 — Scan BLE (2026-12-07)

Aucune adresse ni aucun nom d'appareil relevé ici : appareils de particuliers.

| Test | Résultat | Détail |
| --- | --- | --- |
| Builds | OK | Debug et release : zéro avertissement (en-têtes NimBLE compris) |
| Selftest F9 | OK | Décodage AD (nom complet prioritaire, Tx, apparence, fabricant, UUID16 y compris données de service), structure tronquée, nature d'adresse, table (doublon, ignoré, remplacé) |
| F9-01 / F9-02 / F9-04 | OK | Scan étendu actif 1M + Coded : 50 à 63 appareils par scan de 10 s, ~800 rapports ; surtout des adresses RPA à identifiant fabricant Apple ; 5 à 6 appareils nommés (dont un nom court) ; 0 à 2 annonces étendues ; aucune en Coded (aucun émetteur longue portée à proximité) |
| F9-03 / F9-05 | OK | Aucun doublon ; 0 rapport ignoré (`BLE_MAX` 128 jamais atteint) |
| F9-06 | OK | Chaque scan rend la main en 10 002–10 003 ms pour 10 000 demandés |
| F9-07 / F9-T5 | partiel | 5 cycles Wi-Fi puis BLE, 0 erreur ; minimum de RAM −3,5 Ko entre le 1er et le 5e cycle (allocations du premier passage) : à confirmer sur 50 cycles |
| F9-T1, F9-T2, F9-T3 | à faire | Téléphone avec nRF Connect ; 10 scans passifs contre 10 actifs ; émetteur Coded |

**RAM interne.** NimBLE réglé en observateur seul (ni central, ni périphérique, ni GATT, ni sécurité), allocations de l'hôte en PSRAM, mémoire réservée du contrôleur à 0, tampons ACL et blocs réduits.

| Étape | Libre | Minimum |
| --- | --- | --- |
| Avant le modem (F5, sans Wi-Fi ni BLE) | 285 627 o | 253 608 o |
| Avant le modem (F9) | 202 107 o | 170 088 o |
| Avant Wi-Fi | 191 975 o | 159 924 o |
| Après Wi-Fi | 142 251 o | 108 444 o |
| Après BLE | 107 875 o | 75 856 o |
| Après 5 cycles Wi-Fi + BLE | 103 483 o | 68 096 o (plus gros bloc 53 236 o, fragmentation 49 %) |

Coût fixe à la compilation (code IRAM et données imposés par les pilotes) : le début du tas passe de 0x40815530 (F7) à 0x40823120 avec le Wi-Fi (≈ 55 Ko) puis 0x40829810 avec le BLE (≈ 26 Ko). Coût à l'initialisation : Wi-Fi ≈ 50 Ko, BLE ≈ 34 Ko. Les réductions de tampons BLE n'ont fait gagner que ≈ 2,5 Ko (les blocs de l'hôte étaient déjà en PSRAM).

**Décision pour F11.** Il reste ≈ 68 Ko de minimum. Les tampons TLS (mbedTLS) iront en PSRAM (`CONFIG_MBEDTLS_EXTERNAL_MEM_ALLOC`) : l'avertissement d'ESP-IDF ne concerne que le chiffrement de la flash, qui n'est pas utilisé ici (la flash, qui contient les secrets, est de toute façon lisible par qui tient la carte). Pistes supplémentaires si besoin : pile de `main` (8 Ko, 1,1 Ko utilisés), arrêt du BLE hors des scans (gestionnaire de radio, F15).

Piles : `nimble_host` 4 184 o libres sur 5 120 ; `ble_ll_task` 3 508 sur 4 096 ; `wifi` 5 180 sur 6 656 ; `radio_loop` 2 832 sur 4 096.

## F10 — Session de scan (2026-12-07)

Provisoire : un seul emplacement de session en PSRAM (file réelle en F12) ; intervalle tiré d'`app_config.h` ou de `CONFIG_APP_SESSION_INTERVAL_S` (réglages en F13). Fréquence définitive : voir `docs/TODO.md`.

| Test | Résultat | Détail |
| --- | --- | --- |
| Builds | OK | Après ajout d'`esp_memory_utils.h` dans `cloud/queue.c` (déclaration implicite d'`esp_ptr_external_ram`) |
| F10-01 / F10-T1 | OK (partiel) | Intervalle 60 s : débuts à 33,1 s et 93,1 s (écart 60,0 s) ; à confirmer sur 1 h |
| F10-02 / F10-04 | OK | #1 à froid : `fix 011` (premier fix 21 s après l'allumage du GNSS, pendant le Wi-Fi), session poursuivie sans attendre la position |
| F10-T6 | mesuré | Session complète 20,5 s (GNSS chaud), 30,5 s (GNSS froid : 10 s d'attente de position 0), 23,8 s avec la passe passive ; budget de 60 s largement tenu |
| F10-T2 / F10-03 | OK | 3 sessions, RESET, la suivante porte le n° 4 |
| F10-T4 (pendant une session) | OK | Deux `session_request_now()` pendant la #4 → une seule session (#5) 20 ms après la fin de la #4 |
| F8-07 | OK | #5 (identifiant multiple de 5) : passe passive, +6 réseaux en 8,5 s |
| F10-T4 (pendant l'attente) | OK | Demande à 182 058 ms (intervalle 300 s, prochaine session prévue à 362 s) → `session demandée` à 182 058 ms (< 1 s) ; #6 en 20,5 s |
| F10-T5 / F10-06 | OK (refus) | 59 et 3601 refusés (W), 60 accepté à 232 058 ms ; session suivante attendue à ≈ 242 s (60 s après le début de la #6) : à confirmer |

Pile `scan_task` : 2 040 o jamais utilisés sur 4 096 (marge > 1 Ko : taille gardée). RAM interne minimum stable entre sessions (68 004 → 67 900 o).

## F11 — Connexion MQTT, présence et LWT (2026-12-07)

Broker : Mosquitto du dossier `server/` sur le VPS (port 1883, **sans TLS**, mot de passe + ACL par compte), tableau de bord local au VPS (tunnel SSH). L'option TLS (`CONFIG_APP_MQTT_TLS`, port 8883) est décrite dans la section « mqtt-tls » plus bas : elle n'est pas déployée à ce jour et le firmware livré reste en clair sur 1883. esp-mqtt en PSRAM : pile de la tâche, tampons, outbox (`sdkconfig.defaults`) ; d'où l'interdiction d'écrire en flash/NVS dans le handler (sauvegarde de l'intervalle F13 à faire dans `scan_task`).

| Test | Résultat | Détail |
| --- | --- | --- |
| Build | OK | Sans avertissement |
| F11-T1 / F11-02 | OK | `connecté au broker (n°1)` à 34,4 s après le démarrage ; `online` retenu reçu par `mosquitto_sub` (compte `server`) ; abonnement à `cmd` |
| F11-T4 | OK | `mosquitto_pub … cmd -m hello` → `reçu ecole/esp32c5-01/cmd : 5 o : hello`, sans caractère parasite |
| F11-T2 (LWT) | à faire | Alimentation coupée : `offline` attendu entre 60 et 120 s |
| F11-T3 | à faire | Antenne retirée 3 min : reconnexion et `online` < 60 s après le retour de l'IP |
| F11-05 | partiel | Chemin d'erreur non encore provoqué (mauvais mot de passe → code 5 attendu) |

**RAM interne.** Minimum après démarrage complet : 69 204 o (F10 : ≈ 68 000 o), puis 65 780 o après la première session (F10 : ≈ 67 900 o) : MQTT ne coûte pratiquement rien en RAM interne grâce à la PSRAM (seul le TCB de la tâche et les sockets lwIP restent en interne). À surveiller sur plusieurs sessions (le minimum doit se stabiliser). Pile `mqtt_task` : 5 056 o jamais utilisés sur 6 144 (en PSRAM).

## F12 — Export WiGLE CSV et file hors ligne (2026-12-07)

File de 30 sessions (+ 1 en écriture) en PSRAM dans `cloud/queue.c`, envoi par `cloud_task` (messages WiGLE ≤ 4 Ko, PUBACK attendu pour chacun, reprise par curseurs, résumé JSON en dernier). Réception : tableau de bord `server/` (doublons éliminés par adresse + heure).

| Test | Résultat | Détail |
| --- | --- | --- |
| Build | OK | Sans avertissement |
| F12-T1 à T3 (`selftest_f12`) | à confirmer | Ligne `selftest F12` hors de la capture |
| Envoi d'une session | OK | #33 : 40 Wi-Fi + 62 BLE = 102 lignes WiGLE en 3 messages, 0 sans position, 1 524 ms après la fin de la session ; reçue par le serveur |
| F12-T5 / F12-T7 | reporté | Antenne retirée (file, reprise au message N) : non fait, accepté pour l'instant |
| Réception serveur | OK | Toutes les sessions reçues par le tableau de bord ; export WiGLE CSV correct (vérifié par l'utilisateur) |
| Intervalle 20 s | refusé (normal) | `intervalle 20 s refusé (0 ou 60..3600)` : `CONFIG_APP_SESSION_INTERVAL_S` doit valoir 0 (continu) ou 60..3600 ; la valeur par défaut de 300 s est gardée |

**RAM interne.** Minimum au démarrage 64 284 o (F11 : 69 204 o), après la première session 60 868 o (F11 : 65 780 o) : ≈ 4,9 Ko de plus, soit la pile de `cloud_task` (4 Ko, en RAM interne) + TCB, mutex et cJSON. Le pool (≈ 335 Ko) et le tampon de message (4 Ko) sont en PSRAM. Piste si besoin : pile de `cloud_task` en PSRAM (`xTaskCreateWithCaps`), possible tant qu'elle n'écrit pas en flash.

Le « 1 redémarrage du modem » au démarrage est attendu après un reflash : l'ESP32 redémarre seule, le modem reste en CMUX/PPP et ne répond plus à `AT` ; `modem_sync()` le redémarre par sa broche PWR et le compte (F4-06).

## F13 — Commandes à distance et réglages persistants (2026-12-07)

Commandes `scan`, `interval`, `status` sur `ecole/<id>/cmd`, réponse sur `ack` ; intervalle sauvegardé en NVS par `scan_task`. Le serveur demande `status` à chaque `online` puis toutes les 60 s (fiche du module ; réponses automatiques masquées dans l'onglet Commandes).

**Relevé du 2026-12-14 (état actuel du code).** La liste des commandes s'est élargie depuis cette entrée : `config` (réglages de session `interval`, `wifi_passes`, `ble_ms`, `passive_only`, écrits en NVS dans le namespace `cfg` par `scan_task`, jamais depuis la tâche MQTT), puis les travaux `pmkid`, `handshake`, `deauth`, `evil`, `wps`, `lan`, `pause`, `resume`, `sta` et la commande `ota` (sections « F15 » et suivantes ci-dessous). Seul `status` est validé à ce jour ; `scan`, `interval`, `config` et la persistance en NVS restent à rejouer.

| Test | Résultat | Détail |
| --- | --- | --- |
| Build | OK | Sans avertissement ; selftests F1 à F12 OK (F12 : 192 lignes en 7 messages ≤ 4 096 o avec SSID et noms de longueur max) |
| F13-03 (premier démarrage) | OK | `aucun réglage sauvegardé : intervalle par défaut 300 s` (message d'origine ; le code actuel journalise `aucun réglage sauvegardé` puis `réglages : intervalle 300 s, 2 passe(s) Wi-Fi, BLE 10000 ms, actif`) |
| F13-T1 `status` | OK | Réponse avec `rid` recopié, `ok:true`, champs complets ; fiche du site remplie |
| F13-T1 `scan` / `interval` | reporté | |
| F13-T2 (JSON invalides, bornes) | reporté | |
| F13-T3 (intervalle après coupure) | reporté | |

`mqtt_conn` = 3 en 245 s : reconnexions dues au redéploiement du serveur, qui recréait le conteneur Mosquitto. `remote-setup.sh` ne recrée plus le broker que si `mosquitto.conf`, `acl` ou `passwd` ont changé.

## F14 — Supervision (2026-12-07)

| Test | Résultat | Détail |
| --- | --- | --- |
| Build | OK | Sans avertissement |
| F14-T3 `status` | OK | `rssi` -73 (cache, lu par la supervision), `fix_age_s` -1 avant le premier fix, `failed`, `mqtt_restarts` ; fiche du site complète |
| F14-03 (ligne de santé) | à confirmer | Première ligne `sup: santé` attendue 5 min après le démarrage |
| F14-T1, T2, T4, T5, T6, T7 | reporté | Watchdog, core dump, RAM critique, relance MQTT, endurance 24 h : plus tard (décision de l'utilisateur) |

Un core dump ancien est présent en flash (« Found core dump 11456 bytes ») : à lire avec `idf.py coredump-info` avant qu'un nouveau plantage ne l'écrase.

## F15 — Gestionnaire de radio et travaux (implémenté, tests à exécuter)

Mise en place le 2026-12-07 : l'arbitre (`components/control/radio.c`), les travaux
(`components/control/jobs.c` : `evil`, `deauth`, `pause`, `sta`) et le portail
(`components/control/portal.c` : SoftAP ouvert clonant un SSID, DNS captif, HTTP, page de connexion
factice). Ajouts : `cloud_publish_job_state()` (rapport sur `ack`), `radio_scan_gate()` en haut de la boucle de
`scan_task` et dans l'attente d'intervalle, commandes `deauth` / `evil` / `pause` / `resume` / `sta`, netifs
STA et AP créés une fois dans `radio_start()`.

**Aucun test F15-Tx n'a encore été exécuté** (build à faire côté développeur, aucun `idf.py` ici).

Build : le contrôle d'include d'IDF 6.x a révélé une dépendance manquante préexistante (`gps.c`
inclut `esp_timer.h` sans `esp_timer` dans son `CMakeLists`) ; corrigé par
`PRIV_REQUIRES esp_timer` dans `components/gps/CMakeLists.txt`. Rebuild nécessaire.

Revue de l'arbitre : la FIFO ne conservait auparavant que le pointeur `arg` vers un tampon statique
partagé par type de travail. Deux soumissions `evil`, `deauth` ou `sta` avant exécution pouvaient donc
faire utiliser au premier travail les paramètres du second. `radio_job_t` porte maintenant `arg_size` ;
`radio_submit()` copie les paramètres dans un emplacement aligné appartenant à la FIFO
(`RADIO_JOB_ARG_MAX` = 128 o), puis `radio_task` en prend une copie privée pendant l'exécution.
Les paramètres sont des variables locales dans `job_submit_*()` et des `_Static_assert` vérifient
leur taille. L'acquisition est aussi en échec fermé : si `scan_task` ne se gare pas dans le délai,
le travail est annulé avec `ESP_ERR_TIMEOUT`, sans appel à `esp_wifi_set_mode()` ; un refus du mode
Wi-Fi annule également le travail au lieu de l'exécuter dans un mauvais mode. Builds et tests à rejouer.

| Test | Résultat | Détail |
| --- | --- | --- |
| Build debug + release | à faire | zéro avertissement attendu ; vérifier `CONFIG_ESP_WIFI_SOFTAP_SUPPORT=y` |
| F15-T1 travail factice 5 s ×20 | à faire | `scan_task` se gare puis reprend, sessions continues |
| F15-T2 paramètres de scan après travail | à faire | mêmes passes / intervalle ; radio revenue en STA |
| F15-T3 `evil` + téléphone | à faire | SSID cloné visible, page captive, capture remontée |
| F15-T11 `deauth` | à faire | client de test déconnecté pendant les rafales ; travail borné (`DEAUTH_MAX_S`), scan repris, ack `job deauth` ; vérifier le compteur d'erreurs TX |
| F15-T4 `evil` dur 60 s sans activité | à faire | retour au scan ≈ 60 s après la dernière requête |
| F15-T5 `sta` bon / mauvais mot de passe | à faire | IP puis échec propre ; 4G et scan intacts |
| F15-T6 `evil` puis `pause` | à faire | sérialisation FIFO, jamais deux modes |
| F15-T7 20 cycles scan → travail → scan | à faire | minimum de RAM stable à 2 Ko près |
| F15-T8 `evil` pendant une session | à faire | le travail attend la fin de la session |
| F15-T9 `grep -rn esp_wifi_set_mode components/ main/` | à faire | `radio.c` + `scanners/wifi_scan.c` (init, avant l'arbitre) — seul écart assumé |
| F15-T12 deux travaux du même type, paramètres différents | à faire | soumettre coup sur coup deux `evil` (SSID A/B), deux `sta` ou deux `deauth` ; chaque travail utilise ses paramètres d'origine, dans l'ordre FIFO |
| F15-T13 dépassement de l'attente `SCAN_PARKED` | à faire | test instrumenté : empêcher `scan_task` de se garer pendant > `SESSION_MAX_MS + 5 s` en nourrissant le TWDT ; ack/log `ESP_ERR_TIMEOUT`, aucun changement de mode, scan ensuite récupéré |
| F15-T15 `handshake` | à faire | client de test reconnecté par les rafales ; ack `handshake` portant `WPA*02*…` ; validation Hashcat à faire séparément (voir la recette des captures WPA2) ; travail borné, scan repris |

Deauth : la bibliothèque WiFi d'ESP-IDF bloque les trames 0xC0 brutes (`wifi:unsupport frame type:
0xc0`). L'override au lien (symbole non weak + `--allow-multiple-definition`, puis `--wrap`) ne
suffit pas : les appels internes de la bibliothèque ne passent pas par le linker (la `.map` montrait
la définition de `libnet80211.a`). Méthode retenue, reprise de `l3tchupkt/esp32-deauth-bypass` :
`tools/patch_deauth.py` réécrit le prologue de `ieee80211_raw_frame_sanity_check()` dans
`ieee80211_output.o` de `libnet80211.a` (RISC-V : `li a0,0 ; ret`), avec sauvegarde `<lib>.orig`. Trames émises : deauth (0xC0, raison 7) et disassoc (0xA0, raison 8), broadcast + client optionnel (`sta`).
À lancer une fois par installation d'ESP-IDF, **dans l'environnement IDF** (le toolchain RISC-V y
est exécutable), puis rebuild.

Point d'attention : `esp_netif_create_default_wifi_sta()` / `wifi_ap()` sont appelés dans
`radio_start()`, donc après `esp_wifi_start()` ; si le démarrage du SoftAP échoue, vérifier que le
netif AP a bien été créé (log `netif AP non créé`).

Handshake (lab, ajouté après coup) : le travail `handshake` fixe le canal de la cible, active le
mode promiscuous filtré sur les trames data, envoie une rafale de deauth 0xC0 (même trame que le
travail `deauth`) et la réémet toutes les `HANDSHAKE_REBURST_MS` tant qu'aucun M1 n'a été vu. Le
callback retient l'ANonce et le Replay Counter du M1 de l'AP, puis le M2 d'un vrai client dont le
Replay Counter est identique (MIC et trame EAPOL complète, MIC remis à zéro dans la copie).
La paire est publiée sur `ack` au format Hashcat 22000
`WPA*02*<mic>*<bssid>*<sta>*<ssid>*<anonce>*<eapol>*00` par `cloud_publish_handshake()`.
Commande `handshake` (bssid, ssid, ch, dur ≤ `HANDSHAKE_MAX_S`), bouton « Handshake (lab) » dans
la fiche réseau, hash affiché (et copiable) dans la console de travail. Idem deauth :
`tools/patch_deauth.py` reste nécessaire pour que les rafales soient réellement émises. Build debug
et release OK sans avertissement (piles : `job_handshake` 112 o, callback 32 o) ; F15-T15 à exécuter.

## F15 — tunnel NAT 4G (évalué puis volontairement écarté)

Un prototype de passerelle SoftAP → 4G par NAPT lwIP (`CONFIG_LWIP_IP_FORWARD` + `CONFIG_LWIP_IPV4_NAPT`) a été implémenté et testé sur matériel réel, puis **volontairement retiré de l'interface et désactivé dans `sdkconfig.defaults`** pour trois raisons techniques :

1. **Contexte protocole en 2026 (HTTPS / HSTS / QUIC / DoH)** : le trafic web des smartphones et navigateurs modernes est quasi intégralement chiffré de bout en bout (TLS 1.3, HSTS préchargé, DNS-over-HTTPS, HTTP/3 QUIC). Relayer le trafic en NAT transparent n'apporte aucune visibilité utile sur les flux applicatifs et ne justifie pas la complexité ni l'exposition du forfait 4G.
2. **Conflit avec le portail captif automatique** : annoncer un DNS amont via DHCP empêche les sondes OS (`captive.apple.com`, `connectivitycheck.gstatic.com`) d'être résolues vers `192.168.4.1`, ce qui supprime l'ouverture automatique du portail captif sur smartphone.
3. **Contrainte matérielle UART 115200 bauds + CMUX sans RTS/CTS** : le lien série vers le modem A7670E plafonne à ~10 Ko/s utiles partagés entre PPP (données), AT (GNSS/RSSI) et le C2 MQTT. Les rafales d'un smartphone (2–5 Mo par page) saturent la liaison et dégradent la réactivité du C2.

Le mode retenu reste donc le **portail captif seul (`192.168.4.1`, DNS captif)**, léger, déterministe et sans impact sur la liaison 4G/MQTT. Les améliorations réseau découvertes lors de ces tests (tampons UART/DTE agrandis, `LWIP_TCPIP_CORE_LOCKING_INPUT`, LCP Echo 80 s et escalade `recovery.c` sur PPP bloqué) ont en revanche été conservées pour fiabiliser durablement la liaison 4G.

## F15 — recette des captures WPA2 séparées (PMKID et Handshake)

Recette ouverte : `pmkid` et `handshake` sont deux travaux autonomes, sans commande radio unifiée
et sans repli de l'un vers l'autre. Les deux lignes marquées « preuve terrain » ci-dessous sont les
relevés fournis, sans log joint dans le dépôt ; elles ne valent ni validation Hashcat ni recette
complète. Tout le reste reste à exécuter et à consigner avec son log.

| Test | Résultat | Détail |
| --- | --- | --- |
| Build debug + release | à faire | zéro avertissement ; vérifier `CONFIG_ESP_WIFI_SOFTAP_SUPPORT=y` pour les autres travaux |
| F15-T14 `pmkid` négatif sur TestLabAP | preuve terrain (test négatif), recette à compléter | association réussie jusqu'à `run` sur le BSSID et le canal attendus ; activation puis désactivation du sniffer ; `ESP_ERR_NOT_FOUND` après 15 s ; aucune Deauth ; aucun repli vers `handshake` ; restauration radio. Aucun hash `WPA*01*` produit. |
| F15-T14 échec PMKID → ni deauth ni travail `handshake` | preuve terrain (test négatif), recette à compléter | même essai : aucune trame 0xC0 et aucun ack `cmd:"handshake"` ; l'échec reste un ack `{"cmd":"pmkid","ok":false,"hc22000":""}` |
| F15-T14 `pmkid` positif + `hashcat -m 22000` | à faire | AP de laboratoire annonçant le KDE PMKID `00:0F:AC` type 4, ou Hostapd patché/recompilé pour WPA-PSK ; aucun résultat Hashcat fourni à ce jour |
| F15-T14 durée bornée et RAM après PMKID | à faire | `dur` ≤ 60 s (`PMKID_TIMEOUT_MAX_S`), minimum de RAM revenu après le travail |
| F15-T15 `handshake` capturé et affiché (TestLabAP) | preuve terrain (capture et affichage), recette à compléter | JobConsole : artefact `WPA*02*`, BSSID et client affichés, hash copiable. Ne vaut pas validation Hashcat. |
| F15-T15 travail `handshake` sans ack `pmkid` | à faire | vérifier qu'aucun ack `cmd:"pmkid"` n'est publié pendant ou après la capture handshake |
| F15-T15 `hashcat -m 22000` sur le WPA*02* | à faire | mot de passe de test connu ; à déclarer OK seulement avec la sortie Hashcat réelle |
| F15-T15 durée bornée, restauration radio et RAM | à faire | travail borné par `HANDSHAKE_MAX_S`, promiscuous coupé, MAC d'origine rendue, scan repris, RAM stable |
| Distinction avec l'ack `capture` du portail Evil Twin | à faire | un hash WPA (`WPA*01*`/`WPA*02*`) n'est jamais confondu avec `{"cmd":"capture","ssid":…,"user":…,"pass":…}` |

**Pourquoi le PMKID échoue sur TestLabAP.** TestLabAP utilise Hostapd 2.11 avec
`wpa_key_mgmt=WPA-PSK`. Dans la construction PTKSTART de Hostapd, l'ajout du KDE PMKID dans le M1
est prévu pour certains chemins IEEE802.1X/OWE/SAE, mais pas pour ce chemin WPA-PSK. Le M1 ne
contient donc pas le KDE constructeur `00:0F:AC` type 4 attendu (Key Data vide), et le timeout est
le comportement normal. `disable_pmksa_caching=0`, `okc=1` et `ieee80211w=0` ne corrigent pas ce
comportement : il n'existe pas de correction uniquement par `hostapd.conf`. Conserver TestLabAP pour
les tests Handshake et PMKID négatif ; pour un PMKID positif, utiliser un AP de laboratoire qui
annonce réellement ce KDE ou une variante de Hostapd patchée/recompilée pour WPA-PSK. Ne pas
modifier le firmware PMKID sur la seule base de ce timeout.

## Fusions récentes — état vérifié (2026-12-13 et 2026-12-14)

Synthèse des fonctions fusionnées dans `main` après les entrées F0 à F15 ci-dessus. Aucun test
terrain n'est consigné pour ces fonctions : chaque ligne de recette reste **à exécuter** et sera
cochée avec son log. Seuls les builds et les contrôles de syntaxe sont des résultats, relevés sur
l'arbre de travail du commit `352e654` au commit `9358724` inclus (dernier commit de code ; les
commits suivants ne touchent que la documentation). Ces résultats ne valent pas recette : le test
d'endurance 24 h (F14-T7), le PMKID positif, la validation `hashcat -m 22000` et les recettes
WPS/LAN restent **non validés**.

| Vérification | Résultat | Détail |
| --- | --- | --- |
| Build release (`-Werror`, sans TLS) | OK | `build-verify-release/projet_esp32c5.bin` : 1 588 336 o (0x183c70), plus petite partition d'application 3 Mo, 50 % libres |
| Build release avec `CONFIG_APP_MQTT_TLS=y` | OK | même arbre, option ajoutée pour l'essai : 1 588 528 o ; avertissement CMake attendu, `certs/ca.crt` absent (repli sur le bundle de CA d'ESP-IDF) |
| `node --check` (JS modifiés) | OK | `ui/dom.js`, `ui/jobConsole.js`, `networkDetail.js`, `views/commands.js`, `views/commands/shared.js` et les sept modules `views/commands/tabs/*.js` |
| `node --check` (commits `820b70a`, `9358724`) | OK | `static/app.js`, `ui/dom.js`, `views/device.js`, `views/map.js`, `views/networks.js`, `views/sessions.js`, `views/stats.js`, `views/commands/tabs/ble.js` |
| `python3 -m py_compile` (serveur) | OK | `server/web/app.py`, `bridge.py`, `db.py`, `wigle.py` |

### api-commands-guard — refus des cibles WPA2 non compatibles (2026-12-13, `89b0fbf`)

La vue Commandes classe l'AuthMode d'un réseau récent avant toute capture (`wpa2CaptureSupport()`
dans `ui/dom.js`) en trois états : `compatible` (WPA2-PSK, avec le drapeau `transition` quand
WPA2/WPA3 impose à la station de négocier WPA2-PSK), `incompatible` (WPA3-SAE seul, Enterprise
EAP/802.1X, OWE, WEP, WPA1, WAPI, DPP, réseau ouvert) ou `unknown` (AuthMode absent ou illisible).
Une cible `incompatible` est retirée de la liste des cibles proposées, un bandeau l'explique et les
deux boutons `pmkid` / `handshake` sont neutralisés (`disabled` + infobulle) : aucun appel API n'est
envoyé. Une cible manuelle absente des réseaux récents reste `unknown` et n'est jamais bloquée. Le
mode transition affiche l'exigence de négociation WPA2-PSK sans bloquer la capture.

| Test | Résultat | Détail |
| --- | --- | --- |
| `node --check` | OK | `ui/dom.js`, `networkDetail.js`, `views/commands.js` |
| Build release (`-Werror`) | OK | aucun fichier firmware touché (vue web seule) |
| Recette interface, cible WPA3-SAE ou réseau ouvert | à exécuter | boutons grisés, bandeau de refus, cible absente de la liste ; vérifier qu'aucune requête `/api/cmd` n'est émise |
| Recette interface, cible WPA2/WPA3 (transition) | à exécuter | bandeau de transition, boutons actifs, capture `pmkid` puis `handshake` toujours envoyée |
| Recette interface, cible manuelle (BSSID inconnu) | à exécuter | état « compatibilité à confirmer », boutons actifs, pas de blocage |

### hashcat-export — téléchargement d'un artefact `.22000` (2026-12-13, `996f24f`)

La console de travail (`ui/jobConsole.js`) ajoute un bouton « Télécharger » sur les artefacts dont
la valeur commence par `WPA*01*` (PMKID) ou `WPA*02*` (handshake). Le téléchargement produit un
`Blob` `text/plain` contenant exactement la ligne Hashcat 22000 suivie d'un retour à la ligne, sous
le nom `<cible>-<pmkid|handshake>.22000` : la cible (SSID ou BSSID) est normalisée (NFKD, tout
caractère hors `A-Za-z0-9_-` remplacé par un tiret, 40 caractères au plus, `capture` par défaut).
Le bouton passe en « Téléchargé » 1,3 s puis retrouve son libellé ; l'URL du `Blob` est révoquée
après 1 s. Aucun autre artefact (identifiants du portail, résumé `lan`, relevé `wps`) n'est
proposé au téléchargement.

| Test | Résultat | Détail |
| --- | --- | --- |
| `node --check` | OK | `ui/jobConsole.js` |
| Build release (`-Werror`) | OK | vue web seule, aucun changement firmware |
| Recette navigateur, hash `WPA*02*` présent | à exécuter | fichier `.22000` téléchargé, contenu identique au hash affiché (une ligne, retour à la ligne final) |
| Recette navigateur, hash `WPA*01*` présent | à exécuter | nom de fichier en `-pmkid.22000`, contenu inchangé |
| Recette navigateur, artefact non Hashcat | à exécuter | aucun bouton « Télécharger » |

### wps — travail passif d'analyse WPS (2026-12-13, `af68d07`)

Travail `wps` (bssid, `ch`, `dur` ≤ `WPS_MAX_S` = 60 s, 20 s par défaut) exécuté par l'arbitre
radio : fenêtre promiscuous limitée aux trames de gestion sur le canal ciblé, lecture des beacons et
réponses de sonde portant l'IE 221 (OUI `00:50:F2`, type 4), aucune émission, aucune association et
aucune écriture NVS. Attributs extraits : version (0x104A), état (0x1044), Selected Registrar
(0x1041), Device Password ID (0x1012), Config Methods (0x1008), AP Setup Locked (0x1057),
fabricant (0x1021), modèle (0x1023) et nom d'appareil (0x1011) ; le parseur retient la première
occurrence de chaque attribut et s'arrête proprement sur un IE tronqué. Relevé borné à
`WPS_AP_MAX` = 16 AP, l'AP ciblé classé en tête, publié sur `ack` (`cmd:"wps"`, `ok`, `bssid`,
`ch`, `dur`, `found`, `aps[]` avec `bssid`, `ch`, `rssi`, `ssid`, `version`, `state`,
`selected_registrar`, `dp_id`, `config_methods`, `manufacturer`, `model`, `device_name`, `locked`).
L'API valide le BSSID, le canal (1–196) et `dur` (1–60 s).

| Test | Résultat | Détail |
| --- | --- | --- |
| Build release (`-Werror`) | OK | `components/control/wps.c` et `jobs.c` compilés sans avertissement |
| Recette, AP WPS connu du laboratoire | à exécuter | ack `cmd:"wps"` avec `found` ≥ 1, champs fabricant/modèle/nom conformes à l'interface de l'AP |
| Recette, absence d'émission | à exécuter | aucune trame émise pendant la fenêtre (capture externe), aucune association, aucun échange NVS |
| Recette, bornage `dur` | à exécuter | `dur` > 60 s refusé par l'API ; fenêtre appliquée ≤ `WPS_MAX_S`, promiscuous coupé, canal et mode rendus |
| Recette, RAM après le travail | à exécuter | minimum de RAM interne revenu à sa valeur d'avant travail |

### lan — inventaire LAN local en mode STA (2026-12-13, `b4f31dd`)

Travail `lan` (ssid, pass, `dur` 10–120 s, 60 s par défaut) : association en `WIFI_STA_DEF` avec
attente du bail DHCP bornée à `LAN_TIMEOUT_S` = 30 s, puis découverte ARP plafonnée à un /24
(`LAN_PREFIX_MIN` = 24, deux passes, 8 requêtes par lot, 200 ms entre lots) et sondage TCP de
`22, 53, 80, 443, 445, 3389, 8080, 8443` (8 sockets simultanés, 300 ms par port et par socket).
Seuls `LAN_HOST_MAX` = 16 hôtes sont retenus. `PPP_DEF` reste la route par défaut pendant tout le
travail : le C2 MQTT continue de passer par la 4G et aucun trafic n'est relayé. Le résumé publié sur
`ack` (`cmd:"lan"`) porte l'IP, le masque, la passerelle, la durée, une liste d'hôtes (`ip`, `mac`,
`ports[]`) et un statut d'isolation déduit de la découverte (« passerelle seule répondante » =
AP isolation probable), soit quelques kilo-octets au plus.

| Test | Résultat | Détail |
| --- | --- | --- |
| Build release (`-Werror`) | OK | `components/control/jobs.c` compilé sans avertissement |
| Recette, réseau de laboratoire | à exécuter | bail obtenu, nombre d'hôtes plausibles, ports ouverts conformes aux services connus du réseau |
| Recette, AP isolation | à exécuter | comparaison avec un réseau sans isolation : statut « probable » seulement quand la passerelle est la seule répondante |
| Recette, continuité du C2 | à exécuter | MQTT et sessions de scan intacts pendant et après l'audit, route `PPP_DEF` rendue |
| Recette, bornage | à exécuter | `dur` hors 10–120 s refusé par l'API ; l'échéance radio du travail vaut `LAN_TIMEOUT_S` + `dur` + `LAN_MARGIN_S` (5 s), un dépassement étant traité par l'arbitre |

### ble-alerts — classification passive et alerte `ext` (2026-12-13, `f7dc2e1`)

La classification (`components/scanners/ble_match.c`) repose sur les annonces déjà captées par
`ble_adv_parse()` : Find My / AirTag (Company ID Apple `0x004C` avec UUID16 `0xFD6F`), trackers Tile
(`0xFEEC` et `0xFE9F`), SmartTag (`0xFD5A`) et TrackR (`0xFEA4`), tous classés `tag`, HID
(apparence `0x03C0`–`0x03C4` ou, en mode large, UUID16 `0x1812`), et skimmer (nom de module
d'usine listé ; en mode large s'ajoute le profil module générique : sans nom, connectable, adresse
statique, Company ID `0x02E5` et RSSI ≥ `BLE_ALERT_NEAR_DBM`). Le RSSI n'est jamais une preuve :
les autres conditions portent la décision et un skimmer reste une hypothèse (`"certain": false`).
Le résumé est publié une fois par session sur `ecole/<id>/ext` : `cmd:"ble_alerts"`, `mode`
(`strict` par défaut, `large`), `suspects`, compteurs par famille (`skimmer`, `airtag`, `tag`,
`hid`), et au plus trois exemples (`k`, `addr`, nom), message borné à `BLE_ALERT_MSG_MAX` = 512 o.
Les appareils déjà comptés sont mémorisés dans une table de 16 entrées pour ne pas être comptés
deux fois. Le selftest F9-11 couvre les cinq familles, une annonce neutre (RSSI seul), une annonce
tronquée et la remise à zéro du résumé.

| Test | Résultat | Détail |
| --- | --- | --- |
| Build release (`-Werror`) | OK | `components/scanners/ble_match.c` compilé sans avertissement |
| Recette, selftest F9-11 | à exécuter | ligne `selftest F9-11 OK` au démarrage (familles, neutre, tronquée, remise à zéro) |
| Recette, message `ext` | à exécuter | un seul message par session, champs et exemples conformes, taille ≤ 512 o |
| Recette, faux positifs en mode strict | à exécuter | lieu public : aucun `skimmer` remonté pour de simples écouteurs ou claviers nommés ; vérifier que les AirTag/Tile comptés ne sont pas des passages multiples du même appareil |
| Recette, mode large | à exécuter | comparer `strict` et `large` (`BLE_ALERT_STRICT`) sur la même session : le mode large doit ajouter des rappels sans introduire de certitude |

### mqtt-tls — MQTT chiffré, option et état de déploiement (2026-12-13, `17085b2`)

Option `CONFIG_APP_MQTT_TLS` (désactivée par défaut) : le client se connecte en
`mqtts://…:8883` au lieu de `mqtt://…:1883`. La CA du broker est embarquée dans l'image quand
`components/cloud/certs/ca.crt` existe (`EMBED_TXTFILES`, fichier produit par `server/setup.sh` et
hors dépôt) ; sans ce fichier, la compilation passe et le client retombe sur le bundle de CA
d'ESP-IDF avec un avertissement CMake et un log au démarrage. Les contextes et tampons mbedTLS
(≈ 16 Ko par session) sont alloués en PSRAM (`CONFIG_MBEDTLS_EXTERNAL_MEM_ALLOC=y`).
Côté serveur, `server/mqtt/mosquitto.conf` déclare deux listeners : 1883 en clair et 8883 en TLS
(`cafile`, `certfile`, `keyfile`, `tls_version tlsv1.2`).

État de déploiement : le listener 8883 n'est pas déployé ni joignable, aucun certificat
(`ca.crt`, `server.crt`, `server.key`) n'est présent dans l'arbre, et le firmware livré reste
compilé sans TLS. Aucune connexion TLS réelle n'a donc été observée à ce jour.

| Test | Résultat | Détail |
| --- | --- | --- |
| Build release (`-Werror`), TLS désactivé | OK | 1 588 336 o, aucune erreur |
| Build release (`-Werror`), `CONFIG_APP_MQTT_TLS=y` | OK | 1 588 528 o ; avertissement CMake « MQTT TLS activé sans certs/ca.crt » attendu |
| Recette, génération de la PKI et écoute 8883 | à exécuter | `server/setup.sh` produit `ca.crt`/`server.crt`/`server.key`, listener 8883 joignable, 1883 fermé depuis Internet |
| Recette, connexion chiffrée du module | à exécuter | `connecté au broker` avec `mqtts://…:8883`, certificat vérifié par la CA embarquée, `online` reçu côté serveur |
| Recette, RAM avec TLS | à exécuter | minimum de RAM interne après connexion TLS (tampons en PSRAM) comparé à la référence F11 (≈ 69 Ko au démarrage) |

### ota — double partition, rollback et commande (2026-12-13, `1db524a`)

`partitions.csv` passe en table dual OTA : `otadata` 8 Ko à 0x11000, `ota_0` 3 Mo à 0x20000,
`ota_1` 3 Mo à 0x320000, `coredump` 64 Ko à 0x620000, 9,8 Mo libres. Une OTA n'écrit que
l'application ; le passage depuis l'ancienne table `factory` demande un flash série. La commande
`ota` (firmware) accepte une URL `https://` dont l'hôte est exactement `OTA_URL_HOST`
(valeur de remplacement `ota.redteam.example`, à aligner sur le SAN du certificat), avec un chemin
absolu et sans identifiant, longueur ≤ `OTA_URL_MAX` = 192. Le téléchargement tourne dans une tâche
temporaire de 8 Ko en RAM interne (la PSRAM est inaccessible pendant une écriture Flash), avec un
timeout HTTP de 15 s, un tampon de 4 Ko et un redémarrage 2 s après l'ack. `ota_confirm_tick()`
confirme l'image après un démarrage sain et une connexion MQTT ; tant qu'elle n'est pas confirmée,
l'image reste `PENDING_VERIFY` et le bootloader revient à la précédente au redémarrage suivant
(`CONFIG_BOOTLOADER_APP_ROLLBACK_CONFIRM_BY_APP`). Conséquence assumée : sans 4G au démarrage,
l'image n'est pas confirmée.

État réel : la commande existe côté firmware mais n'est pas exposée par l'API (`ALLOWED_CMDS` de
`server/web/app.py` ne contient pas `ota`) et aucun hôte HTTPS ne distribue le binaire. Aucune mise
à jour n'a été téléchargée ni installée à ce jour.

| Test | Résultat | Détail |
| --- | --- | --- |
| Build release (`-Werror`) | OK | table dual OTA prise en compte ; binaire 1 588 336 o, 50 % de la partition 3 Mo libres |
| Contrôle de la table | OK | `partition_table.bin` généré avec `ota_0`/`ota_1`/`otadata` aux offsets de `partitions.csv` |
| Recette, hôte HTTPS et exposition API | à exécuter | héberger le binaire, remplacer `OTA_URL_HOST`, exposer `ota` dans l'API, vérifier le refus des URL hors hôte ou en clair |
| Recette, installation et rollback | à exécuter | `ota` avec une URL valide : ack, redémarrage, image confirmée après MQTT ; puis image volontairement cassée : retour automatique à l'image précédente |
| Recette, comportement sans 4G au démarrage | à exécuter | image non confirmée, remplacement au redémarrage suivant, `nvs` et `phy_init` conservés |

### recovery — diagnostic d'escalade 4G et back-off MQTT (2026-12-13, `c77dbf7`)

Réglages conservés après l'abandon du tunnel NAT : tampons UART/DTE agrandis (`MODEM_UART_RX_BUF`
8 192 o, `MODEM_UART_TX_BUF` et `MODEM_DTE_BUF` 4 096 o), écho LCP activé
(`CONFIG_LWIP_LCP_ECHOINTERVAL` = 20 s × `CONFIG_LWIP_LCP_MAXECHOFAILS` = 4, soit 80 s avant
de considérer la liaison morte) et escalade `recovery.c` : premier essai après `RECOVERY_FIRST_DELAY_S`
= 30 s sans IP, puis relances CMUX + PPP à délai croissant (10, 20, 40, 80, 160 s, plafond
`RECOVERY_BACKOFF_MAX_S` = 300 s), attente d'enregistrement 10 s, redémarrage matériel du modem
après 2 échecs SIM ou 3 échecs PPP (`RECOVERY_MAX_SIM_FAILS`, `RECOVERY_MAX_PPP_FAILS`), au plus
2 cycles sans effet avant `esp_restart()`. Les branches d'escalade (SIM pas prête, modem muet,
PPP bloqué, relance CMUX + PPP) produisent une ligne `diag …` (sans IP, essai, relances, CSQ,
enregistrement, RAM). Côté MQTT, l'échec de transport espace les tentatives
10 s → 30 s → 60 s et revient à 10 s dès une connexion réussie.

Mesures déjà consignées, antérieures à ce commit et non rejouées depuis : IP en 2 500 ms (F3),
IP de retour après 65 s et un essai, puis 107 s et deux essais (F4), RAM interne minimum
inchangée pendant la récupération (F4).

| Test | Résultat | Détail |
| --- | --- | --- |
| Build release (`-Werror`) | OK | `components/cellular/recovery.c` et `components/cloud/mqtt.c` compilés sans avertissement |
| Recette, ligne `diag` sur perte d'IP | à exécuter | ligne WARN avec sans IP, essai, relances, CSQ, enregistrement et RAM ; une seule ligne par décision |
| Recette, escalade PPP bloqué | à exécuter | blocage provoqué : relances à 30 s puis délais croissants, redémarrage matériel après 3 échecs, IP rendue |
| Recette, back-off MQTT pendant une panne | à exécuter | tentatives espacées 10/30/60 s pendant la coupure, retour à 10 s et `online` dès le retour de l'IP |
| Recette, écho LCP 80 s | à exécuter | coupure silencieuse de la liaison : détection au terme des 4 échecs d'écho, sans redémarrage de l'ESP32 |

### ui-tabs — découpage de la vue Commandes (2026-12-13 et 2026-12-14, `42b49de`, `08f745b`, `352e654`)

La vue `views/commands.js` est découpée en un contexte commun (`views/commands/shared.js`) et sept
modules montés à la demande (`views/commands/tabs/` : `pilotage`, `captures`, `evil`, `journal`,
`wps`, `lan`, `ble`). Les onglets `wps` et `lan`, d'abord réduits à un squelette, reçoivent leur
contenu dédié :
paramètres AP WPS (version, état, registrar, Device Password ID, Config Methods, fabricant, modèle,
verrouillage) et inventaire LAN (hôtes, ports ouverts, statut d'isolation). Le style des onglets est
ajouté dans `style.css`. Aucun changement firmware ; les commandes et les routes API sont
inchangées.

| Test | Résultat | Détail |
| --- | --- | --- |
| `node --check` | OK | `views/commands.js`, `views/commands/shared.js` et les sept modules d'onglet |
| Build release (`-Werror`) | OK | vue web seule, aucun changement firmware |
| Recette, non-régression des onglets | à exécuter | chaque onglet s'ouvre, les commandes (`config`, `status`, `pmkid`, `handshake`, `evil`, `wps`, `lan`) restent joignables et les identifiants de champs utilisés par les autres vues sont inchangés |
| Recette, rendu WPS et LAN | à exécuter | tableau WPS et tableau LAN affichés à partir d'un ack réel, valeurs absentes rendues sans erreur |

### ble-ext — onglet BLE et alertes `ext` côté serveur (2026-12-14, `820b70a`)

Le pont MQTT s'abonne à `ecole/<id>/ext` : un message `cmd:"ble_alerts"` (résumé publié une fois
par session par `components/scanners/ble_match.c`) est contrôlé (taille ≤ `EXT_MSG_MAX` = 4 096 o,
JSON objet, `cmd` attendu), puis conservé en mémoire bornée par module (`db.EXT_KEEP` = 50
dernières alertes, aucune table SQLite ni migration) et diffusé sur le flux SSE (`type:"ext"`). Un
message illisible est seulement journalisé (`alerte ext ignorée …`) : le flux des autres modules
continue. L'API expose `GET /api/ext` (`device` optionnel, `limit` de 1 à 50) pour reconstruire
l'onglet après un rechargement. Côté interface, l'onglet `ble` de la vue Commandes affiche ces
résumés (compteurs par famille, au plus trois exemples, RSSI en complément) et rappelle qu'un
skimmer reste une hypothèse (`certain:false`).

| Test | Résultat | Détail |
| --- | --- | --- |
| `node --check` | OK | `views/commands/tabs/ble.js` |
| `python3 -m py_compile` | OK | `server/web/app.py`, `bridge.py`, `db.py` |
| Recette, message `ext` de bout en bout | à exécuter | un résumé `ble_alerts` d'un module apparaît dans l'onglet BLE et dans `GET /api/ext`, et survit à un rechargement de la page |
| Recette, borne mémoire | à exécuter | 51 alertes envoyées : seules les 50 dernières sont conservées, `total`/`truncated` cohérents, aucune écriture SQLite |
| Recette, message invalide | à exécuter | JSON invalide, objet d'une autre commande et message > 4 096 o ignorés avec un log `alerte ext ignorée`, flux SSE des autres modules intact |

### ui-lecture — passe de lisibilité de l'interface C2 (2026-12-14, `9358724`)

`ui/dom.js` gagne des briques d'affichage réutilisables (`plural`, `countLabel`, `kpiTile`, `badge`,
`typeBadge`, `secBadge`, `dot`, `rssiCell`) ; celles qui insèrent du texte passent par `esc()`. Les
vues `device`, `map`, `networks`, `sessions`, `stats`, `app.js` et `style.css` sont réalignées sur ces
briques (tuiles KPI homogènes, badges de type et de sécurité, cellules de signal). Aucun changement
de commande, de route API ni de firmware.

| Test | Résultat | Détail |
| --- | --- | --- |
| `node --check` | OK | `static/app.js`, `ui/dom.js`, `views/device.js`, `views/map.js`, `views/networks.js`, `views/sessions.js`, `views/stats.js` |
| Recette, non-régression visuelle | à exécuter | chaque vue s'affiche sans erreur console, les valeurs absentes restent « — », aucun HTML non échappé (SSID, nom de réseau, nom BLE) |
| Recette, identifiants de champs | à exécuter | les vues Commandes et le détail réseau lisent toujours les mêmes champs de l'API (aucun renommage) |

### cmd-hmac — signature HMAC des commandes : prototype non retenu (2026-12-13 et 2026-12-14, branche `feat/p3-cmd-hmac`, `b08ed25`)

Un prototype de signature HMAC-SHA256 des commandes C2, avec anti-rejeu, a été développé sur la
branche `feat/p3-cmd-hmac` (commit `b08ed25`, 2026-12-13) : `CMD_HMAC_KEY` optionnelle dans
`secrets.h`, `seq` + `sig` en forme canonique (`cmd/v1`), refus d'un `seq` qui n'est pas strictement
croissant (namespace NVS `cmd`), mode legacy inchangé sans clé, plus des ajouts côté serveur dans
`server/setup.sh` et `server/web/bridge.py`.

**Décision : prototype non retenu et non fusionné.** La branche n'est pas dans `main` (vérifié :
`git merge-base --is-ancestor feat/p3-cmd-hmac main` est faux) et n'y sera pas intégrée : l'apport
est jugé insuffisant face au coût de migration (reprise de l'initialisation NVS et de
l'enregistrement du handler dans l'`app_main.c` actuel, reprise de `setup.sh` et `bridge.py`,
reflashage des modules) et face au maintien de deux modes de commande (non signé et signé). Rien
n'est donc implémenté dans le firmware livré : `ALLOWED_CMDS` de `server/web/app.py` ignore `seq`
et `sig`, et les commandes restent authentifiées par le compte MQTT (mot de passe + ACL). La
branche est conservée telle quelle, pour référence.

| Test | Résultat | Détail |
| --- | --- | --- |
| État dans `main` | non fusionné | aucune modification de la branche n'est présente dans `main` ; rien à tester côté firmware livré |
| Recette HMAC (signature, refus, anti-rejeu) | non exécutée | sans objet tant que la décision vaut ; les critères restent sur la branche et dans `docs/TODO.md`, dont la section « Signature HMAC des commandes — non fusionnée » décrit encore une reprise possible : cette entrée la clôt |

## Audit de cohérence des chiffres (2026-12-14)

Relecture de toutes les entrées ci-dessus : aucune mesure passée n'est supprimée ni modifiée, les
divergences sont signalées ici. Les noms de commandes cités (`scan`, `interval`, `config`, `status`,
`pmkid`, `handshake`, `deauth`, `evil`, `wps`, `lan`, `pause`, `resume`, `sta`, `ota`) correspondent
aux branches de `on_command()` dans `main/app_main.c` et aux `job_submit_*()` de
`components/control/jobs.c` ; les bornes citées (`PMKID_TIMEOUT_MAX_S`, `HANDSHAKE_MAX_S`,
`WPS_MAX_S`, `DEAUTH_MAX_S` = 60 s ; `LAN_TIMEOUT_S` = 30 s, `LAN_MARGIN_S` = 5 s,
`LAN_PREFIX_MIN` = 24, `LAN_HOST_MAX` = 16 ; `RECOVERY_MAX_PPP_FAILS` = 3,
`RECOVERY_MAX_SIM_FAILS` = 2 ; `MQTT_BACKOFF_*` = 10/30/60 s) sont conformes à
`components/core/include/app_config.h`. Seul `ota` n'est pas exposé par `ALLOWED_CMDS`, comme déjà
consigné dans la section « ota ».

| Point | Valeurs relevées | Statut |
| --- | --- | --- |
| RAM interne minimum après les réglages Wi-Fi | F8 : **131 804 o** ; F9 (ligne « Après Wi-Fi ») : **108 444 o** | **Contradiction** (≈ 23 Ko). Les deux mesures sont conservées : builds différents, et l'image de F9 embarque déjà le code NimBLE (coût fixe ≈ 26 Ko, cf. F9). À rejouer avant de citer une référence unique. |
| RAM interne minimum avant Wi-Fi | F8 : **232 104 o** ; F9 (ligne « Avant Wi-Fi ») : **159 924 o** | **Contradiction** (≈ 72 Ko), même cause présumée (code et tampons BLE liés dans l'image F9). Non tranchée. |
| RAM interne avant modem | F5 : libre **264 411 o**, minimum **232 032 o** ; F9 (ligne « Avant le modem (F5, sans Wi-Fi ni BLE) ») : libre **285 627 o**, minimum **253 608 o** | Écart ≈ 21 Ko : la ligne de F9 n'est pas la mesure de F5 mais un relevé sur l'image F9 (Wi-Fi et BLE liés, non initialisés). Le libellé de cette ligne est ambigu et ne doit pas servir de référence F5. |
| RAM interne après démarrage complet | F10 : minimum 68 004 o ; F11 : 69 204 o ; F12 : 64 284 o | Cohérent avec les explications données (MQTT en PSRAM, `cloud_task` en RAM interne). Le minimum remonte de 1,2 Ko en F11 puis redescend de 4,9 Ko en F12 : à surveiller, pas une contradiction. |
| Taille d'image | F0 : **195 856 o**, partition factory 3 Mo à 94 % libre ; builds récents : **1 588 336 o**, 50 % libres sur `ota_0` | Pas une contradiction : squelette sans Wi-Fi, BLE, MQTT ni TLS d'un côté, image complète sur table dual OTA de l'autre. Les deux chiffres ne sont pas comparables pour un budget. |
| PSRAM | F0 : 8 192 Ko ; F2 : libre **8 386 052 o** | Cohérent (8 Mio = 8 388 608 o). |
| Durées de session | F8 : scan 2 passes ≈ 10,4 s (13,7 s avec la passe passive) ; F10-T6 : session 20,5 s à chaud, 30,5 s à froid, 23,8 s avec la passe passive ; budget `SESSION_MAX_MS` = 60 s | Cohérent (Wi-Fi ≈ 10 s + BLE 10 s). |
| Endurance 24 h, PMKID positif, Hashcat, recettes WPS/LAN | F14-T7 : reporté ; F15-T14 positif : à faire ; `hashcat -m 22000` : à faire ; recettes WPS et LAN : à exécuter | **Non validés** : aucune entrée ne les déclare OK et aucune sortie d'outil n'est jointe au dépôt. |

