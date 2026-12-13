# À faire / décisions en attente

## Décisions

- [x] **Signature HMAC des commandes C2** : non retenu (apport jugé insuffisant, deux modes à
      maintenir), branche `feat/p3-cmd-hmac` conservée pour référence, non fusionnée.
- [ ] **Fréquence des sessions (F10).** Le défaut reste `SCAN_INTERVAL_S` = 300 s (`app_config.h`,
      boîtier fixe). L'option de compilation `CONFIG_APP_SESSION_INTERVAL_S` vaut -1 par défaut et
      peut être fixée à 0 (continu) ou 60..3600 s, 60 s pendant le développement. La commande
      `config` permet déjà de l'ajuster à distance, sans recompiler (voir « Réglages de session »).
      Pistes mesurées (F8, F9) :
  - mode continu (intervalle 0) : une session ≈ 21 s (Wi-Fi 2 passes ≈ 10,4 s + BLE 10 s), soit un
    scan Wi-Fi tous les ≈ 30 m à pied, ≈ 120 m à vélo, ≈ 300 m en voiture à 50 km/h ;
  - profil « véhicule » : 1 passe Wi-Fi (≈ 5 s ; la 2e n'apporte que ≈ 12 % de réseaux), BLE 5 s ou
    aucun, session ≈ 10 s.
  - Reste à vérifier : remplissage de la file hors ligne (F12) et volume de données 4G en continu.
- [ ] **Durée d'inactivité du portail `evil`** (`MAINT_TIMEOUT_S`, 600 s) : à trancher selon l'usage
      terrain.
- [ ] **Stockage des captures** : décider si les identifiants du portail `evil` et les hashes
      `WPA*02*` doivent être chiffrés ou bornés côté serveur avant un usage hors laboratoire ; ils
      sont aujourd'hui stockés en clair en SQLite.

## Implémenté, recette à exécuter

Code fusionné dans `main` (commits du 2026-12-13 et du 2026-12-14) et compilé en `-Werror` : ce ne
sont plus des perspectives. Aucun essai terrain n'est encore consigné pour ces fonctions ; les
critères détaillés et les logs attendus sont dans `docs/journal.md` (« Fusions récentes »).

### Réglages de session — commande `config`

État : commande `config` exposée par l'API (`ALLOWED_CMDS` de `server/web/app.py`) ; bornes
intervalle 0 ou 60..3600 s, 1..3 passes Wi-Fi, BLE 0 ou 3000..20000 ms, écoute passive Wi-Fi + BLE.
Présets « Fixe 300 s », « Mobile continu » et « Furtif passif » dans l'onglet Commandes ; réglages
persistés dans le namespace NVS `cfg` et relus au démarrage.

- [ ] Rejouer `scan`, `interval` et `config` : ack attendu, réglages conservés après redémarrage,
      valeurs hors bornes refusées par l'API.

### Gestionnaire de radio (F15)

État : `components/control/radio.c` sérialise les travaux en FIFO, avec copie privée des paramètres
(`arg_size`, `RADIO_JOB_ARG_MAX`) ; `scan_task` doit se garer dans `SCAN_PARK_TIMEOUT_MS`
(`SESSION_MAX_MS` + 5 s), sinon le travail est annulé avec `ESP_ERR_TIMEOUT` sans changement de mode.
Le portail `evil` est un SoftAP ouvert (`WIFI_AUTH_OPEN`) qui se ferme après `MAINT_TIMEOUT_S`
d'inactivité. Les commandes `evil`, `deauth`, `pmkid`, `handshake`, `pause`, `resume`, `sta` restent
réservées au C2 authentifié (HTTP Basic, `WEB_PASSWORD`).

- [ ] Build debug (`esp-build debug`) et release (`esp-build`) après les dernières fusions : zéro
      avertissement, `CONFIG_ESP_WIFI_SOFTAP_SUPPORT=y`.
- [ ] F15-T1, F15-T2 (travail factice 5 s ×20) : `scan_task` se gare puis reprend, passes et
      intervalle inchangés, radio revenue en STA.
- [ ] F15-T3, T4, T6, T8 (`evil`) : SSID cloné visible, page captive, identifiants remontés sur
      `ack` ; retour au scan ≈ `MAINT_TIMEOUT_S` après la dernière requête ; `pause` sérialisé en
      FIFO ; un `evil` demandé pendant une session attend la fin de celle-ci.
- [ ] F15-T5 (`sta`) : IP obtenue avec le bon mot de passe, échec propre avec un mauvais, 4G et
      scan intacts dans les deux cas.
- [ ] F15-T11 (`deauth`) : client de test déconnecté pendant les rafales, travail borné
      (`DEAUTH_MAX_S`), ack `job deauth`, compteur d'erreurs TX relevé.
- [ ] F15-T7 (20 cycles scan → travail → scan) : minimum de RAM stable à 2 Ko près.
- [ ] F15-T9 : `grep -rn esp_wifi_set_mode components/ main/` ne renvoie que `radio.c` et
      `scanners/wifi_scan.c` (initialisation avant l'arbitre) — seul écart assumé.
- [ ] F15-T12 : deux travaux du même type soumis coup sur coup (deux `evil` SSID A/B, deux `sta` ou
      deux `deauth`) gardent chacun leurs paramètres d'origine, dans l'ordre FIFO.
- [ ] F15-T13 : `scan_task` empêchée de se garer au-delà de `SCAN_PARK_TIMEOUT_MS` → `ESP_ERR_TIMEOUT`
      dans l'ack et dans le log, aucun changement de mode, scan récupéré ensuite.

### Captures WPA2 séparées — `pmkid` et `handshake`

`pmkid` et `handshake` sont deux commandes autonomes, sans commande radio unifiée ni repli
automatique. Les résultats terrain de `docs/journal.md` (handshake TestLabAP affiché, PMKID négatif)
ne valent pas validation Hashcat ni recette complète.

**PMKID (`pmkid`, hash `WPA*01*`)**

- [ ] Vérifier qu'un échec PMKID ne déclenche **ni deauth ni travail `handshake`** : sur TestLabAP,
      `ESP_ERR_NOT_FOUND` après 15 s, aucune trame 0xC0 et aucun ack `cmd:"handshake"`.
- [ ] Vérifier qu'un travail `handshake` ne produit **aucun ack `cmd:"pmkid"`**.
- [ ] Vérifier la restauration radio après échec : promiscuous coupé, MAC d'origine rendue, retour
      en `WIFI_MODE_STA`, scan repris.
- [ ] Vérifier la durée bornée (`dur` ≤ 60 s, plafond `PMKID_TIMEOUT_MAX_S`) et la RAM après le
      travail.
- [ ] Capture PMKID **positive** puis `hashcat -m 22000` : non démontrée à ce jour. TestLabAP ne
      convient pas (Hostapd 2.11, `wpa_key_mgmt=WPA-PSK` : le M1 ne porte pas le KDE PMKID `00:0F:AC`
      type 4). Utiliser un AP de laboratoire qui annonce réellement ce KDE, ou une variante de
      Hostapd patchée/recompilée pour WPA-PSK ; `disable_pmksa_caching=0`, `okc=1` et
      `ieee80211w=0` ne corrigent pas ce comportement.

**Handshake (`handshake`, hash `WPA*02*`)**

- [ ] Vérifier que le travail ne produit **aucun ack `cmd:"pmkid"`** et n'effectue aucune association
      factice.
- [ ] Vérifier l'ack `cmd:"handshake"` (BSSID, SSID, `sta`, hash `WPA*02*…`) et l'affichage/copie du
      hash dans la JobConsole ; la capture réelle TestLabAP est déjà observée (journal), sans
      validation Hashcat.
- [ ] Vérifier qu'un échec Handshake ne produit pas d'ack `cmd:"pmkid"` et laisse seulement l'ack de
      fin `{"cmd":"job","job":"handshake","ok":false,…}`.
- [ ] Vérifier la durée bornée (`dur` ≤ 60 s, `HANDSHAKE_MAX_S`), la restauration radio et la RAM.
- [ ] `hashcat -m 22000` sur le hash `WPA*02*` capturé, mot de passe connu : **à faire**, aucun
      résultat fourni.

### WPS passif — commande `wps`

État : `components/control/wps.c`, travail strictement passif (promiscuous sur le canal ciblé, IE
221 `00:50:F2` type 4), aucune émission, aucune association, aucune écriture NVS. Attributs publiés :
fabricant, modèle, nom d'appareil, état et AP Setup Locked ; fenêtre `dur` ≤ `WPS_MAX_S` = 60 s
(20 s par défaut).

- [ ] Exécuter `wps` (bssid, `ch`, `dur`) sur un AP de laboratoire qui annonce l'IE WPS : vérifier
      `found`, fabricant, modèle, nom d'appareil, état et verrouillage AP Setup Locked dans l'onglet
      WPS, puis consigner le log.
- [ ] Vérifier l'absence d'émission (capture externe), l'absence d'association et l'absence
      d'écriture NVS pendant la fenêtre, puis le retour du canal, du mode et de la RAM.

### Inventaire LAN — commande `lan`

État : connexion STA, bail DHCP borné par `LAN_TIMEOUT_S` = 30 s, découverte ARP plafonnée à /24,
puis sondage TCP des ports 22, 53, 80, 443, 445, 3389, 8080 et 8443. Seul un résumé JSON remonte
sur `ack` (`cmd:"lan"`), avec le statut d'isolation ; `PPP_DEF` reste la route par défaut.

- [ ] Exécuter `lan` (ssid, pass, `dur` 10 à 120 s ; 30, 60 ou 120 s dans l'interface) sur un réseau
      autorisé : hôtes, ports ouverts et statut d'isolation dans l'onglet LAN.
- [ ] Vérifier que `PPP_DEF` reste la route par défaut (MQTT et sessions intacts pendant l'audit) et
      que le résumé JSON reste de l'ordre de quelques kilo-octets.
- [ ] Comparer avec un réseau sans isolation : statut « probable » seulement quand la passerelle est
      la seule répondante.

### Détection BLE — publication `ext`

État : classification dans `components/scanners/ble_match.c` à partir des annonces déjà captées
(Find My/AirTag, Tile, SmartTag, TrackR, HID, skimmer), sans émission. Publication unique par
session sur `ecole/<id>/ext` (`cmd:"ble_alerts"`), message borné à `BLE_ALERT_MSG_MAX` = 512 o ;
mode `strict` par défaut (`BLE_ALERT_STRICT=1`), mode large avec `0`. Un skimmer reste une hypothèse
(`"certain": false`).

- [ ] Vérifier sur le terrain la classification Find My/AirTag, Tile, SmartTag, HID et skimmer en
      mode `strict`, puis comparer avec le mode large (`BLE_ALERT_STRICT=0`).
- [ ] Estimer les faux positifs en lieu public (trackers en passage, modules génériques) : un
      skimmer reste une hypothèse et ne doit pas être présenté autrement.
- [ ] Vérifier le message `ext` : un seul par session, champs et exemples conformes, taille ≤ 512 o.

### Double partition OTA — commande `ota`

État : table `ota_0` / `ota_1` de 3 Mo avec `otadata` et rollback automatique ; commande `ota` du
firmware qui n'accepte qu'une URL `https://` sur `OTA_URL_HOST` (valeur de remplacement
`ota.redteam.example`). La commande existe côté firmware mais **n'est pas exposée par l'API**
(`ALLOWED_CMDS` de `server/web/app.py`) et **aucun hôte HTTPS ne distribue le binaire** : aucune
mise à jour n'a encore été installée.

- [ ] Héberger le binaire, fixer l'hôte et son certificat, exposer `ota` dans l'API avec les mêmes
      bornes que le firmware, puis tester une installation et un rollback (image cassée).
- [ ] Vérifier le comportement sans 4G au démarrage : image non confirmée, retour à l'image
      précédente au redémarrage suivant, `nvs` et `phy_init` conservés.

### MQTT TLS — `CONFIG_APP_MQTT_TLS` (port 8883)

État : code compilable avec l'option (`mqtts://…:8883`, CA embarquée si
`components/cloud/certs/ca.crt` existe — fichier produit par `server/setup.sh`, non versionné ;
sinon repli sur le bundle de CA d'ESP-IDF ; tampons mbedTLS en PSRAM) et deux listeners déclarés
dans `server/mqtt/mosquitto.conf`. Le listener 8883 n'est **ni déployé ni joignable** : aucun
certificat n'est présent dans l'arbre et le firmware livré reste compilé sans TLS.

- [ ] Lancer `server/setup.sh` sur le VPS, ouvrir 8883, fermer 1883 depuis Internet, puis compiler
      avec `CONFIG_APP_MQTT_TLS=y` et vérifier la connexion (CA embarquée, `online` côté serveur).
- [ ] Relever la RAM interne après une connexion TLS et comparer à la référence F11.

### Endurance 24 h (F14-T7)

- [ ] Relever la RAM interne, `mqtt_restarts` et les reprises après coupure sur 24 h — aucun relevé
      à ce jour.

## Perspectives et évolutions (V2)

- **Débit 4G** : UART avec contrôle de flux à 460 800 / 921 600 bauds ou hôte USB, voir
  « Limitations matérielles connues » ci-dessous.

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
