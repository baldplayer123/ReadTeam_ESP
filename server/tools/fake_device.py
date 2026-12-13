"""Faux module pour tester le serveur sans la carte : mêmes topics et formats que le firmware (F11..F15).

Usage (dans server/, nix-shell) : python tools/fake_device.py [hôte] [intervalle_s]
Positions fictives autour d'un point de Lyon (aucune donnée réelle), réseaux inventés.
Répond aux commandes scan / interval / config / status et aux travaux radio F15
(evil, deauth, pmkid, handshake, pause, sta, lan) comme le firmware.
"""
import hashlib
import json
import os
import random
import re
import sys
import threading
import time
from datetime import datetime, timezone

import paho.mqtt.client as mqtt

HERE = os.path.dirname(os.path.abspath(__file__))
env = dict(l.strip().split("=", 1) for l in open(os.path.join(HERE, "..", "device.env")) if "=" in l)
DEV, PASS = env["DEVICE_ID"], env["DEVICE_PASSWORD"]
HOST = sys.argv[1] if len(sys.argv) > 1 else "127.0.0.1"
interval = int(sys.argv[2]) if len(sys.argv) > 2 else 20
T = lambda x: f"ecole/{DEV}/{x}"
HDR = ("WigleWifi-1.6,appRelease=fake,model=ESP32-C5,release=fake,device=" + DEV +
       ",display=,board=ESP32-C5-WROOM-1,brand=Espressif,star=Sol,body=3,subBody=0\n"
       "MAC,SSID,AuthMode,FirstSeen,Channel,Frequency,RSSI,CurrentLatitude,CurrentLongitude,"
       "AltitudeMeters,AccuracyMeters,RCOIs,MfgrId,Type\n")

rnd = random.Random(42)
mac = lambda: ":".join(f"{rnd.randrange(256):02x}" for _ in range(6))
AUTH = ["[WPA2-PSK-CCMP][ESS]", "[WPA2-PSK-CCMP][WPA3-SAE-CCMP][ESS]", "[ESS]", "[WPA2-PSK-CCMP][WPS][ESS]"]
WIFI = [(mac(), f"Box-{rnd.randrange(1000, 9999)}" if rnd.random() > .1 else "", rnd.choice(AUTH),
         rnd.choice([1, 6, 11, 36, 44, 100, 149])) for _ in range(60)]
WIFI.append((mac(), 'Café, "libre"', "[ESS]", 6))
BLE = [(mac(), rnd.choice(["", "", "Pixel 8", "JBL Flip", "Galaxy Watch"]), rnd.choice([76, 117, 6, 224, None]))
       for _ in range(80)]

lat, lon = 45.7578, 4.8320          # point fictif
sid, boots, t_boot, wake = 0, 1, time.time(), threading.Event()

# F15 : travaux radio sérialisés par un seul ouvrier. Les délais restent courts pour les tests.
SIM_S = {"evil": 2.0, "deauth": 1.2, "pmkid": 1.6, "handshake": 1.6, "sta": 1.2, "lan": 1.8}
wifi_passes, ble_ms, passive_only = 2, 10000, False
job_cond = threading.Condition()
job_queue, job_current, job_cancel = [], None, None
job_gen, radio_shutdown = 0, False
MAC_RE = re.compile(r"([0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}")


def _hex_bytes(seed, n):
    out, i = b"", 0
    while len(out) < n:
        out += hashlib.sha256(f"{seed}:{i}".encode()).digest()
        i += 1
    return out[:n].hex()


def _fake_mac(seed):
    raw = bytearray.fromhex(_hex_bytes(seed, 6))
    raw[0] = (raw[0] | 0x02) & 0xfe                 # MAC locale, jamais un vrai matériel
    return ":".join(f"{b:02x}" for b in raw)


def _pmkid_result(job):
    bssid, ssid = job["bssid"], job["ssid"]
    bh = bssid.replace(":", "")
    sta = _fake_mac(f"sta:{bh}:{ssid}")
    line = (f"WPA*01*{_hex_bytes('pmkid:' + bh + ':' + ssid, 16)}*{bh}*"
            f"{sta.replace(':', '')}*{ssid.encode().hex()}***01")
    return {"cmd": "pmkid", "ok": True, "bssid": bssid, "ssid": ssid, "hc22000": line}


