#!/usr/bin/env bash
# À lancer UNE fois, en local, dans server/ : `nix-shell` (fournit mosquitto_passwd et openssl).
# Génère les comptes MQTT (serveur + module), le compte du site web, et ajoute les identifiants
# du module dans le secrets.h du firmware (fichier hors dépôt, qui contient aussi le PIN SIM).
#
# Usage : ./setup.sh [DEVICE_ID]        (défaut : esp32c5-01, comme app_config.h)
set -euo pipefail
cd "$(dirname "$0")"

DEVICE_ID="${1:-esp32c5-01}"
FW_SECRETS=../projet_esp32c5/components/core/include/secrets.h

if [ -f secrets.env ]; then
    echo "secrets.env existe déjà : supprimez secrets.env, device.env et mqtt/passwd pour tout régénérer." >&2
    exit 1
fi

SERVER_PASS=$(openssl rand -hex 16)
DEVICE_PASS=$(openssl rand -hex 16)
WEB_PASS=$(openssl rand -hex 12)

mosquitto_passwd -b -c mqtt/passwd server "$SERVER_PASS"
mosquitto_passwd -b mqtt/passwd "$DEVICE_ID" "$DEVICE_PASS"
chmod 600 mqtt/passwd

if ! grep -q "^user $DEVICE_ID\$" mqtt/acl; then
    cat >> mqtt/acl <<ACL

user $DEVICE_ID
topic write ecole/$DEVICE_ID/status
topic write ecole/$DEVICE_ID/wigle
topic write ecole/$DEVICE_ID/sessions
topic write ecole/$DEVICE_ID/ack
topic write ecole/$DEVICE_ID/ext
topic read ecole/$DEVICE_ID/cmd
ACL
fi

# Format KEY=VALUE brut : lu par `docker run --env-file` et par run-local.sh.
cat > secrets.env <<ENV
MQTT_HOST=127.0.0.1
MQTT_PORT=1883
MQTT_USERNAME=server
MQTT_PASSWORD=$SERVER_PASS
WEB_USER=admin
WEB_PASSWORD=$WEB_PASS
ENV
cat > device.env <<ENV
DEVICE_ID=$DEVICE_ID
DEVICE_PASSWORD=$DEVICE_PASS
ENV
chmod 600 secrets.env device.env

if [ -f "$FW_SECRETS" ]; then
    if grep -q "^#define MQTT_PASS" "$FW_SECRETS"; then
        echo "MQTT_PASS déjà défini dans $FW_SECRETS : non modifié (mot de passe du module : device.env)."
    else
        printf '\n#define MQTT_USER            "%s"\n#define MQTT_PASS            "%s"\n' "$DEVICE_ID" "$DEVICE_PASS" >> "$FW_SECRETS"
        echo "Identifiants MQTT du module ajoutés à $FW_SECRETS (hors dépôt)."
    fi
else
    echo "ATTENTION : $FW_SECRETS absent ; identifiants du module dans device.env."
fi

cat <<MSG

Prêt.
  mqtt/passwd   comptes MQTT « server » et « $DEVICE_ID » (hors dépôt)
  secrets.env   serveur web + compte du site : utilisateur admin, mot de passe $WEB_PASS
  device.env    mot de passe MQTT du module (aussi utilisé par tools/fake_device.py)
Ensuite : ./run-local.sh (essai sur le PC) ou ./deploy.sh (VPS).
MSG
