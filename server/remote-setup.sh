#!/usr/bin/env bash
# SUR LE VPS, dans le dossier extrait : (re)lance Mosquitto et le serveur web dans Docker.
set -euo pipefail
cd "$(dirname "$0")"

# Le listener TLS du mosquitto.conf référence ces fichiers : sans eux, Mosquitto refuse de démarrer
# (et coupe donc aussi la démo sur 1883). Contrôle avant de toucher au broker en marche.
for f in mqtt/ca.crt mqtt/server.crt mqtt/server.key mqtt/passwd mqtt/acl; do
    [ -f "$f" ] || { echo "Manquant : $f (lancez ./setup.sh en local, puis ./deploy.sh)" >&2; exit 1; }
done

command -v docker >/dev/null || curl -fsSL https://get.docker.com | sudo sh

# L'ancien projet redteam_esp occupait le port 1883 (en local) et 8883 : ses conteneurs sont
# arrêtés pour libérer les ports. Ils ne sont PAS supprimés de l'image ni de leurs données.
for c in redteam-esp-mosquitto redteam-esp-server; do
    if sudo docker ps -q -f "name=^${c}\$" | grep -q .; then
        echo "Arrêt de l'ancien conteneur $c (projet redteam_esp)"
        sudo docker stop "$c" >/dev/null
        sudo docker update --restart=no "$c" >/dev/null
    fi
done
sudo systemctl disable --now mosquitto 2>/dev/null || true   # mosquitto de l'hôte : conflit de port

chmod 600 mqtt/passwd mqtt/acl secrets.env mqtt/server.key

# Broker recréé seulement si sa configuration a changé : le recréer coupe le module (reconnexion,
# messages en vol renvoyés). Un redéploiement du site seul ne touche donc pas au broker. Les
# certificats font partie de l'empreinte : les renouveler (setup.sh) recrée le broker.
MQTT_SUM=$(cat mqtt/mosquitto.conf mqtt/acl mqtt/passwd mqtt/ca.crt mqtt/server.crt | sha256sum | cut -d' ' -f1)
if sudo docker ps -q -f name=^wardrive-mosquitto$ | grep -q . && [ "$(cat .mqtt.sum 2>/dev/null)" = "$MQTT_SUM" ]; then
    echo "Broker inchangé : laissé en marche."
else
    sudo docker rm -f wardrive-mosquitto >/dev/null 2>&1 || true
    sudo docker run -d --name wardrive-mosquitto \
        --network host --restart unless-stopped \
        --user "$(id -u):$(id -g)" \
        -v "$PWD/mqtt:/mosquitto/config:ro" -w /mosquitto/config \
        eclipse-mosquitto:2
    echo "$MQTT_SUM" > .mqtt.sum
    echo "Broker (re)créé."
fi

sudo docker build -t wardrive-web web/
sudo docker rm -f wardrive-web >/dev/null 2>&1 || true
sudo docker run -d --name wardrive-web \
    --network host --restart unless-stopped \
    --env-file secrets.env -e DATA_DIR=/data \
    -v wardrive-data:/data \
    wardrive-web

if sudo ufw status 2>/dev/null | grep -q "Status: active"; then
    sudo ufw allow 1883/tcp >/dev/null
    sudo ufw allow 8883/tcp >/dev/null
    sudo ufw delete allow 8000/tcp >/dev/null 2>&1 || true
    echo "ufw : ports 1883 (clair) et 8883 (TLS) ouverts ; 8000 (site) fermé."
fi

echo
echo "MQTT : 0.0.0.0:1883 (Internet, mot de passe, sans TLS) et 0.0.0.0:8883 (TLS, certificat vérifié)"
echo "Site : 127.0.0.1:8000 (VPS seulement) ; depuis le PC : ssh -N -L 8000:127.0.0.1:8000 <vps> puis http://localhost:8000"
echo "Vérif : ss -lntp | grep -E ':1883|:8883|:8000'   (8000 doit être sur 127.0.0.1) ; logs : sudo docker logs -f wardrive-web"
