"""Pont MQTT : écoute ecole/+/{status,wigle,sessions,ack,ext}, publie les commandes sur ecole/<id>/cmd.

Expose aussi un bus d'événements (files thread-safe) consommé par le flux SSE de l'API web.
"""
import json
import logging
import os
import queue
import threading
import time

import paho.mqtt.client as mqtt

import db
import wigle

log = logging.getLogger("bridge")
PREFIX = "ecole"
STATUS_POLL_S = int(os.environ.get("STATUS_POLL_S", "60"))   # 0 : pas de demande automatique d'état
EXT_MSG_MAX = 4096                                           # garde-fou mémoire sur les messages « ext »
_client = None
_stop = threading.Event()
connected = False

# ---- Bus d'événements vers les clients SSE ----
_subscribers = set()
_sub_lock = threading.Lock()


def subscribe():
    q = queue.Queue(maxsize=256)
    with _sub_lock:
        _subscribers.add(q)
    return q


def unsubscribe(q):
    with _sub_lock:
        _subscribers.discard(q)


def publish(event):
    with _sub_lock:
        subs = list(_subscribers)
    for q in subs:
        try:
            q.put_nowait(event)
        except queue.Full:          # client trop lent : on jette l'événement
            pass


def _on_connect(client, userdata, flags, reason_code, properties):
    global connected
    connected = not reason_code.is_failure
    if connected:
        log.info("connecté au broker")
        for t in ("status", "wigle", "sessions", "ack", "ext"):
            client.subscribe(f"{PREFIX}/+/{t}", qos=1)
        publish({"type": "broker", "connected": True})
    else:
        log.error("connexion refusée par le broker : %s", reason_code)


def _on_disconnect(client, userdata, flags, reason_code, properties):
    global connected
    connected = False
    log.warning("déconnecté du broker : %s", reason_code)
    publish({"type": "broker", "connected": False})


def _handle_ext(device, raw):
    """Alerte « ext » : le résumé BLE est conservé en mémoire bornée puis diffusé sur le flux SSE.

    Un message illisible est seulement journalisé : le flux des autres modules doit continuer.
    """
    if len(raw) > EXT_MSG_MAX:
        log.warning("%s : alerte ext ignorée, message trop long (%d o)", device, len(raw))
        return
    try:
        payload = json.loads(raw)
    except ValueError as e:
        log.warning("%s : alerte ext ignorée, JSON invalide (%s)", device, e)
        return
    if not isinstance(payload, dict):
        log.warning("%s : alerte ext ignorée, objet JSON attendu", device)
        return
    if payload.get("cmd") != "ble_alerts":
        log.debug("%s : alerte ext ignorée, commande %r inconnue", device, payload.get("cmd"))
        return
    entry = db.add_ext(device, payload)
    log.info("%s : alertes BLE reçues (%s suspect(s), mode %s)",
             device, payload.get("suspects"), payload.get("mode"))
    publish({"type": "ext", "device": device, "payload": payload,
             "received_at": entry["received_at"]})


def _on_message(client, userdata, msg):
    parts = msg.topic.split("/")
    if len(parts) != 3 or parts[0] != PREFIX:
        return
    device, kind = parts[1], parts[2]
    try:
        if kind == "status":
            st = msg.payload.decode("utf-8", errors="replace").strip() or "?"
            db.set_status(device, st)
            publish({"type": "status", "device": device, "status": st})
            if st == "online" and STATUS_POLL_S:
                _send(device, {"cmd": "status"}, auto=True)          # remplit la fiche du module
        elif kind == "wigle":
            rows = wigle.parse(msg.payload)
            new = db.add_observations(device, rows)
            log.info("%s : message WiGLE, %d lignes (%d nouvelles)", device, len(rows), new)
            publish({"type": "net", "device": device, "new": new})
        elif kind == "sessions":
            s = json.loads(msg.payload)
            db.add_session(device, s)
            log.info("%s : session #%s (%s lignes)", device, s.get("id"), s.get("rows"))
            publish({"type": "session", "device": device, "id": s.get("id"), "rows": s.get("rows")})
        elif kind == "ack":
            payload = json.loads(msg.payload)
            n = db.add_ack(device, payload)
            rid = payload.get("rid") if isinstance(payload, dict) else None
            if not db.cmd_auto(rid):                                  # les demandes d'état auto ne notifient pas
                publish({"type": "ack", "n": n, "device": device, "rid": rid,
                         "payload": payload, "received_at": time.time()})
        elif kind == "ext":
            _handle_ext(device, msg.payload)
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
    if not auto:
        publish({"type": "cmd", "device": device, "rid": rid, "payload": payload})
    return rid
