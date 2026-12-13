"""Base SQLite : modules, sessions, observations WiGLE, réseaux agrégés, commandes et réponses.

Les alertes « ext » des modules restent en mémoire bornée (aucune table, aucune migration).
"""
import json
import os
import sqlite3
import threading
import time
from collections import deque

_PATH = os.path.join(os.environ.get("DATA_DIR", "."), "wardrive.db")
EXT_KEEP = 50                     # plafond strict : 50 dernières alertes « ext » par module
_lock = threading.Lock()
_db = sqlite3.connect(_PATH, check_same_thread=False)
_db.row_factory = sqlite3.Row
_db.executescript("""
PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS devices (
    id TEXT PRIMARY KEY, status TEXT, status_at REAL, last_msg_at REAL, state TEXT, state_at REAL);
CREATE TABLE IF NOT EXISTS sessions (
    device TEXT, id INTEGER, t INTEGER, dur_ms INTEGER, fix TEXT, wifi INTEGER, wifi_ign INTEGER,
    ble INTEGER, ble_ign INTEGER, rows INTEGER, nofix INTEGER, parts INTEGER, received_at REAL,
    PRIMARY KEY (device, id));
CREATE TABLE IF NOT EXISTS obs (
    device TEXT, mac TEXT, type TEXT, ssid TEXT, auth TEXT, first_seen TEXT, channel INTEGER,
    freq INTEGER, rssi INTEGER, lat REAL, lon REAL, alt INTEGER, acc REAL, rcois TEXT, mfgr INTEGER,
    received_at REAL, UNIQUE (device, mac, type, first_seen));
CREATE TABLE IF NOT EXISTS nets (
    mac TEXT, type TEXT, ssid TEXT, auth TEXT, channel INTEGER, freq INTEGER, mfgr INTEGER,
    best_rssi INTEGER, lat REAL, lon REAL, first_seen TEXT, last_seen TEXT, seen INTEGER,
    last_device TEXT, updated_at REAL, PRIMARY KEY (mac, type));
CREATE TABLE IF NOT EXISTS cmds (rid INTEGER PRIMARY KEY AUTOINCREMENT, device TEXT, payload TEXT, sent_at REAL,
    auto INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS acks (n INTEGER PRIMARY KEY AUTOINCREMENT, device TEXT, rid INTEGER,
    payload TEXT, received_at REAL);
CREATE INDEX IF NOT EXISTS nets_updated ON nets (updated_at);
""")
if "auto" not in [r[1] for r in _db.execute("PRAGMA table_info(cmds)")]:      # base créée avant la colonne
    _db.execute("ALTER TABLE cmds ADD COLUMN auto INTEGER DEFAULT 0")


def _rows(sql, args=()):
    with _lock:
        return [dict(r) for r in _db.execute(sql, args).fetchall()]


def _touch(device, now):
    _db.execute("INSERT INTO devices (id, last_msg_at) VALUES (?, ?) "
                "ON CONFLICT(id) DO UPDATE SET last_msg_at = excluded.last_msg_at", (device, now))


def set_status(device, status):
    now = time.time()
    with _lock, _db:
        _touch(device, now)
        _db.execute("UPDATE devices SET status = ?, status_at = ? WHERE id = ?", (status, now, device))


def add_session(device, s):
    now = time.time()
    with _lock, _db:
        _touch(device, now)
        _db.execute("INSERT OR REPLACE INTO sessions VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)", (
            device, s.get("id"), s.get("t"), s.get("dur_ms"), json.dumps(s.get("fix", [])),
            s.get("wifi"), s.get("wifi_ign"), s.get("ble"), s.get("ble_ign"),
            s.get("rows"), s.get("nofix"), s.get("parts"), now))


def add_observations(device, rows):
    """Lignes WiGLE d'un message ; doublons (renvoi QoS 1) ignorés. Retourne le nombre de nouvelles."""
    now, new = time.time(), 0
    with _lock, _db:
        _touch(device, now)
        for r in rows:
            cur = _db.execute(
                "INSERT OR IGNORE INTO obs VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                (device, r["mac"], r["type"], r["ssid"], r["auth"], r["first_seen"], r["channel"], r["freq"],
                 r["rssi"], r["lat"], r["lon"], r["alt"], r["acc"], r["rcois"], r["mfgr"], now))
            if cur.rowcount == 0:
                continue
            new += 1
            _db.execute("""
                INSERT INTO nets VALUES (?,?,?,?,?,?,?,?,?,?,?,?,1,?,?)
                ON CONFLICT(mac, type) DO UPDATE SET
                    ssid = CASE WHEN excluded.ssid <> '' THEN excluded.ssid ELSE ssid END,
                    auth = excluded.auth, channel = excluded.channel, freq = excluded.freq,
                    mfgr = COALESCE(excluded.mfgr, mfgr),
                    lat = CASE WHEN excluded.best_rssi > best_rssi THEN excluded.lat ELSE lat END,
                    lon = CASE WHEN excluded.best_rssi > best_rssi THEN excluded.lon ELSE lon END,
                    best_rssi = MAX(best_rssi, excluded.best_rssi),
                    last_seen = MAX(last_seen, excluded.last_seen), seen = seen + 1,
                    last_device = excluded.last_device, updated_at = excluded.updated_at""",
                (r["mac"], r["type"], r["ssid"], r["auth"], r["channel"], r["freq"], r["mfgr"], r["rssi"],
                 r["lat"], r["lon"], r["first_seen"], r["first_seen"], device, now))
    return new


