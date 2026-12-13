# À faire / décisions en attente

## Décisions

- [x] **Fréquence des sessions (F10, à trancher plus tard selon le besoin).** Aujourd'hui : `SCAN_INTERVAL_S` = 300 s dans `app_config.h` (prévu pour un boîtier fixe) ; 60 s pendant le développement (`CONFIG_APP_SESSION_INTERVAL_S`). Pistes mesurées (F8, F9) :
  - mode continu (intervalle 0) : une session ≈ 21 s (Wi-Fi 2 passes ≈ 10,4 s + BLE 10 s), soit un scan Wi-Fi tous les ≈ 30 m à pied, ≈ 120 m à vélo, ≈ 300 m en voiture à 50 km/h ;
  - profil « véhicule » : 1 passe Wi-Fi (≈ 5 s ; la 2e n'apporte que ≈ 12 % de réseaux), BLE 5 s ou aucun, session ≈ 10 s ;
  - réglages modifiables à distance par MQTT (F13) : intervalle (0 ou 60..3600 s), nombre de passes Wi-Fi (1..3), durée BLE (0 ou 3000..20000 ms) et écoute passive (Wi-Fi + BLE) — commande `config`, présets « Fixe 300 s », « Mobile continu » et « Furtif passif » dans l'onglet Commandes ; persistants en NVS (`cfg`), relus au démarrage.
  - Reste à vérifier : remplissage de la file hors ligne (F12) et volume de données 4G en continu.

## F15 — à faire

- [ ] Build debug + release puis tests F15-T1 à T9 et T11 à T13 (critères dans `docs/journal.md`),
      notamment T12 (copie privée des paramètres FIFO) et T13 (annulation si le scan ne se gare pas).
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

## Perspectives et évolutions (V2)

Pistes de durcissement et d'extension identifiées pour la suite du projet :

- **Authentification cryptographique des commandes C2 (HMAC-SHA256 + anti-rejeu NVS)** :
  signer chaque commande MQTT (`ecole/<id>/cmd`) avec une clé partagée (`secrets.h` côté ESP32-C5,
  secrets sops côté C2) et un compteur monotone `rid` persisté en NVS afin d'empêcher toute
  injection ou rejeu de commande, même en cas de compromission du broker.
- **Transport MQTT sur TLS (port 8883) + mbedTLS en PSRAM** :
  chiffrer la liaison 4G ↔ Mosquitto avec vérification du certificat serveur et déport des tampons
  mbedTLS en PSRAM pour préserver la RAM interne.
- **Mises à jour OTA distantes via 4G** :
  passer à une table de partitions dual OTA (`ota_0` / `ota_1`) avec rollback automatique en cas
  d'échec au boot (temps de transfert estimé ≈ 2,5 min à 115 200 bauds pour un binaire de ~1,5 Mo).
- **Reconnaissance passive étendue** :
  - **Scanner WPS passif** : lecture des attributs WPS dans les trames beacon/probe (fabricant,
    modèle, verrouillage WPS) sans perturbation radio.
  - **Détection passive BLE** : identification de trackers (AirTag, SmartTag, Tile) et de profils
    BLE connus en mode observateur pur.
- **Inventaire LAN local depuis le mode STA (vérification de segmentation)** :
  après obtention du bail DHCP sur un réseau Wi-Fi (tout en gardant `PPP_DEF` comme route C2),
  exécuter localement en Wi-Fi une découverte ARP bornée (`/24`) + sondage TCP non-bloquant sur
  quelques ports usuels pour vérifier l'isolation client/passerelle et ne remonter qu'un résumé
  JSON (~2–5 Ko) sur MQTT, sans saturer le lien UART 115 200 bauds.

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
  3. **Déport du traitement sur le capteur** : exécuter la logique localement en Wi-Fi (ex.
     inventaire LAN en mode STA) et n'envoyer que le résumé JSON par MQTT.
