# Module ESP32-C5 — collecte Wi-Fi, BLE et GNSS par 4G, avec serveur de commande

Boîtier autonome qui capture périodiquement son environnement radio et sa position, puis les
exfiltre par 4G vers un serveur de commande et contrôle (C2) ; il n'est jamais joignable depuis
Internet.

**Cadre d'usage.** Projet de laboratoire : le module ne doit être utilisé que sur du matériel et
des réseaux dont vous êtes propriétaire ou pour lesquels vous disposez d'une autorisation écrite
(TP, lab, engagement encadré). Aucune fonctionnalité d'émission offensive n'est utilisée hors de
ce cadre ; voir les réserves dans `docs/TODO.md`.

## Architecture

```
  ┌───────────────────────┐   UART1 115 200, CMUX + PPP   ┌───────────────────┐
  │      ESP32-C5         │   GPIO4/GPIO5, sans RTS/CTS   │  A7670E / A7670X  │
  │      N16R8            │◄─────────────────────────────►│  4G Cat-1, GNSS   │
  └──────────┬────────────┘                               └─────────┬─────────┘
             │ Wi-Fi 2,4/5 GHz, BLE (NimBLE), GNSS                 │ 4G
             ▼                                                     ▼
      environnement radio                                  Internet, IP privée
      (points d'accès, téléphones,                        (NAT de l'opérateur : CGNAT)
       satellite)                                                │
                                                        connexions sortantes seulement
                                                                  ▼
                                                         ┌──────────────────┐
                                                         │ Mosquitto        │ 1883 (clair)
                                                         │ auth + ACL       │ 8883 (TLS)
                                                         └────────┬─────────┘
                                                                  │ topics ecole/<id>/…
                                                                  ▼
                                                         ┌──────────────────┐
                                                         │ serveur C2       │  FastAPI
                                                         │ SQLite + static/ │  127.0.0.1:8000
                                                         └────────┬─────────┘
                                                                  │ tunnel SSH
                                                                  ▼
                                                            opérateur (navigateur)
```

La session (position, scan Wi-Fi, scan BLE) est produite par la carte, mise en file hors ligne
si besoin, puis publiée en WiGLE CSV 1.6 et en résumé JSON. Le C2 envoie les commandes `scan`,
`interval`, `config`, `status`, `evil`, `deauth`, `pmkid`, `handshake`, `wps`, `pause`, `resume`,
`sta` et `lan` (liste `ALLOWED_CMDS` de `server/web/app.py`) ; le firmware accepte en plus `ota`,
non exposée par l'API. **Le module initie tout** : PPP, MQTT et publications ; son adresse 4G est
privée (CGNAT), aucune connexion entrante n'est possible, et les commandes arrivent par
l'abonnement MQTT du module, pas par un port ouvert.

## Matériel et versions

| Élément | Valeur utilisée |
| --- | --- |
| Module | ESP32-C5-WROOM-1 **N16R8** : 16 Mo de Flash, 8 Mo de PSRAM (PSRAM active) |
| Puissance radio | Wi-Fi 2,4 et 5 GHz, BLE 5 (NimBLE), C5 révision v1.0 |
| Modem | SIMCom **A7670E / A7670X** (série A76xx, 4G Cat-1, GNSS), piloté en AT |
| Liaison modem | UART1, 115 200 bauds, GPIO4/GPIO5, **sans RTS/CTS** ; alimentation par la broche PWR du HAT sur GPIO2 |
| SDK | **ESP-IDF v6.3** (`v6.3-dev-132-gad20ded62a2`, branche master) |
| Composants gérés | `esp_modem` **2.1.0**, `mqtt` 1.1.0, `cjson` 1.7.19~2 (figés dans `projet_esp32c5/dependencies.lock`) |
| Serveur | Mosquitto 2, FastAPI + paho-mqtt + SQLite, front en modules ES sans bundler |

## Démarrage rapide

### 1. Firmware

Dans un shell où `export.sh` d'ESP-IDF v6.3 a été sourcé :

```bash
cd projet_esp32c5
cp components/core/include/secrets.h.example components/core/include/secrets.h   # PIN SIM
# les identifiants MQTT (MQTT_USER / MQTT_PASS) sont ajoutés par server/setup.sh
idf.py -B build-verify-release -D SDKCONFIG=build-verify-release/sdkconfig \
       -D SDKCONFIG_DEFAULTS="sdkconfig.defaults;sdkconfig.release" build
idf.py -B build-verify-release -D SDKCONFIG=build-verify-release/sdkconfig \
       -D SDKCONFIG_DEFAULTS="sdkconfig.defaults;sdkconfig.release" flash monitor
```

