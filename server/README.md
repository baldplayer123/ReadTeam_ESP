# Serveur : broker MQTT + tableau de bord

Reçoit ce que publie le module (topics `ecole/<id>/…`, voir F11 à F15 du cahier des charges) et
expose un tableau de bord FastAPI protégé par HTTP Basic.

## Topics MQTT

Le pont (`web/bridge.py`) souscrit **exactement** ces cinq topics, en QoS 1, à chaque connexion au
broker. Il publie les commandes sur le sixième.

| Topic | Sens | Contenu | Usage côté serveur |
| --- | --- | --- | --- |
| `status` | module → serveur | `online` / `offline` (LWT, retenu) | point vert / rouge du module ; un `online` déclenche une demande d'état |
| `wigle` | module → serveur | fichier WiGLE CSV 1.6 complet | observations, réseaux agrégés, carte |
| `sessions` | module → serveur | résumé JSON de session | onglet Sessions |
| `ack` | module → serveur | réponse JSON à une commande | onglet Commandes, état du module |
| `ext` | module → serveur | alerte BLE `{"cmd":"ble_alerts",…}` | onglet BLE (voir ci-dessous) |
| `cmd` | serveur → module | `{"cmd":…,"rid":n}` | boutons de l'onglet Commandes |

Les cinq topics souscrits sont tous traités par `_on_message()` ; `cmd` n'est jamais souscrit par
le serveur, il est seulement publié.

L'ACL (`mqtt/acl`) suit la même séparation : le compte `server` lit `ecole/+/status`, `wigle`,
`sessions`, `ack` et `ext`, et écrit `ecole/+/cmd` ; le compte du module écrit les cinq topics de
remontée et lit `ecole/<id>/cmd`. `setup.sh` ajoute le droit d'écriture sur `ext` à chaque nouveau
module.

À chaque `online`, puis toutes les `STATUS_POLL_S` secondes (60 par défaut, 0 pour désactiver), le
serveur envoie `{"cmd":"status"}` à chaque module en ligne. Ces demandes sont marquées
automatiques en base : leurs réponses remplissent la fiche du module mais n'apparaissent ni dans
l'onglet Commandes ni dans `/api/acks`.

### Alertes BLE : `ext`

`ext` était souscrit par le pont mais ignoré : aucune alerte n'arrivait dans l'interface. Le topic
est désormais traité par `_handle_ext()` et le résumé est exploité :

- le message doit faire **4096 octets au plus**, être un **objet JSON** et porter
  `"cmd":"ble_alerts"`. Un message trop long, illisible, non-objet ou portant une autre commande est
  seulement journalisé : il ne bloque ni le flux des autres modules ni la connexion MQTT ;
- `db.add_ext()` conserve le résumé en **mémoire bornée** : les **50 dernières alertes par module**
  (`EXT_KEEP`, aucune table SQLite, aucune migration). Elles disparaissent au redémarrage du site et
  ne sont pas concernées par la purge des données ;
- chaque alerte valide est diffusée sur le flux SSE (`{"type":"ext","device":…,"payload":…,
  "received_at":…}`) et l'onglet **BLE** l'affiche : heure, module, mode, nombre de suspects et
  répartition skimmer / AirTag / tag connu / HID, puis les exemples d'appareils (type, adresse,
  RSSI). Un skimmer reste une hypothèse (`certain:false`) : l'interface ne conclut pas ;
- au chargement ou à la reconnexion du flux, l'onglet se reconstruit avec `GET /api/ext`
  (`limit` ≤ 50 ; réponse `total` / `truncated`) puis fusionne ce que le SSE a déjà livré.

## Commandes acceptées par `POST /api/cmd`

Corps : `{"device":"esp32c5-01","cmd":…}` plus les champs de la commande. `ALLOWED_CMDS`
(`web/app.py`) vaut exactement : `scan`, `interval`, `config`, `status`, `evil`, `deauth`, `pmkid`,
`handshake`, `wps`, `pause`, `resume`, `sta`, `lan`.

La commande `ota` du firmware **n'est pas exposée** par l'API : elle est absente de `ALLOWED_CMDS`
et répond donc `400` (« commande inconnue »). Une commande inconnue, un module hors
`[A-Za-z0-9_-]{1,32}` ou un paramètre hors bornes est refusé en `400` ; au-delà de **8 commandes en
10 s pour un même module**, la réponse est `429` ; un broker injoignable donne `503`.