def _handshake_result(job):
    bssid, ssid = job["bssid"], job["ssid"]
    bh = bssid.replace(":", "")
    sta = _fake_mac(f"hs-sta:{bh}:{ssid}")
    mic = _hex_bytes(f"mic:{bh}:{ssid}", 16)
    anonce = _hex_bytes(f"anonce:{bh}:{ssid}", 32)
    eapol = _hex_bytes(f"eapol:{bh}:{ssid}", 128)
    line = (f"WPA*02*{mic}*{bh}*{sta.replace(':', '')}*{ssid.encode().hex()}*"
            f"{anonce}*{eapol}*00")
    return {"cmd": "handshake", "bssid": bssid, "ssid": ssid, "sta": sta, "hash": line}


def _lan_result(job):
    """Résumé d'inventaire LAN (mêmes champs que le firmware : hôtes, ports, isolation)."""
    seed, pick = job["ssid"], random.Random(job["ssid"])
    ports = [22, 53, 80, 443, 445, 3389, 8080, 8443]
    subnet = f"192.168.{pick.randrange(0, 4)}"
    gw = f"{subnet}.1"
    hosts = [{"ip": gw, "mac": _fake_mac("gw:" + seed), "gw": True,
              "ports": sorted(pick.sample(ports, pick.randrange(1, 4)))}]
    for n in range(pick.randrange(0, 4)):
        hosts.append({"ip": f"{subnet}.{pick.randrange(2, 250)}", "mac": _fake_mac(f"hôte:{seed}:{n}"),
                      "gw": False, "ports": sorted(pick.sample(ports, pick.randrange(0, 3)))})
    return {"cmd": "lan", "ok": True, "ssid": seed, "ip": f"{subnet}.{pick.randrange(20, 200)}",
            "mask": "255.255.255.0", "prefix": 24, "gw": gw, "dns": [gw, "9.9.9.9"],
            "gw_seen": True, "isolation": "probable" if len(hosts) == 1 else "non",
            "scanned": 253, "found": len(hosts),
            "open": sum(len(h["ports"]) for h in hosts), "hosts": hosts}


def _emit(job, payload):
    """Publie un artefact seulement si ce travail est toujours le travail courant."""
    with job_cond:
        if radio_shutdown or job_current is not job or job["gen"] != job_gen:
            return False
        c.publish(T("ack"), json.dumps(payload), qos=1)
        return True


def _finish_job(job):
    global job_current, job_cancel
    with job_cond:
        if job_current is not job:
            return
        job_current, job_cancel = None, None
        job_cond.notify_all()
        if not radio_shutdown:
            c.publish(T("ack"), json.dumps({"cmd": "job", "job": job["name"],
                                            "ok": True, "err": "ESP_OK"}), qos=1)


def _run_job(job):
    name, cancel = job["name"], job["cancel"]
    if name == "pause":
        cancel.wait()                                # repris par resume / arrêt du module
        return
    if name == "evil":
        if cancel.wait(SIM_S["evil"] / 2):
            return
        # Événement du portail : cmd "capture" pour les identifiants, pas une commande WPA.
        if not _emit(job, {"cmd": "capture", "ssid": job["ssid"],
                           "user": "invite", "pass": "demo-2024"}):
            return
        cancel.wait(SIM_S["evil"] / 2)
        return
    if cancel.wait(SIM_S[name]):
        return
    if name == "pmkid":
        _emit(job, _pmkid_result(job))
    elif name == "handshake":
        _emit(job, _handshake_result(job))
    elif name == "lan":
        _emit(job, _lan_result(job))


def _radio_worker():
    global job_current, job_cancel
    while True:
        with job_cond:
            while not job_queue and not radio_shutdown:
                job_cond.wait()
            if radio_shutdown:
                return
            job = job_queue.pop(0)
            if job["gen"] != job_gen:               # travail invalidé par un resume
                continue
            job_current = job
            job_cancel = threading.Event()
            job["cancel"] = job_cancel
        _run_job(job)
        _finish_job(job)


def _submit_job(job):
    with job_cond:
        if radio_shutdown:
            return False
        job["gen"] = job_gen
        job_queue.append(job)
        job_cond.notify()
        return True


def _stop_current():
    """resume : invalide la file et les artefacts différés ; l'ouvrier solde le travail courant."""
    global job_gen
    with job_cond:
        job_gen += 1
        job_queue.clear()
        if job_cancel is not None:
            job_cancel.set()
        job_cond.notify_all()


def _radio_state():
    with job_cond:
        name = job_current["name"] if job_current else None
        queued = len(job_queue)
    return name, queued


def _int_in(value, low, high):
    return isinstance(value, int) and not isinstance(value, bool) and low <= value <= high


