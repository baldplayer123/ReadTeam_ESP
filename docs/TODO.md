# À faire / décisions en attente

## Décisions

- [x] **Fréquence des sessions (F10, à trancher plus tard selon le besoin).** Aujourd'hui : `SCAN_INTERVAL_S` = 300 s dans `app_config.h` (prévu pour un boîtier fixe) ; 60 s pendant le développement (`CONFIG_APP_SESSION_INTERVAL_S`). Pistes mesurées (F8, F9) :
  - mode continu (intervalle 0) : une session ≈ 21 s (Wi-Fi 2 passes ≈ 10,4 s + BLE 10 s), soit un scan Wi-Fi tous les ≈ 30 m à pied, ≈ 120 m à vélo, ≈ 300 m en voiture à 50 km/h ;
  - profil « véhicule » : 1 passe Wi-Fi (≈ 5 s ; la 2e n'apporte que ≈ 12 % de réseaux), BLE 5 s ou aucun, session ≈ 10 s ;
  - réglages modifiables à distance par MQTT (F13) : intervalle (0 ou 60..3600 s), nombre de passes Wi-Fi (1..3), durée BLE (0 ou 3000..20000 ms) et écoute passive (Wi-Fi + BLE) — commande `config`, présets « Fixe 300 s », « Mobile continu » et « Furtif passif » dans l'onglet Commandes ; persistants en NVS (`cfg`), relus au démarrage.
  - Reste à vérifier : remplissage de la file hors ligne (F12) et volume de données 4G en continu.

## F15 — à faire

- [ ] Build debug encore à faire (build release `-Werror` OK, voir le journal) puis tests F15-T1 à T9
      et T11 à T13 (critères dans `docs/journal.md`), notamment T12 (copie privée des paramètres
      FIFO) et T13 (annulation si le scan ne se gare pas).
- [ ] Portail `evil` en **réseau ouvert** : conserver une durée bornée ; les commandes
      `evil`/`deauth`/`pmkid`/`handshake`/`pause`/`resume`/`sta` restent réservées au C2 authentifié.
- [ ] Trancher la durée d'inactivité du portail (`MAINT_TIMEOUT_S`, 600 s) selon l'usage terrain.

### Captures WPA2 séparées : PMKID et Handshake

`pmkid` et `handshake` sont deux commandes autonomes, sans commande radio unifiée ni repli
automatique. Les résultats terrain de `docs/journal.md` (handshake TestLabAP affiché, PMKID négatif)
ne valent pas validation Hashcat ni recette complète.

**PMKID (`pmkid`, hash `WPA*01*`)**

- [ ] Vérifier qu'un échec PMKID ne déclenche **ni deauth ni travail `handshake`** : sur TestLabAP,
      `ESP_ERR_NOT_FOUND` après 15 s, aucune trame 0xC0 et aucun ack `cmd:"handshake"`.
- [ ] Vérifier qu'un travail `handshake` ne produit **aucun ack `cmd:"pmkid"`**.
- [ ] Vérifier la restauration radio après échec : promiscuous coupé, MAC d'origine rendue, retour
      en `WIFI_MODE_STA`, scan repris.
- [ ] Vérifier la durée bornée (`dur` ≤ 60 s, plafond `PMKID_TIMEOUT_MAX_S`) et la RAM après le travail.
- [ ] Capture PMKID **positive** (hash `WPA*01*` puis `hashcat -m 22000`) : non démontrée à ce jour.
      TestLabAP ne convient pas (Hostapd 2.11, `wpa_key_mgmt=WPA-PSK` : le M1 ne porte pas le KDE
      PMKID `00:0F:AC` type 4). Utiliser un AP de laboratoire qui annonce réellement ce KDE, ou une
      variante de Hostapd patchée/recompilée pour WPA-PSK. `disable_pmksa_caching=0`, `okc=1` et
      `ieee80211w=0` ne corrigent pas ce comportement : aucune correction uniquement par
      `hostapd.conf`.
- [ ] Ne pas modifier le firmware PMKID sur la seule base du timeout TestLabAP.

**Handshake (`handshake`, hash `WPA*02*`)**

- [ ] Vérifier que le travail ne produit **aucun ack `cmd:"pmkid"`** et n'effectue aucune association
      factice.
- [ ] Vérifier l'ack `cmd:"handshake"` (BSSID, SSID, `sta`, hash `WPA*02*…`) et l'affichage/copie du
      hash dans la JobConsole ; la capture réelle TestLabAP est déjà observée (journal), sans
      validation Hashcat.
- [ ] Vérifier qu'un échec Handshake ne produit pas d'ack `cmd:"pmkid"` et laisse seulement l'ack de
      fin `{"cmd":"job","job":"handshake","ok":false,…}`.
- [ ] Vérifier la durée bornée (`dur` ≤ 60 s, `HANDSHAKE_MAX_S`), la restauration radio et la RAM.
- [ ] Validation Hashcat (`hashcat -m 22000`, mot de passe connu) : **à faire**, aucun résultat fourni.

## Evil twin (lab)

- [ ] N'utiliser le travail `evil` que sur des réseaux et appareils autorisés (lab / engagement) ;
      la page factice remonte les identifiants en clair sur `ack` (stockés en SQLite côté C2).
- [ ] Décider si la capture doit être chiffrée/limitée côté serveur avant un usage hors lab.
- [ ] Même règle pour `handshake` : le hash `WPA*02*` publié sur `ack` permet un craquage hors
      ligne du mot de passe, il est stocké tel quel en SQLite.

## Implémenté, recette à exécuter

Fonctions fusionnées dans `main` (commits du 2026-12-13 et du 2026-12-14) : ce ne sont plus des
perspectives, le code existe et compile en `-Werror`. Seuls les essais terrain restent à faire et à
consigner dans `docs/journal.md` (sections « Fusions récentes »).

### WPS passif — commande `wps`

- [ ] Exécuter `wps` (bssid, `ch`, `dur` ≤ 60 s) sur un AP de laboratoire qui annonce l'IE WPS :
      vérifier `found`, fabricant, modèle, nom d'appareil, état et verrouillage AP Setup Locked dans
      l'onglet WPS, puis consigner le log.
- [ ] Vérifier l'absence d'émission (capture externe), l'absence d'association et l'absence d'écriture
      NVS pendant la fenêtre, puis le retour du canal, du mode et de la RAM.

### Inventaire LAN — commande `lan`

- [ ] Exécuter `lan` (ssid, pass, `dur` 10 à 120 s) sur un réseau autorisé : hôtes, ports ouverts
      (22, 53, 80, 443, 445, 3389, 8080, 8443) et statut d'isolation dans l'onglet LAN.
- [ ] Vérifier que `PPP_DEF` reste la route par défaut (MQTT et sessions intacts pendant l'audit) et
      que le résumé JSON reste de l'ordre de quelques kilo-octets.

### Détection BLE — publication `ext`

- [ ] Vérifier sur le terrain la classification Find My/AirTag, Tile, SmartTag, HID et skimmer en
      mode `strict`, puis comparer avec le mode large (`BLE_ALERT_STRICT=0`).
- [ ] Estimer les faux positifs en lieu public (trackers en passage, modules génériques) : un
      skimmer reste une hypothèse (`"certain": false`) et ne doit pas être présenté autrement.

### Double partition OTA — commande `ota`

- État : table `ota_0` / `ota_1` de 3 Mo avec `otadata` et rollback automatique ; commande `ota` du
  firmware qui n'accepte qu'une URL `https://` sur `OTA_URL_HOST` (valeur de remplacement
  `ota.redteam.example`). La commande existe côté firmware mais **n'est pas exposée par l'API**
  (`ALLOWED_CMDS` de `server/web/app.py`) et **aucun hôte HTTPS ne distribue le binaire** : aucune
  mise à jour n'a encore été installée.
- [ ] Héberger le binaire, fixer l'hôte et son certificat, exposer `ota` dans l'API avec les mêmes
      bornes que le firmware, puis tester une installation et un rollback (image cassée).
- [ ] Vérifier le comportement sans 4G au démarrage : image non confirmée, retour à l'image
      précédente au redémarrage suivant, `nvs` et `phy_init` conservés.

### MQTT TLS — `CONFIG_APP_MQTT_TLS` (port 8883)

- État : code compilable avec l'option (`mqtts://…:8883`, CA embarquée via
  `components/cloud/certs/ca.crt`, tampons mbedTLS en PSRAM) et deux listeners déclarés dans
  `server/mqtt/mosquitto.conf`. Le listener 8883 n'est **ni déployé ni joignable** : aucun certificat
  n'est présent dans l'arbre et le firmware livré reste compilé sans TLS.
- [ ] Lancer `server/setup.sh` sur le VPS, ouvrir 8883, fermer 1883 depuis Internet, puis compiler
      avec `CONFIG_APP_MQTT_TLS=y` et vérifier la connexion (CA embarquée, `online` côté serveur).
- [ ] Relever la RAM interne après une connexion TLS et comparer à la référence F11.

## Signature HMAC des commandes — non fusionnée

Développée sur la branche `feat/p3-cmd-hmac` (commit `b08ed25`), **non fusionnée** dans `main` : la
fusion entre en conflit sur `main/app_main.c` (enregistrement des commandes et initialisation NVS
réécrits depuis), ainsi que sur `server/setup.sh` et `server/web/bridge.py`. Le code prévoit
`CMD_HMAC_KEY` dans `secrets.h` : `seq` + `sig` (HMAC-SHA256 en forme canonique, `seq` issu du `rid`
SQLite et refusé s'il n'est pas strictement croissant), mode legacy inchangé sans clé.

Reste à faire : reporter l'initialisation NVS et l'enregistrement du handler dans l'`app_main.c`
actuel, reprendre les ajouts serveur (`setup.sh`, `bridge.py`), recompiler en `-Werror` avec puis sans
clé, et tester le refus d'une commande non signée, d'une signature erronée et d'un `seq` rejoué.

## Recette restante (tests non exécutés)

- [ ] Endurance 24 h (F14-T7) : RAM interne, `mqtt_restarts`, reprises après coupure — aucun relevé.
- [ ] PMKID positif : AP de laboratoire annonçant le KDE `00:0F:AC` type 4 (TestLabAP ne le porte
      pas) — aucun hash `WPA*01*` obtenu à ce jour.
- [ ] `hashcat -m 22000` sur un hash `WPA*01*` (PMKID) et sur un hash `WPA*02*` (handshake), mot de
      passe connu — aucune sortie Hashcat fournie.
- [ ] Le reste des tests F15 et des captures WPA2 est listé plus haut (« F15 — à faire » et
      « Captures WPA2 séparées ») et dans la recette du journal.

## Perspectives et évolutions (V2)

- **Signature HMAC** : voir « Signature HMAC des commandes — non fusionnée » ci-dessus.
- **Débit 4G** : UART avec contrôle de flux à 460 800 / 921 600 bauds ou hôte USB, voir
  « Limitations matérielles connues » ci-dessous.
- **TLS, OTA, WPS passif, BLE passif et inventaire LAN** ne sont plus des perspectives : voir
  « Implémenté, recette à exécuter ».

## Limitations matérielles connues (liaison 4G UART / pivot TCP)

- **Goulet d'étranglement UART 115 200 bauds + CMUX sans RTS/CTS (~10 Ko/s utiles)** :
  toute la connectivité cellulaire (PPP + commandes AT GNSS/RSSI + C2 MQTT) passe par un unique
  lien série asynchrone à 115 200 bauds sans contrôle de flux matériel. Ce débit est largement
  suffisant pour le C2 MQTT et l'exfiltration WiGLE, mais rend impraticable le **relais/pivot TCP
  via MQTT** ou le **tunneling NAT** (latence élevée, saturation des FIFOs UART, risque de perte
  des échos LCP et déconnexion du C2).
- **Pourquoi pas en SPI ?** Le modem **SIMCom A7670E** ne propose **pas** d'interface SPI pour
  transporter PPP/IP vers un microcontrôleur hôte (ses interfaces de données sont uniquement
  **UART** et **USB 2.0 ECM/RNDIS**).
- **Pistes matérielles pour lever cette limite en V2** :
  1. **UART haute vitesse avec contrôle de flux matériel (`RTS/CTS`)** : câbler `RTS/CTS` et passer
     le A7670E à `460 800` ou `921 600` bauds (`AT+IPR=`) → ~40 à 85 Ko/s utiles (×4 à ×8).
  2. **USB 2.0 Host (ECM / RNDIS)** : nécessite un hôte doté d'un contrôleur USB-OTG Host
     (ex. **ESP32-S3** ou **Orange Pi Linux**, l'ESP32-C5 n'ayant pas d'USB Host), pour exploiter
     le débit réel LTE Cat-1 (jusqu'à 10 Mbps DL / 5 Mbps UL).
  3. **Déport du traitement sur le capteur** : exécuter la logique localement en Wi-Fi et n'envoyer
     que le résumé JSON par MQTT — déjà en place pour l'inventaire LAN (commande `lan`).