def new_cmd(device, payload, auto=False):
    with _lock, _db:
        cur = _db.execute("INSERT INTO cmds (device, payload, sent_at, auto) VALUES (?, ?, ?, ?)",
                          (device, json.dumps(payload), time.time(), int(auto)))
        return cur.lastrowid


def _clear_radio_state(device):
    """Retire « radio » de l'état du module après la fin d'un travail."""
    row = _db.execute("SELECT state FROM devices WHERE id = ?", (device,)).fetchone()
    if row is not None and row["state"]:
        try:
            st = json.loads(row["state"])
        except ValueError:
            return
        if st.pop("radio", None) is not None:
            _db.execute("UPDATE devices SET state = ? WHERE id = ?", (json.dumps(st), device))


def add_ack(device, payload):
    now = time.time()
    rid = payload.get("rid") if isinstance(payload, dict) else None
    with _lock, _db:
        _touch(device, now)
        cur = _db.execute("INSERT INTO acks (device, rid, payload, received_at) VALUES (?, ?, ?, ?)",
                          (device, rid if isinstance(rid, int) else None, json.dumps(payload), now))
        if isinstance(payload, dict) and payload.get("cmd") == "status" and payload.get("ok"):
            _db.execute("UPDATE devices SET state = ?, state_at = ? WHERE id = ?", (json.dumps(payload), now, device))
        elif isinstance(payload, dict) and payload.get("cmd") == "config" and payload.get("ok"):
            # réglages appliqués : la fiche module suit sans attendre un "status"
            row = _db.execute("SELECT state FROM devices WHERE id = ?", (device,)).fetchone()
            st = {}
            if row is not None and row["state"]:
                try:
                    st = json.loads(row["state"])
                except ValueError:
                    st = {}
            for k in ("interval", "wifi_passes", "ble_ms", "passive_only"):
                if k in payload:
                    st[k] = payload[k]
            _db.execute("UPDATE devices SET state = ? WHERE id = ?", (json.dumps(st), device))
        elif isinstance(payload, dict) and payload.get("cmd") in ("job", "pmkid", "handshake"):
            # Fin d'un travail : la fiche module ne doit plus afficher "radio": "evil".
            # L'ack pmkid (ou handshake) arrive juste avant l'ack de fin et peut rester le dernier reçu.
            _clear_radio_state(device)
        return cur.lastrowid


def devices():
    out = _rows("SELECT * FROM devices ORDER BY id")
    for d in out:
        d["state"] = json.loads(d["state"]) if d["state"] else None
        last = _rows("SELECT id, t, received_at FROM sessions WHERE device = ? ORDER BY id DESC LIMIT 1", (d["id"],))
        d["last_session"] = last[0] if last else None
    return out


def counts():
    c = _rows("SELECT type, COUNT(*) AS n FROM nets GROUP BY type")
    by = {r["type"]: r["n"] for r in c}
    return {"wifi": by.get("WIFI", 0), "ble": by.get("BLE", 0),
            "sessions": _rows("SELECT COUNT(*) AS n FROM sessions")[0]["n"],
            "obs": _rows("SELECT COUNT(*) AS n FROM obs")[0]["n"]}


def sessions(device=None, limit=50, offset=0):
    q, a = "SELECT * FROM sessions", []
    if device:
        q, a = q + " WHERE device = ?", [device]
    out = _rows(q + " ORDER BY received_at DESC LIMIT ? OFFSET ?", a + [limit, offset])
    for s in out:
        s["fix"] = json.loads(s["fix"] or "[]")
    return out


_SORTS = {"last": "last_seen DESC", "rssi": "best_rssi DESC", "seen": "seen DESC", "ssid": "ssid COLLATE NOCASE"}


def networks(kind=None, q=None, sort="last", limit=200, since=None, offset=0):
    where, a = [], []
    if kind in ("WIFI", "BLE"):
        where.append("type = ?"); a.append(kind)
    if q:
        where.append("(ssid LIKE ? OR mac LIKE ?)"); a += [f"%{q}%", f"%{q}%"]
    if since:
        where.append("updated_at > ?"); a.append(since)
    sql = "SELECT * FROM nets" + (" WHERE " + " AND ".join(where) if where else "")
    return _rows(sql + f" ORDER BY {_SORTS.get(sort, _SORTS['last'])} LIMIT ? OFFSET ?", a + [limit, offset])


def network(mac, kind=None):
    q, a = "SELECT * FROM nets WHERE mac = ?", [mac]
    if kind in ("WIFI", "BLE"):
        q, a = q + " AND type = ?", a + [kind]
    out = _rows(q + " LIMIT 1", a)
    return out[0] if out else None


