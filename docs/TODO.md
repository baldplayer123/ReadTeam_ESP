# À faire / décisions en attente

## Décisions

- [x] **Fréquence des sessions (F10, à trancher plus tard selon le besoin).** Aujourd'hui : `SCAN_INTERVAL_S` = 300 s dans `app_config.h` (prévu pour un boîtier fixe) ; 60 s pendant le développement (`CONFIG_APP_SESSION_INTERVAL_S`). Pistes mesurées (F8, F9) :
  - mode continu (intervalle 0) : une session ≈ 21 s (Wi-Fi 2 passes ≈ 10,4 s + BLE 10 s), soit un scan Wi-Fi tous les ≈ 30 m à pied, ≈ 120 m à vélo, ≈ 300 m en voiture à 50 km/h ;
  - profil « véhicule » : 1 passe Wi-Fi (≈ 5 s ; la 2e n'apporte que ≈ 12 % de réseaux), BLE 5 s ou aucun, session ≈ 10 s ;
  - réglages modifiables à distance par MQTT (F13) : intervalle (0 ou 60..3600 s), nombre de passes Wi-Fi (1..3), durée BLE (0 ou 3000..20000 ms) et écoute passive (Wi-Fi + BLE) — commande `config`, présets « Fixe 300 s », « Mobile continu » et « Furtif passif » dans l'onglet Commandes ; persistants en NVS (`cfg`), relus au démarrage.
  - Reste à vérifier : remplissage de la file hors ligne (F12) et volume de données 4G en continu.

## F15 — à faire

- [ ] Build debug + release puis tests F15-T1 à T9 et T11 à T14 (critères dans `docs/journal.md`),
      notamment T12 (copie privée des paramètres FIFO), T13 (annulation si le scan ne se gare pas)
      et T14 (`handshake` : hash `WPA*02*…` vérifié avec `hashcat -m 22000`).
- [ ] Portail `evil` en **réseau ouvert** : conserver une durée bornée ; les commandes
      `evil`/`deauth`/`handshake`/`pause`/`resume`/`sta` restent réservées au C2 authentifié.
- [ ] Trancher la durée d'inactivité du portail (`MAINT_TIMEOUT_S`, 600 s) selon l'usage terrain.

## Evil twin (lab)

- [ ] N'utiliser le travail `evil` que sur des réseaux et appareils autorisés (lab / engagement) ;
      la page factice remonte les identifiants en clair sur `ack` (stockés en SQLite côté C2).
- [ ] Décider si la capture doit être chiffrée/limitée côté serveur avant un usage hors lab.
- [ ] Même règle pour `handshake` : le hash `WPA*02*` publié sur `ack` permet un craquage hors
      ligne du mot de passe, il est stocké tel quel en SQLite.
