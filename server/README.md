# Serveur : broker MQTT + tableau de bord

Reçoit ce que publie le module (topics `ecole/<id>/…`, voir F11 à F14 du cahier des charges) :

| Topic | Contenu | Usage côté serveur |
| --- | --- | --- |
| `status` | `online` / `offline` (LWT, retenu) | point vert / rouge du module |
| `wigle` | fichier WiGLE CSV 1.6 complet | observations, réseaux agrégés, carte |
| `sessions` | résumé JSON de session | onglet Sessions |
| `ack` | réponse JSON à une commande | onglet Commandes, état du module |
| `cmd` (publié) | `{"cmd":"scan"\|"interval"\|"config"\|"status"\|"evil"\|"deauth"\|"pmkid"\|"handshake"\|"pause"\|"resume"\|"sta"\|"lan","rid":n}` | boutons de l'onglet Commandes (F15 : evil twin et deauth lab, captures PMKID et Handshake séparées, pause/reprise, connexion STA, inventaire LAN) |

### Captures WPA2 : `pmkid` et `handshake`

Le C2 envoie deux commandes distinctes, par `POST /api/cmd` (corps `{"device":"esp32c5-01","cmd":…}`)
ou directement sur `ecole/<id>/cmd` :

| Commande | Paramètres | Travail firmware | Ack de résultat |
| --- | --- | --- | --- |
| `pmkid` | `bssid` `aa:bb:cc:dd:ee:ff`, `ssid` 1–32 octets, `ch` 1–196, `dur` 1–60 s (défaut 15) | association WPA2 avec un mot de passe factice, écoute du EAPOL M1, **aucune deauth** | `{"cmd":"pmkid","ok":true,"bssid":"…","ssid":"…","hc22000":"WPA*01*…"}` ; `ok:false` et `hc22000:""` si rien avant `dur` |
| `handshake` | mêmes champs, `dur` 1–60 s (défaut 20) | rafales de deauth puis paire M1+M2, **aucune association ni phase PMKID** | `{"cmd":"handshake","bssid":"…","ssid":"…","sta":"…","hash":"WPA*02*…"}` ; en cas d'échec, aucun ack `cmd:"handshake"`, seul l'ack de fin `{"cmd":"job","job":"handshake","ok":false,"err":"…"}` |

Les paramètres hors bornes sont refusés par `/api/cmd` (`bssid`/`ch`/`ssid` obligatoires, `dur` 1–60 s).
Le format `WPA*01*` (Hashcat 22000 type 01) porte le PMKID, le BSSID, la STA et le SSID en
hexadécimal ; `WPA*02*` (type 02) porte le MIC, le BSSID, la STA, le SSID, l'ANonce et la trame
EAPOL. Chaque ligne est recopiable telle quelle pour `hashcat -m 22000`.

Il n'existe **aucune commande radio unifiée** (« capture WPA2 ») et **aucun repli automatique** : un
`pmkid` qui échoue ne lance ni deauth ni travail `handshake`, et un `handshake` ne produit pas d'ack
`pmkid`. Les deux travaux passent par le même arbitre radio (`radio.c`), qui les sérialise et rend la
radio au scan à la fin, avec ou sans succès.

À ne pas confondre avec l'ack `{"cmd":"capture","ssid":…,"user":…,"pass":…}` publié par la page
factice du portail Evil Twin (`evil`) : ce sont des identifiants soumis, pas un hash WPA.

### Inventaire LAN : `lan`

Connexion au réseau autorisé puis état des lieux du LAN (vérification de segmentation / AP isolation) :

| Commande | Paramètres | Travail firmware | Ack de résultat |
| --- | --- | --- | --- |
| `lan` | `ssid` 1–32 octets, `pass` ≤ 63 (« » = ouvert), `dur` 10–120 s (défaut 60) | association et bail DHCP sur `WIFI_STA_DEF`, découverte ARP plafonnée à /24, puis sondage TCP (22, 53, 80, 443, 445, 3389, 8080, 8443) par lots de 8 sockets, 300 ms par port | `{"cmd":"lan","ok":true,"ip":"…","mask":"…","prefix":24,"gw":"…","dns":["…"],"gw_seen":true,"isolation":"non"\|"probable"\|"strict"\|"inconnu","scanned":253,"found":n,"open":n,"hosts":[{"ip":"…","mac":"…","gw":false,"ports":[80,443]}]}` |

