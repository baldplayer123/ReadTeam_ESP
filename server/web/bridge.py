"""Pont MQTT : écoute ecole/+/{status,wigle,sessions,ack}, publie les commandes sur ecole/<id>/cmd."""
import json
import logging
import os
import threading

import paho.mqtt.client as mqtt

import db
import wigle

log = logging.getLogger("bridge")
PREFIX = "ecole"
STATUS_POLL_S = int(os.environ.get("STATUS_POLL_S", "60"))   # 0 : pas de demande automatique d'état
_client = None
_stop = threading.Event()
connected = False


def _on_connect(client, userdata, flags, reason_code, properties):
    global connected
    connected = not reason_code.is_failure
    if connected:
        log.info("connecté au broker")
        for t in ("status", "wigle", "sessions", "ack"):
            client.subscribe(f"{PREFIX}/+/{t}", qos=1)
    else:
        log.error("connexion refusée par le broker : %s", reason_code)


def _on_disconnect(client, userdata, flags, reason_code, properties):
    global connected
    connected = False
    log.warning("déconnecté du broker : %s", reason_code)


def _on_message(client, userdata, msg):
    parts = msg.topic.split("/")
    if len(parts) != 3 or parts[0] != PREFIX:
        return
    device, kind = parts[1], parts[2]
    try:
        if kind == "status":
            st = msg.payload.decode("utf-8", errors="replace").strip() or "?"
            db.set_status(device, st)
            if st == "online" and STATUS_POLL_S:
                _send(device, {"cmd": "status"}, auto=True)          # remplit la fiche du module
        elif kind == "wigle":
            rows = wigle.parse(msg.payload)
            new = db.add_observations(device, rows)
            log.info("%s : message WiGLE, %d lignes (%d nouvelles)", device, len(rows), new)
        elif kind == "sessions":
            s = json.loads(msg.payload)
            db.add_session(device, s)
            log.info("%s : session #%s (%s lignes)", device, s.get("id"), s.get("rows"))
        elif kind == "ack":
            db.add_ack(device, json.loads(msg.payload))
    except (ValueError, KeyError) as e:          # JSON ou CSV invalide : on journalise, on continue
        log.warning("%s : message %s illisible (%s)", device, kind, e)


def _poll():
    """Demande l'état des modules en ligne toutes les STATUS_POLL_S secondes (≈ 600 o par réponse)."""
    while not _stop.wait(STATUS_POLL_S):
        if not connected:
            continue
        for d in db.devices():
            if d["status"] == "online":
                try:
                    _send(d["id"], {"cmd": "status"}, auto=True)
                except RuntimeError as e:
                    log.warning("%s : demande d'état impossible (%s)", d["id"], e)


def start():
    global _client
    c = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id="wardrive-server")
    c.username_pw_set(os.environ["MQTT_USERNAME"], os.environ["MQTT_PASSWORD"])
    c.on_connect, c.on_disconnect, c.on_message = _on_connect, _on_disconnect, _on_message
    c.reconnect_delay_set(1, 30)
    c.connect_async(os.environ.get("MQTT_HOST", "127.0.0.1"), int(os.environ.get("MQTT_PORT", "1883")), keepalive=60)
    c.loop_start()
    _client = c
    if STATUS_POLL_S:
        threading.Thread(target=_poll, name="status-poll", daemon=True).start()


def stop():
    _stop.set()
    if _client:
        _client.loop_stop()
        _client.disconnect()


def send_command(device, payload):
    """Commande de l'utilisateur : publie {"cmd":…, "rid":n} ; retourne rid. Résultat plus tard sur ack."""
    return _send(device, payload, auto=False)


def _send(device, payload, auto):
    rid = db.new_cmd(device, payload, auto)
    body = dict(payload, rid=rid)
    info = _client.publish(f"{PREFIX}/{device}/cmd", json.dumps(body), qos=1)
    if info.rc != mqtt.MQTT_ERR_SUCCESS:
        raise RuntimeError(f"publication impossible ({info.rc})")
    return rid
