"""Lecture et écriture du format WiGLE CSV 1.6 (messages ecole/<id>/wigle, F12)."""
import csv
import io

HEADER = ("MAC,SSID,AuthMode,FirstSeen,Channel,Frequency,RSSI,CurrentLatitude,CurrentLongitude,"
          "AltitudeMeters,AccuracyMeters,RCOIs,MfgrId,Type")


def _int(v):
    try:
        return int(v)
    except (TypeError, ValueError):
        return None


def _float(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def parse(payload: bytes):
    """Un message = un fichier WiGLE complet (pré-en-tête, en-tête, lignes). SSID non UTF-8 : remplacés."""
    text = payload.decode("utf-8", errors="replace")
    lines = text.splitlines()
    if len(lines) < 2 or not lines[0].startswith("WigleWifi") or lines[1].strip() != HEADER:
        raise ValueError("en-têtes WiGLE absents")
    rows = []
    for f in csv.reader(lines[2:]):
        if len(f) != 14:
            continue
        rows.append({
            "mac": f[0].lower(), "ssid": f[1], "auth": f[2], "first_seen": f[3], "channel": _int(f[4]),
            "freq": _int(f[5]), "rssi": _int(f[6]), "lat": _float(f[7]), "lon": _float(f[8]),
            "alt": _int(f[9]), "acc": _float(f[10]), "rcois": f[11], "mfgr": _int(f[12]), "type": f[13],
        })
    return rows


def export(rows, device="esp32c5"):
    out = io.StringIO()
    out.write(f"WigleWifi-1.6,appRelease=server,model=ESP32-C5,release=,device={device},display=,"
              "board=ESP32-C5-WROOM-1,brand=Espressif,star=Sol,body=3,subBody=0\n")
    out.write(HEADER + "\n")
    w = csv.writer(out, lineterminator="\n")
    for r in rows:
        w.writerow([r["mac"], r["ssid"], r["auth"], r["first_seen"], r["channel"],
                    "" if r["freq"] is None else r["freq"], r["rssi"],
                    f"{r['lat']:.7f}", f"{r['lon']:.7f}", "" if r["alt"] is None else r["alt"],
                    "" if r["acc"] is None else r["acc"], r["rcois"] or "",
                    "" if r["mfgr"] is None else r["mfgr"], r["type"]])
    return out.getvalue()