`PPP_DEF` reste la route par défaut pendant tout le travail : MQTT continue de passer par la 4G et
seul le résumé JSON est publié (`cmd:"lan"`), jamais de trafic brut. Un échec d'association ou de
bail ne produit aucun ack `cmd:"lan"` : seul l'ack de fin `{"cmd":"job","job":"lan","ok":false,"err":"…"}`
remonte. `isolation` résume la découverte : `non` (d'autres hôtes que la passerelle répondent),
`probable` (seule la passerelle répond, signature d'un AP isolation), `strict` (bail /31 ou /32 :
aucun voisin possible) ou `inconnu` (aucune réponse). Les listes sont bornées (16 hôtes, ports
ouverts uniquement) pour rester un résumé.

- `mqtt/` : Mosquitto, mot de passe + ACL par compte, **deux listeners** : 1883 en clair (démonstration)
  et 8883 en TLS (voir « TLS » ci-dessous).
- `web/` : FastAPI + paho-mqtt + SQLite ; page `static/` qui se met à jour seule (fetch toutes les 5 s).
- `tools/fake_device.py` : faux module (mêmes formats) pour tester sans la carte.
- Fiche du module : le serveur envoie `{"cmd":"status"}` à chaque `online` puis toutes les `STATUS_POLL_S`
  secondes (60 par défaut, 0 pour désactiver) ; ces réponses automatiques ne s'affichent pas dans l'onglet
  Commandes.

- Interface (v2) : modules ES sans build (dossier `web/static/js/`), flux temps réel SSE
  (`GET /api/stream`) avec repli sur interrogation, thème sombre/clair, fiche réseau (drawer)
  avec historique RSSI, carte Leaflet + clusters, statistiques (uPlot) et palette `Ctrl+K`.
  Endpoints ajoutés : `/api/networks/<mac>`, `/api/networks/<mac>/history`, `/api/stats`,
  pagination `offset` sur `/api/sessions` et `/api/networks`, filtres `type`/`since` sur l'export.
  Console de travail (popup) générique pour suivre un job radio en direct (Evil Twin, futurs travaux) :
  `js/ui/jobConsole.js`, extensible par `registerJobPayloadHandler()`.
  Purge des données : `POST /api/data/clear` (`scope` = `captures` | `commands` | `all`, `confirm` = `EFFACER`).
  Assets front vendorisés dans `web/static/vendor/` (démo hors ligne) ; CSP et rate-limit sur `/api/cmd`.

- `remote-setup.sh` ne recrée le broker que si `mosquitto.conf`, `acl`, `passwd` ou les certificats ont
  changé : redéployer le site seul ne déconnecte pas le module.

Fichiers générés, jamais versionnés : `secrets.env`, `device.env`, `mqtt/passwd`, `pki/`,
`mqtt/*.crt`, `mqtt/*.key`, `data/`.

```
cd server && nix-shell
./setup.sh                 # comptes MQTT + compte du site + PKI TLS ; ajoute MQTT_USER/MQTT_PASS au secrets.h
./run-local.sh             # essai sur le PC : http://localhost:8000
python tools/fake_device.py          # autre terminal (nix-shell) : faux module
./deploy.sh                # envoi sur le VPS, puis sur le VPS : bash remote-setup.sh
```

`setup.sh` est idempotent : relancé avec un `secrets.env` existant, il ne retouche ni les comptes ni
les mots de passe déjà distribués, et complète seulement la PKI TLS si elle manque (utile sur une
installation faite avant l'ajout du TLS — les certificats partent ensuite avec `./deploy.sh`).

Sur le VPS, MQTT (1883 en clair, 8883 en TLS) est ouvert sur Internet ; le site écoute sur
127.0.0.1:8000 et se consulte par un tunnel SSH depuis le PC :

    ssh -N -L 8000:127.0.0.1:8000 -i ~/.ssh/vps_ovh_file debian@151.80.87.13   # puis http://localhost:8000

Sans TLS, les mots de passe MQTT circulent en clair (le site, lui, passe dans le tunnel chiffré) :
voir la section TLS ci-dessous pour activer `mqtts://` côté module.

## TLS de la liaison MQTT (G-08 / F11-06)

La liaison module → broker peut être chiffrée sans rien changer à l'exploitation actuelle : le TLS
est une **option de compilation du firmware** (`CONFIG_APP_MQTT_TLS`, désactivée par défaut) et un
**listener supplémentaire** côté Mosquitto. Le firmware par défaut continue donc de parler au broker
en clair sur 1883 ; le chemin TLS est compilé, testable et prêt.

### Ce que fait `setup.sh` (PKI locale, hors dépôt)

| Fichier | Rôle | Destination |
| --- | --- | --- |
| `pki/ca.key` | clé privée de la CA (4096 bits) | reste sur le PC, **jamais déployée ni versionnée** |
| `pki/ca.crt` | certificat de la CA (10 ans) | `mqtt/ca.crt` (côté broker) **et** `projet_esp32c5/components/cloud/certs/ca.crt` (embarqué) |
| `pki/server.key` / `server.crt` | certificat serveur (825 jours), `CN` + `SAN` = IP du VPS et nom DNS | `mqtt/server.key` et `mqtt/server.crt` |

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

Vérification depuis le PC, une fois le VPS à jour (dans `server/`) :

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
