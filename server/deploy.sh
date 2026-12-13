#!/usr/bin/env bash
# En local, après setup.sh : empaquette le serveur et l'envoie sur le VPS.
# Usage : ./deploy.sh [clé_ssh] [utilisateur@hôte] [dossier_distant]
#         (défauts : ceux de l'ancien projet redteam_esp)
set -euo pipefail
cd "$(dirname "$0")"

SSH_KEY="${1:-$HOME/.ssh/vps_ovh_file}"
HOST="${2:-debian@151.80.87.13}"
REMOTE_PATH="${3:-/home/debian/wardrive}"

for f in secrets.env mqtt/passwd mqtt/acl mqtt/ca.crt mqtt/server.crt mqtt/server.key; do
    [ -f "$f" ] || { echo "Manquant : $f (lancez ./setup.sh)" >&2; exit 1; }
done
rm -rf web/__pycache__ web/.venv

tar -czf /tmp/wardrive-server.tar.gz mqtt web secrets.env remote-setup.sh
ssh -i "$SSH_KEY" "$HOST" "mkdir -p '$REMOTE_PATH'"
scp -i "$SSH_KEY" /tmp/wardrive-server.tar.gz "$HOST:$REMOTE_PATH/"
rm -f /tmp/wardrive-server.tar.gz

echo "Envoyé sur $HOST:$REMOTE_PATH"
echo "Sur le VPS : cd $REMOTE_PATH && tar -xzf wardrive-server.tar.gz && bash remote-setup.sh"