| Commande | Paramètres validés par l'API |
| --- | --- |
| `scan` | aucun |
| `interval` | `s` obligatoire, `0` ou `60`–`3600` s |
| `config` | au moins un de `s` (`0` ou `60`–`3600`), `wifi_passes` (1–3), `ble_ms` (`0` ou `3000`–`20000`), `passive_only` (booléen) |
| `status` | aucun |
| `evil` | `ssid` obligatoire (1–32 caractères), `dur` 1–86400 s, sinon 600 |
| `deauth` | `bssid` MAC obligatoire, `ch` 1–196 obligatoire, `dur` 1–60 s (défaut 15), `sta` MAC facultative |
| `pmkid` | voir « Captures WPA2 » |
| `handshake` | voir « Captures WPA2 » |
| `wps` | `bssid` MAC obligatoire, `ch` 1–196 obligatoire, `dur` 1–60 s (défaut 20) |
| `pause` / `resume` | aucun |
| `sta` | `ssid` obligatoire (1–32 caractères), `pass` facultatif (63 caractères max, vide = ouvert) |
| `lan` | `ssid` obligatoire (1–32 caractères), `pass` facultatif (63 max), `dur` 10–120 s (défaut 60) |

### Captures WPA2 : `pmkid` et `handshake`

Le C2 envoie deux commandes distinctes, par `POST /api/cmd` ou directement sur
`ecole/<id>/cmd` :

| Commande | Paramètres | Travail firmware | Ack de résultat |
| --- | --- | --- | --- |
| `pmkid` | `bssid` `aa:bb:cc:dd:ee:ff`, `ssid` 1–32 octets, `ch` 1–196, `dur` 1–60 s (défaut 15) | association WPA2 avec un mot de passe factice, écoute du EAPOL M1, **aucune deauth** | `{"cmd":"pmkid","ok":true,"bssid":"…","ssid":"…","hc22000":"WPA*01*…"}` ; `ok:false` et `hc22000:""` si rien avant `dur` |
| `handshake` | mêmes champs, `dur` 1–60 s (défaut 20) | rafales de deauth puis paire M1+M2, **aucune association ni phase PMKID** | `{"cmd":"handshake","bssid":"…","ssid":"…","sta":"…","hash":"WPA*02*…"}` ; en cas d'échec, aucun ack `cmd:"handshake"`, seul l'ack de fin `{"cmd":"job","job":"handshake","ok":false,"err":"…"}` |

Les paramètres hors bornes sont refusés par `/api/cmd` (`bssid`/`ch`/`ssid` obligatoires, `dur`
1–60 s). Le format `WPA*01*` (Hashcat 22000 type 01) porte le PMKID, le BSSID, la STA et le SSID en
hexadécimal ; `WPA*02*` (type 02) porte le MIC, le BSSID, la STA, le SSID, l'ANonce et la trame
EAPOL. Chaque ligne est recopiable telle quelle pour `hashcat -m 22000`.

Il n'existe **aucune commande radio unifiée** (« capture WPA2 ») et **aucun repli automatique** : un
`pmkid` qui échoue ne lance ni deauth ni travail `handshake`, et un `handshake` ne produit pas d'ack
`pmkid`. Les deux travaux passent par le même arbitre radio (`radio.c`), qui les sérialise et rend la
radio au scan à la fin, avec ou sans succès.

À ne pas confondre avec l'ack `{"cmd":"capture","ssid":…,"user":…,"pass":…}` publié par la page
factice du portail Evil Twin (`evil`) : ce sont des identifiants soumis, pas un hash WPA.

### Relevé WPS passif : `wps`

| Paramètre | Bornes |
| --- | --- |
| `bssid` | MAC obligatoire `aa:bb:cc:dd:ee:ff` (AP classé en tête du relevé) |
| `ch` | canal obligatoire, 1–196 |
| `dur` | fenêtre d'écoute 1–60 s (défaut 20) |

