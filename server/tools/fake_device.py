"""Faux module pour tester le serveur sans la carte : mêmes topics et formats que le firmware (F11..F14).

Usage (dans server/, nix-shell) : python tools/fake_device.py [hôte] [intervalle_s]
Positions fictives autour d'un point de Lyon (aucune donnée réelle), réseaux inventés.
Répond aux commandes scan / interval / status comme le firmware.
"""
import json
import os
import random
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
        elif cmd == "status":
            rep.update(fw="fake", up_s=int(time.time() - t_boot), boots=boots, reset="POWERON", heap=81000,
                       heap_min=68000, heap_big=40000, ip=True, mqtt=True, rssi=-71, fix_age_s=3,
                       interval=interval, queue=0, ok=True)
        else:
            rep.update(ok=False, err="unknown")
    c.publish(T("ack"), json.dumps(rep), qos=1)
    print("commande", msg.payload.decode(errors="replace"), "->", rep)


c = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id=DEV)
c.username_pw_set(DEV, PASS)
c.will_set(T("status"), "offline", qos=1, retain=True)
c.on_connect, c.on_message = on_connect, on_message
c.connect(HOST, 1883, keepalive=60)
c.loop_start()
try:
    while True:
        session(c)
        wake.wait(max(interval, 5)); wake.clear()
except KeyboardInterrupt:
    c.publish(T("status"), "offline", qos=1, retain=True).wait_for_publish(5)
    c.disconnect()