`esp-build` (release par défaut, `esp-build debug` pour la configuration debug) exécute la même
commande de build et construit dans `build-verify-release/` ou `build-verify-debug/` ; cet
utilitaire est propre au poste de développement et n'est pas versionné. Les commandes `deauth` et
`handshake` supposent en plus le contournement du filtre de trames brutes d'ESP-IDF, à appliquer
une fois par installation d'ESP-IDF, dans l'environnement ESP-IDF, puis à recompiler :

```bash
python3 tools/patch_deauth.py          # --restore pour revenir à la bibliothèque d'origine
```

Les réglages vivent dans `components/core/include/app_config.h` ; les tables de partitions et les
options de build sont décrites dans `docs/cahier-des-charges.md`.

### 2. Serveur en local

```bash
cd server
nix-shell                  # fournit mosquitto_passwd, openssl, Python du serveur
./setup.sh                 # comptes MQTT + compte du site + PKI TLS, écrit les identifiants dans secrets.h
./run-local.sh             # Mosquitto + site sur http://localhost:8000
python tools/fake_device.py    # autre terminal (nix-shell) : faux module, sans la carte
```

`setup.sh` est idempotent : relancé, il ne retouche pas les comptes ni les mots de passe déjà
distribués et ne complète que la PKI manquante.

### 3. Déploiement sur le VPS

```bash
cd server
./setup.sh                             # si ce n'est pas déjà fait (dans nix-shell)
./deploy.sh [clé_ssh] [utilisateur@hôte] [dossier_distant]
# sur le VPS, dans le dossier distant ($REMOTE_PATH de deploy.sh) :
tar -xzf wardrive-server.tar.gz
bash remote-setup.sh                   # Docker et sudo requis
```

Le site écoute sur `127.0.0.1:8000` ; il se consulte depuis le poste par un tunnel SSH
(`ssh -N -L 8000:127.0.0.1:8000 …`). Le broker expose 1883 en clair (démonstration) et 8883 en
TLS ; le firmware livré se connecte en clair sur 1883 tant que `CONFIG_APP_MQTT_TLS` n'est pas
activé. `remote-setup.sh` ne recrée le conteneur du broker (`wardrive-mosquitto`) que si sa
configuration, ses comptes/ACL ou ses certificats changent ; le site tourne dans `wardrive-web`.

## État réel des fonctionnalités

Les preuves et les valeurs mesurées sont dans `docs/journal.md`. « Testé » signifie exécuté sur
la carte avec un résultat consigné.

| Fonctionnalité | État | Remarque |
| --- | --- | --- |
| Liaison 4G : UART, esp_modem, CMUX, PPP, AT partagé | Implémenté et testé | IP en 2,5 s ; reconnexion et cycle d'alimentation validés (F3, F4, F5) |
| Position GNSS | Implémenté et testé | premier fix à froid en 51 s, 21 satellites, HDOP 1,5 à 2,8 (F7) |
| Scan Wi-Fi 2,4 et 5 GHz | Implémenté et testé | 38 à 51 réseaux par scan, export WiGLE complet (F8) ; comparaison avec un analyseur de téléphone à faire |
| Scan BLE (observateur) | Implémenté et testé | 50 à 63 appareils par scan de 10 s (F9) ; scans passif et Coded à rejouer |
| Détection BLE passive (skimmers, AirTag, trackers connus) | Implémenté, non testé | classification des annonces déjà captées, aucune émission |
| Session périodique | Implémenté et testé | 20 à 30 s par session, intervalle 0 ou 60–3600 s (F10) |
| MQTT : présence, LWT, commandes | Implémenté, testé partiellement | connexion et `online` reçus (F11) ; LWT `offline` non provoqué |
| Export WiGLE et file hors ligne | Implémenté, testé partiellement | 102 lignes en 3 messages (F12) ; reprise après coupure réseau non testée |
| Commandes distantes et réglages persistants | Implémenté, testé partiellement | `status` validé (F13) ; `scan`, `interval` et persistance NVS à rejouer |
| Supervision (RAM, santé, watchdog, relance MQTT) | Implémenté, testé partiellement | mesures RAM et réponse `status` validées (F14) ; ligne de santé, tests watchdog et endurance 24 h reportés |
| Evil Twin (portail captif) | Implémenté, non testé | SoftAP ouvert, DNS captif, page factice ; **aucun NAT** ; recette F15-T3/T4/T6 à exécuter |
| Deauth (lab) | Implémenté, non testé | rafales 0xC0/0xA0 bornées ; dépend de `tools/patch_deauth.py` ; F15-T11 à exécuter |
| Capture PMKID (`WPA*01*`) | Implémenté, test négatif terrain | échec propre après 15 s et aucune deauth sur l'AP de test ; **capture positive non démontrée** (l'AP n'annonce pas le KDE PMKID attendu) |
| Capture Handshake (`WPA*02*`) | Implémenté, capture obtenue | artefact `WPA*02*` capturé et affiché sur l'AP de test ; **validation `hashcat -m 22000` à consigner** |
| WPS passif | Implémenté, non testé | lecture de l'IE 221 (fabricant, modèle, verrouillage), aucune émission, aucune association |
| Inventaire LAN en mode STA | Implémenté, non testé | ARP borné à /24 et sondage TCP, seul un résumé JSON remonte |
| TLS MQTT | Codé, non déployé | `CONFIG_APP_MQTT_TLS` et listener 8883 déclarés ; désactivé par défaut, le firmware parle en clair sur 1883 |
| OTA par 4G | Codé, non déployé | partitions dual OTA et commande `ota` côté firmware, absente de `ALLOWED_CMDS` ; **aucun hôte d'artefact** (`OTA_URL_HOST` vaut `ota.redteam.example`) |
| HMAC des commandes C2 | Codé, non déployé | branche `feat/p3-cmd-hmac`, **non fusionnée** dans le tronc |
| Tunnel NAT 4G | Écarté | prototype testé puis retiré : trafic chiffré de bout en bout, conflit avec le portail captif, débit UART insuffisant |