def network_history(mac, kind=None, limit=300):
    q, a = "SELECT * FROM obs WHERE mac = ?", [mac]
    if kind in ("WIFI", "BLE"):
        q, a = q + " AND type = ?", a + [kind]
    return _rows(q + " ORDER BY first_seen DESC LIMIT ?", a + [limit])


def stats():
    """Répartitions et séries pour la page Statistiques."""
    channels = _rows("""
        SELECT type, channel,
               CASE WHEN COALESCE(freq, 0) >= 5000 OR channel > 14 THEN '5' ELSE '2.4' END AS band,
               COUNT(*) AS n
        FROM nets WHERE channel IS NOT NULL
        GROUP BY type, channel, band ORDER BY band, channel""")
    auth = _rows("""
        SELECT COALESCE(NULLIF(auth, ''), '(inconnu)') AS auth, COUNT(*) AS n
        FROM nets WHERE type = 'WIFI' GROUP BY auth ORDER BY n DESC LIMIT 12""")
    vendors = _rows("""
        SELECT mfgr, COUNT(*) AS n FROM nets
        WHERE type = 'BLE' AND mfgr IS NOT NULL GROUP BY mfgr ORDER BY n DESC LIMIT 12""")
    timeline = _rows("""
        SELECT strftime('%Y-%m-%d', t, 'unixepoch') AS d, COUNT(*) AS sessions
        FROM sessions WHERE t IS NOT NULL AND t > 0
        GROUP BY d ORDER BY d DESC LIMIT 14""")
    timeline.reverse()
    by = {r["type"]: r["n"] for r in _rows("SELECT type, COUNT(*) AS n FROM nets GROUP BY type")}
    totals = {"wifi": by.get("WIFI", 0), "ble": by.get("BLE", 0)}
    return {"channels": channels, "auth": auth, "vendors": vendors, "timeline": timeline, "totals": totals}


# ---- Alertes « ext » : mémoire partagée entre le pont MQTT et l'API ----
_ext: dict[str, deque] = {}
_ext_seq = 0


def add_ext(device, payload):
    """Conserve une alerte ext dans la file du module (50 dernières) et retourne l'entrée datée."""
    global _ext_seq
    entry = {"device": device, "payload": payload, "received_at": time.time()}
    with _lock:
        _ext_seq += 1
        entry["n"] = _ext_seq
        _ext.setdefault(device, deque(maxlen=EXT_KEEP)).append(entry)
    return entry


def ext_events(device=None, limit=EXT_KEEP):
    """Alertes conservées, de la plus récente à la plus ancienne : (lignes, total disponible)."""
    with _lock:
        queues = [_ext.get(device, ())] if device else list(_ext.values())
        rows = [dict(e) for q in queues for e in q]
    rows.sort(key=lambda e: e["n"], reverse=True)
    return rows[:limit], len(rows)


def cmd_auto(rid):
    """Vrai si la commande rid est une demande d'état automatique (ne pas notifier l'UI)."""
    if rid is None:
        return False
    r = _rows("SELECT auto FROM cmds WHERE rid = ?", (rid,))
    return bool(r and r[0]["auto"])


def acks(after=0, limit=50):
    """Réponses, sans celles des demandes d'état automatiques (elles ne servent qu'à la fiche du module)."""
    out = _rows("SELECT a.* FROM acks a LEFT JOIN cmds c ON c.rid = a.rid "
                "WHERE a.n > ? AND COALESCE(c.auto, 0) = 0 ORDER BY a.n DESC LIMIT ?", (after, limit))
    for r in out:
        r["payload"] = json.loads(r["payload"])
    return out


_CLEAR_SCOPES = {
    "captures": ("obs", "nets", "sessions"),
    "commands": ("acks", "cmds"),
    "all": ("obs", "nets", "sessions", "acks", "cmds"),
}


def clear_data(scope="captures"):
    """Purge les données collectées. Retourne le nombre de lignes supprimées par table."""
    tables = _CLEAR_SCOPES.get(scope)
    if not tables:
        raise ValueError("périmètre inconnu")
    counts = {}
    with _lock:
        with _db:                                  # transaction : commit à la sortie
            for t in tables:
                counts[t] = _db.execute(f"DELETE FROM {t}").rowcount
        try:                                       # hors transaction
            _db.execute("PRAGMA wal_checkpoint(TRUNCATE)")
        except sqlite3.OperationalError:
            pass
    return {"scope": scope, "deleted": counts}


def export_obs(device=None, kind=None, since=None):
    where, a = [], []
    if device:
        where.append("device = ?"); a.append(device)
    if kind in ("WIFI", "BLE"):
        where.append("type = ?"); a.append(kind)
    if since:
        where.append("received_at >= ?"); a.append(since)
    q = "SELECT * FROM obs" + (" WHERE " + " AND ".join(where) if where else "")
    return _rows(q + " ORDER BY first_seen", a)