def _job_request(cmd, req):
    if cmd == "pause":
        return {"name": "pause"}
    if cmd == "evil":
        ssid, nat = req.get("ssid"), req.get("nat", False)
        if not isinstance(ssid, str) or not 1 <= len(ssid.encode("utf-8", "replace")) <= 32:
            return None
        if not isinstance(nat, bool):
            return None
        dur = req.get("dur")
        if dur is not None and not _int_in(dur, 1, 86400):
            return None
        return {"name": "evil", "ssid": ssid, "dur": dur or 0, "nat": nat}
    if cmd == "deauth":
        bssid, ch, dur, sta = req.get("bssid"), req.get("ch"), req.get("dur"), req.get("sta")
        if not isinstance(bssid, str) or not MAC_RE.fullmatch(bssid) or not _int_in(ch, 1, 196):
            return None
        if dur is not None and not _int_in(dur, 1, 60):
            return None
        if sta is not None and (not isinstance(sta, str) or not MAC_RE.fullmatch(sta)):
            return None
        return {"name": "deauth", "bssid": bssid.lower(), "ch": ch, "dur": dur or 15,
                "sta": sta.lower() if sta else None}
    if cmd in ("pmkid", "handshake"):
        bssid, ssid, ch, dur = req.get("bssid"), req.get("ssid"), req.get("ch"), req.get("dur")
        if not isinstance(bssid, str) or not MAC_RE.fullmatch(bssid) or not _int_in(ch, 1, 196):
            return None
        if not isinstance(ssid, str) or not 1 <= len(ssid.encode("utf-8", "replace")) <= 32:
            return None
        if dur is not None and not _int_in(dur, 1, 60):
            return None
        return {"name": cmd, "bssid": bssid.lower(), "ssid": ssid, "ch": ch, "dur": dur or 0}
    if cmd == "sta":
        ssid, password = req.get("ssid"), req.get("pass")
        if not isinstance(ssid, str) or not 1 <= len(ssid.encode("utf-8", "replace")) <= 32:
            return None
        if password is not None and (not isinstance(password, str) or len(password) > 63):
            return None
        return {"name": "sta", "ssid": ssid, "pass": password or ""}
    if cmd == "lan":
        ssid, password, dur = req.get("ssid"), req.get("pass"), req.get("dur")
        if not isinstance(ssid, str) or not 1 <= len(ssid.encode("utf-8", "replace")) <= 32:
            return None
        if password is not None and (not isinstance(password, str) or len(password) > 63):
            return None
        if dur is not None and not _int_in(dur, 10, 120):
            return None
        return {"name": "lan", "ssid": ssid, "pass": password or "", "dur": dur or 60}
    return None


def _config_request(req):
    global interval, wifi_passes, ble_ms, passive_only
    for key in ("interval", "wifi_passes", "ble_ms", "passive_only"):
        if key not in req:
            continue
        value = req[key]
        if key == "passive_only":
            if not isinstance(value, bool):
                return None
        elif key == "wifi_passes":
            if not _int_in(value, 1, 3):
                return None
        elif key == "ble_ms":
            if not _int_in(value, 0, 20000) or (value != 0 and value < 3000):
                return None
        elif not _int_in(value, 0, 3600) or (value != 0 and value < 60):
            return None
    if "interval" in req:
        interval = req["interval"]
    if "wifi_passes" in req:
        wifi_passes = req["wifi_passes"]
    if "ble_ms" in req:
        ble_ms = req["ble_ms"]
    if "passive_only" in req:
        passive_only = req["passive_only"]
    return {"interval": interval, "wifi_passes": wifi_passes, "ble_ms": ble_ms,
            "passive_only": passive_only}


def freq(ch):
    return 2484 if ch == 14 else 2407 + 5 * ch if ch <= 14 else 5000 + 5 * ch


