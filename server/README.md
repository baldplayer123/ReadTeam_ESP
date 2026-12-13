# Serveur : broker MQTT + tableau de bord

Reçoit ce que publie le module (topics `ecole/<id>/…`, voir F11 à F14 du cahier des charges) :

| Topic | Contenu | Usage côté serveur |
| --- | --- | --- |
| `status` | `online` / `offline` (LWT, retenu) | point vert / rouge du module |
| `wigle` | fichier WiGLE CSV 1.6 complet | observations, réseaux agrégés, carte |
| `sessions` | résumé JSON de session | onglet Sessions |
| `ack` | réponse JSON à une commande | onglet Commandes, état du module |
| `cmd` (publié) | `{"cmd":"scan"\|"interval"\|"config"\|"status"\|"evil"\|"deauth"\|"pmkid"\|"handshake"\|"pause"\|"resume"\|"sta","rid":n}` | boutons de l'onglet Commandes (F15 : evil twin et deauth lab, captures PMKID et Handshake séparées, pause/reprise, connexion STA) |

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

- `mqtt/` : Mosquitto, mot de passe + ACL par compte, **sans TLS** pour l'instant (port 1883).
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

- `remote-setup.sh` ne recrée le broker que si `mosquitto.conf`, `acl` ou `passwd` ont changé : redéployer
  le site seul ne déconnecte pas le module.

Fichiers générés, jamais versionnés : `secrets.env`, `device.env`, `mqtt/passwd`, `data/`.

```
cd server && nix-shell
./setup.sh                 # comptes MQTT + compte du site ; ajoute MQTT_USER/MQTT_PASS au secrets.h du firmware
./run-local.sh             # essai sur le PC : http://localhost:8000
python tools/fake_device.py          # autre terminal (nix-shell) : faux module
./deploy.sh                # envoi sur le VPS, puis sur le VPS : bash remote-setup.sh
```

Sur le VPS, seul MQTT (1883) est ouvert sur Internet ; le site écoute sur 127.0.0.1:8000 et se consulte
par un tunnel SSH depuis le PC :

    ssh -N -L 8000:127.0.0.1:8000 -i ~/.ssh/vps_ovh_file debian@151.80.87.13   # puis http://localhost:8000

Sans TLS, les mots de passe MQTT circulent en clair (le site, lui, passe dans le tunnel chiffré).