Les deux captures WPA2 sont des travaux séparés, sans commande unifiée ni repli de l'un vers
l'autre ; leur recette détaillée est dans `docs/TODO.md` et `docs/journal.md`.

## Structure du dépôt

```
.
├─ README.md                  ce document
├─ docs/                      cahier des charges (F0–F15), journal de tests, décisions et TODO
├─ projet_esp32c5/            firmware ESP-IDF
│  ├─ main/                   démarrage, supervision, état applicatif
│  ├─ components/             core, cellular, gps, scanners, session, cloud, control
│  ├─ cmake/warnings.cmake    -Werror et options strictes du projet
│  ├─ sdkconfig.defaults      socle debug/release (connectivité, tampons en PSRAM)
│  ├─ partitions.csv          16 Mo : otadata, ota_0/ota_1, coredump
│  └─ tools/                  analyse_log.py, patch_deauth.py
└─ server/                    broker MQTT et serveur C2
   ├─ mqtt/                   mosquitto.conf, ACL
   ├─ web/                    FastAPI, pont MQTT, SQLite, front statique
   ├─ tools/fake_device.py    faux module pour tester sans la carte
   └─ setup.sh, run-local.sh, deploy.sh, remote-setup.sh, shell.nix
```

## Limites connues

- **Liaison série 115 200 bauds sans RTS/CTS** : environ 11 Ko/s théoriques, ~10 Ko/s utiles,
  partagés entre PPP, commandes AT (GNSS, signal) et MQTT. Suffisant pour le C2 et l'export WiGLE,
  pas pour relayer ou tunneler du trafic.
- **CGNAT** : l'adresse 4G est privée, le module n'est pas joignable ; tout passe par des
  connexions sortantes et par l'abonnement MQTT.
- **PMKID dépendant de l'AP** : la capture n'aboutit que si l'AP annonce le KDE PMKID `00:0F:AC`
  type 4 dans son M1 ; Hostapd 2.11 en `wpa_key_mgmt=WPA-PSK` ne le fait pas.
- **Une seule radio Wi-Fi** : l'arbitre (`control/radio.c`) sérialise les scans et les travaux
  radio, un seul à la fois, et une session enchaîne le scan Wi-Fi puis le scan BLE. La 4G, sur
  l'UART, reste indépendante.
- **PSRAM non chiffrée** sur le C5 révision v1.0 : aucune donnée sensible n'y est stockée
  durablement (les tampons TLS y passent, pas les secrets persistants) ; les secrets restent dans
  `secrets.h` et `server/secrets.env`, hors dépôt.
- **Deauth/Handshake** : l'émission de trames brutes exige de patcher la bibliothèque Wi-Fi
  d'ESP-IDF (`tools/patch_deauth.py`), à refaire après chaque réinstallation d'ESP-IDF.

## Documentation

- `docs/cahier-des-charges.md` — exigences F0 à F15, tests d'acceptation, configuration de build.
- `docs/journal.md` — mesures et relevés de tests (RAM, durées), incidents et corrections.
- `docs/TODO.md` — reste à faire, décisions ouvertes et perspectives V2.
- `server/README.md` — topics MQTT, commandes du C2, TLS, exploitation du VPS.

Aucun secret n'est versionné : identifiants du broker, PIN SIM, mots de passe et clés privées
vivent dans `secrets.h` (firmware) ou `server/secrets.env` et `server/pki/` (serveur), tous ignorés
par git.
