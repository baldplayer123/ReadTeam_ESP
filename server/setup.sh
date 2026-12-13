#!/usr/bin/env bash
# À lancer en local, dans server/ : `nix-shell` (fournit mosquitto_passwd et openssl).
# Génère les comptes MQTT (serveur + module), le compte du site web, la PKI TLS, et ajoute les
# identifiants du module dans le secrets.h du firmware (fichier hors dépôt, qui contient aussi le
# PIN SIM).
#
# Idempotent : relancé avec un secrets.env existant, il ne touche ni aux comptes ni aux mots de
# passe déjà distribués, et se contente de compléter la PKI TLS si elle manque. Aucun fichier de
# clé n'est jamais régénéré : perdre pki/ca.key invaliderait les CA embarquées dans les firmwares
# déjà flashés.
#
# Usage : ./setup.sh [DEVICE_ID]        (défaut : esp32c5-01, comme app_config.h)
set -euo pipefail
cd "$(dirname "$0")"

DEVICE_ID="${1:-esp32c5-01}"
FW_SECRETS=../projet_esp32c5/components/core/include/secrets.h

# --- PKI TLS (G-08 / F11-06) : CA locale + certificat serveur, hors dépôt --------------------
PKI_DIR=pki
FW_CERT_DIR=../projet_esp32c5/components/cloud/certs
MQTT_TLS_IP="${MQTT_TLS_IP:-151.80.87.13}"          # IP du VPS = hôte de MQTT_URI (app_config.h)
MQTT_TLS_DNS="${MQTT_TLS_DNS:-esp.bald123.com}"     # SAN DNS : accès par nom (tests, futur domaine)
CA_DAYS=3650
CERT_DAYS=825                                       # durée acceptée par la plupart des vérificateurs

gen_pki() {
    mkdir -p "$PKI_DIR" mqtt "$FW_CERT_DIR"
    chmod 700 "$PKI_DIR"

    if [ -f "$PKI_DIR/ca.key" ]; then
        echo "CA TLS déjà présente (pki/ca.key) : conservée."
    else
        openssl genrsa -out "$PKI_DIR/ca.key" 4096
        openssl req -x509 -new -nodes -key "$PKI_DIR/ca.key" -sha256 -days "$CA_DAYS" \
            -subj "/CN=wardrive-mqtt-ca" -out "$PKI_DIR/ca.crt"
        echo "CA TLS créée : pki/ca.key (privée, jamais déployée ni versionnée) + pki/ca.crt (publique)."
    fi
    chmod 600 "$PKI_DIR/ca.key"

    if [ -f "$PKI_DIR/server.key" ]; then
        echo "Certificat serveur déjà présent (pki/server.key) : conservé."
    else
        openssl genrsa -out "$PKI_DIR/server.key" 2048
        openssl req -new -key "$PKI_DIR/server.key" -subj "/CN=$MQTT_TLS_IP" \
            -out "$PKI_DIR/server.csr"
        # SAN indispensable : le module se connecte à l'IP (MQTT_URI), pas au CN.
        cat > "$PKI_DIR/server.ext" <<EXT
basicConstraints = CA:FALSE
keyUsage = digitalSignature, keyEncipherment
extendedKeyUsage = serverAuth
subjectAltName = IP:$MQTT_TLS_IP, DNS:$MQTT_TLS_DNS
EXT
        openssl x509 -req -in "$PKI_DIR/server.csr" -CA "$PKI_DIR/ca.crt" \
            -CAkey "$PKI_DIR/ca.key" -CAcreateserial -days "$CERT_DAYS" -sha256 \
            -extfile "$PKI_DIR/server.ext" -out "$PKI_DIR/server.crt"
        rm -f "$PKI_DIR/server.csr" "$PKI_DIR/server.ext"
        echo "Certificat serveur créé : CN=$MQTT_TLS_IP, SAN IP:$MQTT_TLS_IP + DNS:$MQTT_TLS_DNS."
    fi
    chmod 600 "$PKI_DIR/server.key"

    # Copies aux emplacements réels d'exécution : Mosquitto résout cafile/certfile/keyfile
    # relativement à son dossier de travail (mqtt/), et EMBED_TXTFILES veut un chemin fixe dans
    # l'arborescence du composant (voir projet_esp32c5/components/cloud/CMakeLists.txt).
    install -m 644 "$PKI_DIR/ca.crt" mqtt/ca.crt
    install -m 644 "$PKI_DIR/server.crt" mqtt/server.crt
    install -m 600 "$PKI_DIR/server.key" mqtt/server.key
    install -m 644 "$PKI_DIR/ca.crt" "$FW_CERT_DIR/ca.crt"
    echo "Copies : mqtt/ (ca.crt, server.crt, server.key) et $FW_CERT_DIR/ca.crt (firmware)."
}

gen_pki

if [ -f secrets.env ]; then
    cat <<MSG
secrets.env existe déjà : comptes MQTT et identifiants du site conservés tels quels (PKI TLS
ci-dessus seulement). Pour tout régénérer : supprimez secrets.env, device.env et mqtt/passwd.
Ensuite : ./run-local.sh (essai sur le PC) ou ./deploy.sh (VPS).
MSG
    exit 0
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
  pki/          CA TLS locale (ca.key privée) + certificat serveur : jamais versionnés
  secrets.env   serveur web + compte du site : utilisateur admin, mot de passe $WEB_PASS
  device.env    mot de passe MQTT du module (aussi utilisé par tools/fake_device.py)
Ensuite : ./run-local.sh (essai sur le PC) ou ./deploy.sh (VPS).
MSG
