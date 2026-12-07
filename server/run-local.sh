#!/usr/bin/env bash
# Essai sur le PC, dans `nix-shell` : Mosquitto + site sur http://localhost:8000 (Ctrl+C arrête tout).
# Faux module dans un autre terminal : nix-shell --run 'python tools/fake_device.py'
set -euo pipefail
cd "$(dirname "$0")"
[ -f secrets.env ] || { echo "Lancez d'abord ./setup.sh" >&2; exit 1; }

set -a; . ./secrets.env; set +a
export DATA_DIR="$PWD/data"
mkdir -p "$DATA_DIR"

(cd mqtt && exec mosquitto -c mosquitto.conf) &
MOSQ=$!
trap 'kill $MOSQ 2>/dev/null' EXIT
sleep 1
cd web && exec python -m uvicorn app:app --host 127.0.0.1 --port 8000
