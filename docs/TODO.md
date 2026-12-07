# À faire / décisions en attente

## Décisions

- [ ] **Fréquence des sessions (F10, à trancher plus tard selon le besoin).** Aujourd'hui : `SCAN_INTERVAL_S` = 300 s dans `app_config.h` (prévu pour un boîtier fixe) ; 60 s pendant le développement (`CONFIG_APP_SESSION_INTERVAL_S`). Pistes mesurées (F8, F9) :
  - mode continu (intervalle 0) : une session ≈ 21 s (Wi-Fi 2 passes ≈ 10,4 s + BLE 10 s), soit un scan Wi-Fi tous les ≈ 30 m à pied, ≈ 120 m à vélo, ≈ 300 m en voiture à 50 km/h ;
  - profil « véhicule » : 1 passe Wi-Fi (≈ 5 s ; la 2e n'apporte que ≈ 12 % de réseaux), BLE 5 s ou aucun, session ≈ 10 s ;
  - réglages à rendre modifiables à distance par MQTT (F13) : intervalle, nombre de passes Wi-Fi, durée BLE.
  - Conséquences à vérifier : remplissage de la file hors ligne (F12) et volume de données 4G en continu.