Le travail écoute les beacons et réponses de sonde du canal ciblé et relève l'IE 221 (WPS 1.0) de
chaque AP qui l'annonce : **aucune émission, aucune association, aucune écriture NVS**. Le relevé
est publié sur `ack` avec au plus **16 AP** :

    {"cmd":"wps","ok":true,"bssid":"…","ch":6,"dur":20,"found":n,
     "aps":[{"bssid":"…","ch":6,"rssi":-52,"ssid":"…","version":16,"state":2,
             "selected_registrar":true,"dp_id":4,"config_methods":…,
             "manufacturer":"…","model":"…","device_name":"…","locked":false}]}

`ok:false` s'accompagne de `err` (fenêtre d'écoute impossible). Un canal sans AP WPS donne
`found:0` et un tableau `aps` vide. `dur` est plafonné à 60 s côté firmware.

### Inventaire LAN : `lan`

Connexion au réseau autorisé puis état des lieux du LAN (vérification de segmentation / AP isolation) :

| Commande | Paramètres | Travail firmware | Ack de résultat |
| --- | --- | --- | --- |
| `lan` | `ssid` 1–32 caractères, `pass` ≤ 63 (« » = ouvert), `dur` 10–120 s (défaut 60) | association et bail DHCP sur `WIFI_STA_DEF`, découverte ARP plafonnée à /24, puis sondage TCP (22, 53, 80, 443, 445, 3389, 8080, 8443) par lots de 8 sockets, 300 ms par port | `{"cmd":"lan","ok":true,"ip":"…","mask":"…","prefix":24,"gw":"…","dns":["…"],"gw_seen":true,"isolation":"non"\|"probable"\|"strict"\|"inconnu","scanned":253,"found":n,"open":n,"hosts":[{"ip":"…","mac":"…","gw":false,"ports":[80,443]}]}` |

