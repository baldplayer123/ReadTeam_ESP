"""Pont MQTT : écoute ecole/+/{status,wigle,sessions,ack}, publie les commandes sur ecole/<id>/cmd."""
import json
import logging
import os

import paho.mqtt.client as mqtt

import db
import wigle

log = logging.getLogger("bridge")
PREFIX = "ecole"
_client = None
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
            db.set_status(device, msg.payload.decode("utf-8", errors="replace").strip() or "?")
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


def start():
    global _client
    c = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id="wardrive-server")
    c.username_pw_set(os.environ["MQTT_USERNAME"], os.environ["MQTT_PASSWORD"])
    c.on_connect, c.on_disconnect, c.on_message = _on_connect, _on_disconnect, _on_message
    c.reconnect_delay_set(1, 30)
    c.connect_async(os.environ.get("MQTT_HOST", "127.0.0.1"), int(os.environ.get("MQTT_PORT", "1883")), keepalive=60)
    c.loop_start()
    _client = c


def stop():
    if _client:
        _client.loop_stop()
        _client.disconnect()


def send_command(device, payload):
    """Publie {"cmd":…, "rid":n} ; retourne rid. Le résultat arrive plus tard sur ack."""
    rid = db.new_cmd(device, payload)
    body = dict(payload, rid=rid)
    info = _client.publish(f"{PREFIX}/{device}/cmd", json.dumps(body), qos=1)
    if info.rc != mqtt.MQTT_ERR_SUCCESS:
        raise RuntimeError(f"publication impossible ({info.rc})")
    return rid