def session(c):
    global sid, lat, lon
    sid += 1
    start = int(time.time())
    fixes = []
    for i in range(3):
        lat += rnd.uniform(-.0008, .0008); lon += rnd.uniform(-.0008, .0008)
        fixes.append({"valid": True, "t_off": i * 10, "lat": round(lat, 6), "lon": round(lon, 6)})
    stamp = datetime.fromtimestamp(start, timezone.utc).strftime("%Y-%m-%d %H:%M:%S")
    rows = []
    for m, ssid, auth, ch in rnd.sample(WIFI, rnd.randrange(25, 45)):
        s = '"' + ssid.replace('"', '""') + '"' if any(x in ssid for x in ',"') else ssid
        rows.append(f"{m},{s},{auth},{stamp},{ch},{freq(ch)},{rnd.randrange(-92, -40)},"
                    f"{lat + rnd.uniform(-3e-4, 3e-4):.7f},{lon + rnd.uniform(-3e-4, 3e-4):.7f},170,10.0,,,WIFI")
    for m, name, mf in rnd.sample(BLE, rnd.randrange(30, 60)):
        rows.append(f"{m},{name},Misc [LE],{stamp},0,,{rnd.randrange(-98, -50)},"
                    f"{lat:.7f},{lon:.7f},170,10.0,,{'' if mf is None else mf},BLE")
    parts = 0
    for i in range(0, len(rows), 30):                       # ~ découpage en messages ≤ 4 Ko
        c.publish(T("wigle"), HDR + "\n".join(rows[i:i + 30]) + "\n", qos=1).wait_for_publish(10)
        parts += 1
    nw = sum(r.endswith("WIFI") for r in rows)
    c.publish(T("sessions"), json.dumps({"id": sid, "t": start, "dur_ms": rnd.randrange(19000, 23000), "fix": fixes,
              "wifi": nw, "wifi_ign": 0, "ble": len(rows) - nw, "ble_ign": 0, "rows": len(rows), "nofix": 0,
              "parts": parts}), qos=1).wait_for_publish(10)
    print(f"session #{sid} : {len(rows)} lignes en {parts} messages")


def on_connect(c, u, f, rc, p):
    print("connecté :", rc)
    c.publish(T("status"), "online", qos=1, retain=True)
    c.subscribe(T("cmd"), qos=1)


def on_message(c, u, msg):
    global interval
    rep = {}
    try:
        req = json.loads(msg.payload)
        if "rid" in req:
            rep["rid"] = req["rid"]
        cmd = req.get("cmd")
        if not isinstance(cmd, str):
            raise ValueError
    except ValueError:
        rep.update(ok=False, err="json")
    else:
        rep["cmd"] = cmd
        if cmd == "scan":
            wake.set(); rep["ok"] = True
        elif cmd == "interval":
            s = req.get("s")
            if isinstance(s, int) and not isinstance(s, bool) and (s == 0 or 60 <= s <= 3600):
                interval = s; rep.update(s=s, ok=True); wake.set()
            else:
                rep.update(ok=False, err="range")
        elif cmd == "config":
            cfg = _config_request(req)
            if cfg is None:
                rep.update(ok=False, err="range")
            else:
                rep.update(cfg, ok=True); wake.set()
        elif cmd == "status":
            radio, queued = _radio_state()
            rep.update(fw="fake", up_s=int(time.time() - t_boot), boots=boots, reset="POWERON", heap=81000,
                       heap_min=68000, heap_big=40000, ip=True, mqtt=True, rssi=-71, fix_age_s=3,
                       interval=interval, wifi_passes=wifi_passes, ble_ms=ble_ms,
                       passive_only=passive_only, queue=queued, ok=True)
            if radio:
                rep["radio"] = radio
        elif cmd in ("evil", "deauth", "pmkid", "handshake", "pause", "sta"):
            job = _job_request(cmd, req)
            if job is None:
                rep.update(ok=False, err="ESP_ERR_INVALID_ARG")
            else:
                _submit_job(job)
                rep.update(ok=True, state="pending")
                if cmd == "evil":
                    rep["nat"] = job["nat"]
        elif cmd == "resume":
            _stop_current(); rep["ok"] = True
        else:
            rep.update(ok=False, err="unknown")
    c.publish(T("ack"), json.dumps(rep), qos=1)
    print("commande", msg.payload.decode(errors="replace"), "->", rep)


c = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id=DEV)
c.username_pw_set(DEV, PASS)
c.will_set(T("status"), "offline", qos=1, retain=True)
c.on_connect, c.on_message = on_connect, on_message
radio_thread = threading.Thread(target=_radio_worker, name="radio-sim", daemon=True)
radio_thread.start()
c.connect(HOST, 1883, keepalive=60)
c.loop_start()
try:
    while True:
        session(c)
        wake.wait(max(interval, 5)); wake.clear()
except KeyboardInterrupt:
    pass
finally:
    with job_cond:
        radio_shutdown = True
        job_gen += 1
        job_queue.clear()
        if job_cancel is not None:
            job_cancel.set()
        job_current, job_cancel = None, None
        job_cond.notify_all()
    radio_thread.join(2)
    c.publish(T("status"), "offline", qos=1, retain=True).wait_for_publish(5)
    c.disconnect()
    c.loop_stop()
