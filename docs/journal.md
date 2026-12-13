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

Broker : Mosquitto du dossier `server/` sur le VPS (port 1883, **sans TLS**, mot de passe + ACL par compte), tableau de bord local au VPS (tunnel SSH). esp-mqtt en PSRAM : pile de la tâche, tampons, outbox (`sdkconfig.defaults`) ; d'où l'interdiction d'écrire en flash/NVS dans le handler (sauvegarde de l'intervalle F13 à faire dans `scan_task`).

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

| Test | Résultat | Détail |
| --- | --- | --- |
| Build | OK | Sans avertissement ; selftests F1 à F12 OK (F12 : 192 lignes en 7 messages ≤ 4 096 o avec SSID et noms de longueur max) |
| F13-03 (premier démarrage) | OK | `aucun réglage sauvegardé : intervalle par défaut 300 s` |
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

## F15 — tunnel NAT 4G du portail `evil` (ajout lab, tests à exécuter)

La commande `evil` accepte maintenant `"nat": true|false` (case « Tunnel NAT 4G (lab) » de l'onglet
Commandes, `nat` absent ou faux par défaut). Avec `nat: true`, en plus du portail captif :

- `portal_nat_start()` (`components/control/portal.c`) active le NAPT lwIP sur le netif AP
  (`esp_netif_napt_enable()`), remet PPP comme route par défaut (le SoftAP ne doit pas la prendre)
  et fait annoncer par le DHCP du SoftAP un **DNS amont** joignable par le tunnel (option 6) :
  celui appris de PPP (F3/F4) s'il existe, sinon `PORTAL_NAT_DNS_FALLBACK` (1.1.1.1). Le DNS captif
  (192.168.4.1) reste en serveur secondaire : tunnel coupé, la page de connexion revient.
- `portal_nat_stop()` désactive le NAPT (`esp_netif_napt_disable()`), remet le DNS captif en
  principal et retire l'option 6 : le portail redevient un portail captif classique. Appelé avant
  `portal_http_stop()` à la fermeture du travail, y compris si l'activation a échoué à mi-chemin.
- Si le NAPT n'est pas compilé ou que le SoftAP n'a pas d'adresse, le travail continue en portail
  captif seul (log `tunnel NAT demandé mais non actif`) au lieu d'échouer.

`CONFIG_LWIP_IP_FORWARD=y` et `CONFIG_LWIP_IPV4_NAPT=y` dans `sdkconfig.defaults`, portmap
désactivée (`CONFIG_LWIP_IPV4_NAPT_PORTMAP=n`) : le tunnel n'en a pas besoin. La compression
d'en-tête TCP de PPP (VJ) est retirée (`CONFIG_LWIP_PPP_VJ_HEADER_COMPRESSION=n`) : ESP-IDF la
déconseille avec le NAPT, et le modem ne la négocie pas dans notre cas.

### Coût mémoire

| Élément | Coût | Où |
| --- | --- | --- |
| `LWIP_IP_FORWARD` | quelques centaines d'octets de code (chemin `ip4_forward`) | flash |
| `LWIP_IPV4_NAPT` | `ip4_napt.c` compilé (≈ 4 Ko de code) + champs `napt`/suivi des connexions | flash |
| Table NAPT (`IP_NAPT_MAX` = 512 entrées × 32 o) | ≈ 16 Ko, **alloués seulement à l'activation** et libérés par `ip_napt_disable()` | PSRAM en premier (`CONFIG_SPIRAM_TRY_ALLOCATE_WIFI_LWIP=y` via `mem_clib_calloc`), RAM interne en repli |
| Portmap (32 entrées × 16 o) | 0 (désactivée) | — |
| Contexte de travail `portal_arg` | 1 octet de plus (booléen `nat`) | RAM interne (file radio) |

Une fois le tunnel fermé, il ne reste rien : `ip_napt_deinit()` libère la table, et la RAM revient
à son niveau d'avant le travail (à confirmer par la mesure F15-T7). Le coût réel du NAPT pendant le
travail porte donc sur ~16 Ko de PSRAM **plus** les tampons TCP/UDP des connexions traduites
(`CONFIG_LWIP_MAX_ACTIVE_TCP`) et la file de réassemblage IP : un client qui télécharge sature vite
les 4 associations du SoftAP (`AP_MAX_CONN`) et la mémoire lwIP.

### Précautions (lab uniquement)

- Le SoftAP est **ouvert** : quiconque à portée peut utiliser la 4G du boîtier (forfait, traçabilité
  par l'opérateur) et voir la page de connexion factice. Ne l'activer que sur des réseaux et des
  appareils autorisés, et pour une durée bornée (`dur`, plafonnée par l'arbitre).
- Pas de traduction IPv6 : seul IPv4 passe par le tunnel ; les clients en double pile sortent en
  IPv4 via la 4G.
- Sans IP PPP (`PPP connecté` absent, modem éteint, couverture perdue), le NAT est actif mais rien
  ne sort : le DHCP annonce toujours 1.1.1.1, la résolution échoue, le DNS captif secondaire
  reprend la main. Vérifier l'état de la liaison (F4) avant de conclure à un problème de tunnel.
- Les baux DHCP déjà distribués ne changent pas : un client déjà associé garde le DNS captif
  jusqu'à reconnexion (ou expiration du bail).
- En mode tunnel, l'inactivité HTTP ne ferme plus le travail (l'activité des clients n'est pas
  visible du portail) : seule la durée demandée ou « Reprendre » l'arrête. Le tunnel reste donc
  ouvert jusqu'à l'échéance, même sans client.
- La 4G est partagée avec MQTT, la synchronisation NTP et les envois WiGLE : un client qui sature
  le lien retarde les acquittements et peut faire expirer les commandes du C2.
- Aucun `esp_wifi_set_mode()` n'est ajouté : le mode APSTA vient toujours de l'arbitre (`radio.c`).

| Test | Résultat | Détail |
| --- | --- | --- |
| Build debug + release | à faire | zéro avertissement ; vérifier `CONFIG_LWIP_IPV4_NAPT=y` dans `sdkconfig` |
| `evil` + `nat:true` + téléphone | à faire | IP par DHCP, `ping 8.8.8.8` et résolution DNS via la 4G, page toujours servie sur 192.168.4.1 |
| `evil` + `nat:false` | à faire | comportement inchangé : pas de sortie Internet, DNS captif seul |
| Fermeture (`dur` atteinte ou « Reprendre ») | à faire | logs `tunnel NAPT fermé`, NAPT désactivé, DNS captif rétabli, scan repris, RAM interne revenue |
| `nat:true` sans IP PPP | à faire | log `DNS de PPP inconnu, amont 1.1.1.1`, tunnel inopérant mais portail fonctionnel |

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