`PPP_DEF` reste la route par défaut pendant tout le travail : MQTT continue de passer par la 4G et
seul le résumé JSON est publié (`cmd:"lan"`), jamais de trafic brut. Un échec d'association ou de
bail ne produit aucun ack `cmd:"lan"` : seul l'ack de fin `{"cmd":"job","job":"lan","ok":false,"err":"…"}`
remonte. `isolation` résume la découverte : `non` (d'autres hôtes que la passerelle répondent),
`probable` (seule la passerelle répond, signature d'un AP isolation), `strict` (bail /31 ou /32 :
aucun voisin possible) ou `inconnu` (aucune réponse). Les listes sont bornées (16 hôtes, ports
ouverts uniquement) pour rester un résumé.

## API HTTP

Toutes les routes, y compris les statiques, sont protégées par HTTP Basic (`WEB_USER` /
`WEB_PASSWORD` de `secrets.env`). Le serveur ajoute `nosniff`, `Referrer-Policy`,
`X-Frame-Options: DENY` et une CSP sans script inline ; `openapi.json` et les pages de documentation
FastAPI sont désactivés.

| Route | Paramètres | Réponse |
| --- | --- | --- |
| `GET /api/summary` | — | état du broker, modules, compteurs |
| `GET /api/sessions` | `device`, `limit` 1–1000 (défaut 50), `offset` ≥ 0 | sessions, plus récentes d'abord |
| `GET /api/networks` | `type` (`WIFI`/`BLE`), `q` ≤ 64, `sort` (`last`/`rssi`/`seen`/`ssid`), `limit` 1–5000 (défaut 200), `offset` ≥ 0 | réseaux agrégés |
| `GET /api/networks/<mac>` | `type` facultatif | fiche réseau, `404` si inconnue |
| `GET /api/networks/<mac>/history` | `type`, `limit` 1–2000 (défaut 300) | observations du réseau, plus récentes d'abord |
| `GET /api/stats` | — | canaux, authentifications, constructeurs BLE, sessions par jour |
| `GET /api/acks` | `after` (curseur `n`) | 50 derniers acquittements, hors demandes d'état automatiques |
| `GET /api/ext` | `device`, `limit` 1–50 (défaut 50) | alertes BLE en mémoire, `total` et `truncated` |
| `GET /api/stream` | — | flux SSE (voir ci-dessous) |
| `POST /api/cmd` | corps JSON `device` + `cmd` + paramètres | `{"rid":n}` ; `400`/`429`/`503` |
| `POST /api/data/clear` | `scope` = `captures` \| `commands` \| `all`, `confirm` = `EFFACER` | lignes supprimées par table ; `400`/`429` |
| `GET /api/export.csv` | `device`, `type` (`WIFI`/`BLE`), `since` (epoch s) | CSV WiGLE 1.6, `received_at >= since` |

La pagination se fait par `offset` sur `/api/sessions` et `/api/networks` ; l'export accepte les
filtres `device`, `type` et `since` (epoch en secondes). Les valeurs `type` inconnues sont ignorées
(pas de filtre) ; `type` filtre aussi `/api/networks`, tandis que `since` ne concerne que l'export.

### Flux temps réel : `GET /api/stream`

Flux SSE unique, sans build ni dépendance : `retry: 3000`, un événement `hello` à l'ouverture
(état du broker), puis les événements `broker`, `status`, `net`, `session`, `ack`, `cmd` et `ext`.
Le pont garde pour chaque client une file bornée à 256 événements : un client trop lent perd des
événements plutôt que de bloquer le serveur ; un commentaire `: ping` part après environ 15 s sans
trafic. Le front (`static/app.js`) s'abonne au flux et ne repasse en interrogation de
`/api/summary` toutes les 5 s que si le flux est interrompu (et pas quand l'onglet est masqué).

### Purge des données

`POST /api/data/clear` exige `confirm:"EFFACER"` et limite à **3 purges par minute**. Les périmètres
sont `captures` (tables `obs`, `nets`, `sessions`), `commands` (tables `acks`, `cmds`) et `all`
(les deux). Les alertes `ext` vivent en mémoire : elles ne sont pas purgées et ne survivent pas à un
redémarrage.

## Interface

- `web/static/` : modules ES vanilla sans bundler (`web/static/js/`), thème sombre/clair, carte
  Leaflet + clusters, fiche réseau (drawer) avec historique RSSI, statistiques (uPlot), palette
  `Ctrl+K`, onglet BLE.
- Onglet Commandes : onglets Pilotage, Captures, Evil Twin, Journal, WPS, LAN et BLE ; console de
  travail (popup) pour suivre un job radio en direct, `js/ui/jobConsole.js`, extensible par
  `registerJobPayloadHandler()`.
- Assets front vendorisés dans `web/static/vendor/` (démo hors ligne) ; CSP et rate-limit sur
  `/api/cmd`.
- `remote-setup.sh` ne recrée le broker que si `mosquitto.conf`, `acl`, `passwd` ou les certificats
  ont changé : redéployer le site seul ne déconnecte pas le module.

## Exploitation

`mqtt/` contient Mosquitto, mot de passe + ACL par compte, **deux listeners** : 1883 en clair
(démonstration) et 8883 en TLS (voir « TLS » ci-dessous). `web/` contient FastAPI, paho-mqtt et
SQLite ; `tools/fake_device.py` simule un module.

Fichiers générés, jamais versionnés : `secrets.env`, `device.env`, `mqtt/passwd`, `pki/`,
`mqtt/*.crt`, `mqtt/*.key`, `data/`.

```
cd server && nix-shell
./setup.sh                 # comptes MQTT + compte du site + PKI TLS ; ajoute MQTT_USER/MQTT_PASS au secrets.h
./run-local.sh             # essai sur le PC : http://localhost:8000
python tools/fake_device.py          # autre terminal (nix-shell) : faux module
./deploy.sh                # envoi sur le VPS, puis sur le VPS : bash remote-setup.sh
```

### Prérequis et commandes locales

- `nix-shell` (dans `server/`) fournit `mosquitto`, `openssl` et un Python avec `fastapi`,
  `uvicorn` et `paho-mqtt`. Il est nécessaire pour `setup.sh`, `run-local.sh` et
  `tools/fake_device.py`.
- `setup.sh` doit être lancé avant tout : il crée les comptes MQTT, le compte du site, la PKI TLS,
  `secrets.env` / `device.env` et ajoute `MQTT_USER` / `MQTT_PASS` au `secrets.h` du firmware.
- `run-local.sh` démarre Mosquitto (dans `mqtt/`) puis Uvicorn sur `127.0.0.1:8000` ; le site répond
  sur `http://localhost:8000`. Il échoue si `secrets.env` manque, et Mosquitto ne démarre pas si les
  certificats du listener 8883 sont absents.
- `tools/fake_device.py` lit `device.env` et publie `status`, `wigle`, `sessions`, `ack` ; il
  répond à `scan`, `interval`, `config`, `status`, `evil`, `deauth`, `pmkid`, `handshake`, `pause`,
  `resume`, `sta` et `lan`. Il **ne simule ni `wps` ni les alertes `ext`**.
- `setup.sh` est idempotent : relancé avec un `secrets.env` existant, il ne retouche ni les comptes
  ni les mots de passe déjà distribués, et complète seulement la PKI TLS si elle manque (utile sur
  une installation faite avant l'ajout du TLS — les certificats partent ensuite avec `./deploy.sh`).

### Déploiement sur le VPS

`./deploy.sh [clé_ssh] [utilisateur@hôte] [dossier_distant]` empaquette `mqtt/`, `web/`,
`secrets.env` et `remote-setup.sh`, puis les envoie (défauts : clé `~/.ssh/vps_ovh_file`,
`debian@151.80.87.13`, dossier `/home/debian/wardrive`). Il exige localement `secrets.env`,
`mqtt/passwd`, `mqtt/acl`, `mqtt/ca.crt`, `mqtt/server.crt` et `mqtt/server.key` : lancer `setup.sh`
d'abord.

Sur le VPS, `bash remote-setup.sh` :

1. vérifie les certificats, `passwd` et `acl` **avant** de toucher au broker : sans eux, il s'arrête
   et laisse le service en place ;
2. installe Docker s'il manque, arrête les anciens conteneurs `redteam-esp-*` et le Mosquitto de
   l'hôte, puis (re)crée le conteneur **`wardrive-mosquitto`** seulement si `mosquitto.conf`, `acl`,
   `passwd` ou les certificats ont changé ;
3. reconstruit toujours l'image **`wardrive-web`** depuis `web/` et recrée le conteneur du même nom,
   avec le volume `wardrive-data` et `DATA_DIR=/data` ;
4. si ufw est actif, ouvre 1883 et 8883/tcp et ferme 8000/tcp.

Le site écoute sur `127.0.0.1:8000` (VPS seulement) ; depuis le PC, tunnel SSH :

    ssh -N -L 8000:127.0.0.1:8000 -i ~/.ssh/vps_ovh_file debian@151.80.87.13   # puis http://localhost:8000

**Reconstruction nécessaire** après toute modification de `web/app.py`, `web/bridge.py`,
`web/db.py` ou des statiques : relancer `./deploy.sh` puis `bash remote-setup.sh` sur le VPS. Le
`docker build` recopie `web/` et le conteneur `wardrive-web` est recréé ; le broker reste en marche
si sa configuration n'a pas changé.

Sans TLS, les mots de passe MQTT circulent en clair (le site, lui, passe dans le tunnel chiffré) :
voir la section TLS ci-dessous pour activer `mqtts://` côté module.

## TLS de la liaison MQTT (G-08 / F11-06)

### État réel : non déployé

Le TLS est une **option de compilation du firmware** (`CONFIG_APP_MQTT_TLS`, désactivée par défaut)
et un **listener supplémentaire** côté Mosquitto. Il est codé et prêt, mais **non déployé** : le
VPS n'expose pas 8883 et le firmware livré reste compilé sans TLS.

- Le **port 1883 en clair reste le mode par défaut** : `mqtt/mosquitto.conf` le conserve et
  `sdkconfig.defaults` laisse `CONFIG_APP_MQTT_TLS` non défini, donc `MQTT_URI` vaut
  `mqtt://151.80.87.13:1883`.
- `setup.sh` génère la PKI localement (`pki/`) et en copie les éléments dans `mqtt/` (pour le
  broker) et dans le firmware (CA embarquée) ; les fichiers du broker ne partent sur le VPS qu'avec
  `./deploy.sh`, la copie firmware servant au build local.
- **Mosquitto refuse de démarrer si les certificats manquent** : le listener 8883 référence
  `ca.crt`, `server.crt` et `server.key`, et un fichier absent fait échouer le broker (donc aussi la
  démo sur 1883). `remote-setup.sh` vérifie ces fichiers avant de recréer le conteneur ;
  `run-local.sh` suppose qu'ils ont été produits par `setup.sh`.
- Pour passer en TLS : générer la PKI, déployer, vérifier 8883, puis seulement compiler le firmware
  avec `CONFIG_APP_MQTT_TLS=y` et fermer éventuellement 1883 depuis Internet.

### Ce que fait `setup.sh` (PKI locale, hors dépôt)

| Fichier | Rôle | Destination |
| --- | --- | --- |
| `pki/ca.key` | clé privée de la CA (4096 bits) | reste sur le PC, **jamais déployée ni versionnée** |
| `pki/ca.crt` | certificat de la CA (10 ans) | `mqtt/ca.crt` (côté broker) **et** `projet_esp32c5/components/cloud/certs/ca.crt` (embarqué) |
| `pki/server.key` / `server.crt` | certificat serveur (825 jours), `CN` = IP du VPS, `SAN` = IP + nom DNS | `mqtt/server.key` et `mqtt/server.crt` |

Variables d'environnement acceptées : `MQTT_TLS_IP` (défaut `151.80.87.13`, l'hôte de `MQTT_URI`)
et `MQTT_TLS_DNS` (défaut `esp.bald123.com`). Le SAN porte **l'IP** : le module se connecte à
`151.80.87.13`, pas au CN. Un certificat existant n'est jamais régénéré — le remplacer
manuellement oblige à reflasher les cartes, la CA embarquée n'étant plus la même.

### Broker : `mqtt/mosquitto.conf`

- `listener 1883` : conservé (démonstration). Pour le fermer depuis Internet une fois le module en
  TLS, le remplacer par `listener 1883 127.0.0.1` : le site web garde son accès local (Docker en
  `--network host`) et le port n'est plus joignable de l'extérieur.
- `listener 8883` : `cafile ca.crt`, `certfile server.crt`, `keyfile server.key`, `tls_version tlsv1.2`.
  Les options qui suivent un `listener` ne valent que pour lui ; `password_file` et `acl_file`, eux,
  s'appliquent aux deux listeners (mêmes comptes).
- `remote-setup.sh` ouvre **1883 et 8883/tcp** dans ufw et inclut les certificats dans l'empreinte qui
  décide de recréer le broker (un certificat renouvelé est donc pris en compte au redéploiement).

Vérification depuis le PC, une fois le VPS à jour (dans `server/`, après avoir chargé
`secrets.env` avec `set -a; . ./secrets.env; set +a`) :

    openssl s_client -connect 151.80.87.13:8883 -CAfile pki/ca.crt -verify_return_error </dev/null
    mosquitto_pub -h 151.80.87.13 -p 8883 --cafile pki/ca.crt \
        -u server -P "$MQTT_PASSWORD" -t test -m ok

### Firmware : `CONFIG_APP_MQTT_TLS`

1. `server/setup.sh` a déposé `components/cloud/certs/ca.crt` (hors dépôt, ignoré par git).
   `components/cloud/CMakeLists.txt` l'embarque avec `EMBED_TXTFILES` et définit `CLOUD_EMBED_CA`.
   Sans ce fichier, la compilation passe et `mqtt.c` retombe sur le bundle de CA d'ESP-IDF (inutile
   avec une CA privée) : un avertissement le signale au démarrage.
2. Activer l'option : `idf.py menuconfig` → *Application* → **« MQTT chiffré (TLS, port 8883) »**,
   ou `CONFIG_APP_MQTT_TLS=y` dans le `sdkconfig` du build.
3. `app_config.h` passe alors `MQTT_URI` en `mqtts://151.80.87.13:8883` ; `mqtt.c` renseigne
   `.broker.verification.certificate` (+ `certificate_len`) et laisse esp-tls vérifier la chaîne et
   le nom d'hôte (SAN IP du certificat).
4. `CONFIG_MBEDTLS_EXTERNAL_MEM_ALLOC=y` (sdkconfig.defaults, actif dans tous les builds) place les
   contextes et tampons mbedTLS en PSRAM, comme la tâche et l'outbox esp-mqtt. La pile de la tâche
   MQTT reste en PSRAM : le handler ne doit toujours **ni écrire en flash/NVS ni bloquer**.

Le transport SSL d'esp-mqtt (`CONFIG_MQTT_TRANSPORT_SSL`) reste compilé même option désactivée :
seul le schéma de `MQTT_URI` change, la démo sur 1883 n'est pas impactée par un build TLS.
