"""API du dashboard Red Team C2 : JSON, flux SSE, export WiGLE. Protégée par HTTP Basic."""
import asyncio
import json
import logging
import os
import queue
import re
import secrets
import threading
import time
from collections import defaultdict, deque
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, HTTPException, Query, Request
from fastapi.responses import FileResponse, PlainTextResponse, StreamingResponse
from fastapi.security import HTTPBasic, HTTPBasicCredentials
from pydantic import BaseModel, ConfigDict, Field

import bridge
import db
import wigle

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
STATIC = os.path.realpath(os.path.join(os.path.dirname(__file__), "static"))
_basic = HTTPBasic()
_DEVICE_RE = re.compile(r"^[A-Za-z0-9_-]{1,32}$")

CSP = ("default-src 'self'; "
       "img-src 'self' data: https://*.tile.openstreetmap.org https://tile.openstreetmap.org; "
       "style-src 'self' 'unsafe-inline'; "
       "script-src 'self'; "
       "connect-src 'self'; "
       "font-src 'self' data:; "
       "frame-ancestors 'none'; base-uri 'none'")


def auth(c: HTTPBasicCredentials = Depends(_basic)):
    ok_user = secrets.compare_digest(c.username.encode(), os.environ["WEB_USER"].encode())
    ok_pass = secrets.compare_digest(c.password.encode(), os.environ["WEB_PASSWORD"].encode())
    if not (ok_user and ok_pass):
        raise HTTPException(401, "identifiants invalides", headers={"WWW-Authenticate": "Basic"})


@asynccontextmanager
async def lifespan(app):
    bridge.start()
    yield
    bridge.stop()


app = FastAPI(title="red-team-c2", lifespan=lifespan, dependencies=[Depends(auth)],
              docs_url=None, redoc_url=None, openapi_url=None)


@app.middleware("http")
async def security_headers(request: Request, call_next):
    resp = await call_next(request)
    resp.headers.setdefault("X-Content-Type-Options", "nosniff")
    resp.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    resp.headers.setdefault("X-Frame-Options", "DENY")
    resp.headers.setdefault("Content-Security-Policy", CSP)
    return resp


# ---- Statiques (résolution sûre, sans traversée ; no-store évite le cache 1970 sous Nix) ----
_NO_CACHE = {"Cache-Control": "no-store"}


@app.get("/")
def index():
    return FileResponse(os.path.join(STATIC, "index.html"), headers=_NO_CACHE)


@app.get("/static/{path:path}")
def static(path: str):
    full = os.path.realpath(os.path.join(STATIC, path))
    if not full.startswith(STATIC + os.sep) or not os.path.isfile(full):
        raise HTTPException(404)
    return FileResponse(full, headers=_NO_CACHE)


# ---- Lecture ----
@app.get("/api/summary")
def summary():
    return {"broker": bridge.connected, "devices": db.devices(), "counts": db.counts()}


@app.get("/api/sessions")
def sessions(device: str | None = None, limit: int = Query(50, ge=1, le=1000),
             offset: int = Query(0, ge=0)):
    return db.sessions(device, limit, offset)


@app.get("/api/networks")
def networks(type: str | None = None, q: str | None = Query(None, max_length=64), sort: str = "last",
             limit: int = Query(200, ge=1, le=5000), offset: int = Query(0, ge=0)):
    return db.networks(type, q, sort, limit, offset=offset)


@app.get("/api/networks/{mac}")
def network_detail(mac: str, type: str | None = None):
    net = db.network(mac, type)
    if not net:
        raise HTTPException(404, "réseau inconnu")
    return net


@app.get("/api/networks/{mac}/history")
def network_history(mac: str, type: str | None = None, limit: int = Query(300, ge=1, le=2000)):
    return db.network_history(mac, type, limit)


@app.get("/api/stats")
def stats():
    return db.stats()


@app.get("/api/acks")
def acks(after: int = 0):
    return db.acks(after)


@app.get("/api/ext")
def ext(device: str | None = None, limit: int = Query(db.EXT_KEEP, ge=1, le=db.EXT_KEEP)):
    """Alertes BLE conservées en mémoire (bornées) : reconstruction de l'onglet au rechargement."""
    if device is not None and not _DEVICE_RE.match(device):
        raise HTTPException(400, "module invalide")
    rows, total = db.ext_events(device, limit)
    return {
        "device": device,
        "limit": limit,
        "total": total,
        "truncated": total > len(rows),
        "events": [{"device": r["device"], "payload": r["payload"],
                    "received_at": r["received_at"]} for r in rows],
    }


# ---- Flux temps réel ----
def _sse(obj) -> str:
    return "data: " + json.dumps(obj, default=str) + "\n\n"


@app.get("/api/stream")
async def stream(request: Request):
    q = bridge.subscribe()

    async def gen():
        ticks = 0
        yield "retry: 3000\n\n"
        yield _sse({"type": "hello", "broker": bridge.connected})
        try:
            while True:
                if await request.is_disconnected():
                    break
                drained = False
                while True:
                    try:
                        ev = q.get_nowait()
                    except queue.Empty:
                        break
                    yield _sse(ev)
                    drained = True
                ticks += 1
                if not drained and ticks % 60 == 0:      # keepalive ~15 s
                    yield ": ping\n\n"
                await asyncio.sleep(0.25)
        finally:
            bridge.unsubscribe(q)

    return StreamingResponse(gen(), media_type="text/event-stream", headers={
        "Cache-Control": "no-cache",
        "X-Accel-Buffering": "no",
        "Connection": "keep-alive",
    })


# ---- Commande (limitée en débit) ----
_hits: dict[str, deque] = defaultdict(deque)
_hits_lock = threading.Lock()


def _rate_ok(device: str, limit: int = 8, window: float = 10.0) -> bool:
    now = time.monotonic()
    with _hits_lock:
        dq = _hits[device]
        while dq and now - dq[0] > window:
            dq.popleft()
        if len(dq) >= limit:
            return False
        dq.append(now)
        return True


ALLOWED_CMDS = ("scan", "interval", "config", "status", "evil", "deauth", "pmkid", "handshake",
                "wps", "pause", "resume", "sta", "lan")


class Command(BaseModel):
    device: str
    cmd: str
    s: int | None = None
    wifi_passes: int | None = None
    ble_ms: int | None = None
    passive_only: bool | None = None
    dur: int | None = None
    ssid: str | None = None
    bssid: str | None = None
    sta: str | None = None
    ch: int | None = None
    pass_: str | None = Field(default=None, alias="pass")
    model_config = ConfigDict(populate_by_name=True)


@app.post("/api/cmd")
def command(c: Command):
    if not _DEVICE_RE.match(c.device):
        raise HTTPException(400, "module invalide")
    if c.cmd not in ALLOWED_CMDS:
        raise HTTPException(400, "commande inconnue")
    if not _rate_ok(c.device):
        raise HTTPException(429, "trop de commandes, réessayez dans quelques secondes")
    payload = {"cmd": c.cmd}
    if c.cmd == "interval":
        if c.s is None:
            raise HTTPException(400, "intervalle manquant")
        if c.s != 0 and not (60 <= c.s <= 3600):
            raise HTTPException(400, "intervalle hors bornes (0 ou 60–3600 s)")
        payload["s"] = c.s
    elif c.cmd == "config":
        # Réglages de session (F13) : au moins un champ, chacun dans ses bornes.
        if c.s is None and c.wifi_passes is None and c.ble_ms is None and c.passive_only is None:
            raise HTTPException(400, "aucun réglage fourni")
        if c.s is not None:
            if c.s != 0 and not (60 <= c.s <= 3600):
                raise HTTPException(400, "intervalle hors bornes (0 ou 60–3600 s)")
            payload["interval"] = c.s
        if c.wifi_passes is not None:
            if not (1 <= c.wifi_passes <= 3):
                raise HTTPException(400, "passes Wi-Fi hors bornes (1–3)")
            payload["wifi_passes"] = c.wifi_passes
        if c.ble_ms is not None:
            if c.ble_ms != 0 and not (3000 <= c.ble_ms <= 20000):
                raise HTTPException(400, "durée BLE hors bornes (0 ou 3000–20000 ms)")
            payload["ble_ms"] = c.ble_ms
        if c.passive_only is not None:
            payload["passive_only"] = c.passive_only
    elif c.cmd == "deauth":
        if not c.bssid or not re.fullmatch(r"([0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}", c.bssid):
            raise HTTPException(400, "BSSID invalide (aa:bb:cc:dd:ee:ff)")
        if c.ch is None or not (1 <= c.ch <= 196):
            raise HTTPException(400, "canal requis (1–196)")
        if c.dur is not None and not (1 <= c.dur <= 60):
            raise HTTPException(400, "durée hors bornes (1–60 s)")
        if c.sta and not re.fullmatch(r"([0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}", c.sta):
            raise HTTPException(400, "MAC client invalide (aa:bb:cc:dd:ee:ff)")
        payload["bssid"] = c.bssid.lower()
        payload["ch"] = c.ch
        payload["dur"] = c.dur if c.dur else 15
        if c.sta:
            payload["sta"] = c.sta.lower()
    elif c.cmd in ("pmkid", "handshake"):
        if not c.bssid or not re.fullmatch(r"([0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}", c.bssid):
            raise HTTPException(400, "BSSID invalide (aa:bb:cc:dd:ee:ff)")
        if c.ch is None or not (1 <= c.ch <= 196):
            raise HTTPException(400, "canal requis (1–196)")
        if not c.ssid or not (1 <= len(c.ssid.encode("utf-8", "replace")) <= 32):
            raise HTTPException(400, "SSID requis (1–32 octets)")
        if c.dur is not None and not (1 <= c.dur <= 60):
            raise HTTPException(400, "durée hors bornes (1–60 s)")
        payload["bssid"] = c.bssid.lower()
        payload["ssid"] = c.ssid
        payload["ch"] = c.ch
        # Durées par défaut distinctes : PMKID = association factice + écoute du M1,
        # handshake = rafales de deauth puis paire M1+M2.
        payload["dur"] = c.dur if c.dur else {"pmkid": 15, "handshake": 20}[c.cmd]
    elif c.cmd == "wps":
        # Détection passive des paramètres WPS : écoute du canal ciblé, aucune émission.
        if not c.bssid or not re.fullmatch(r"([0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}", c.bssid):
            raise HTTPException(400, "BSSID invalide (aa:bb:cc:dd:ee:ff)")
        if c.ch is None or not (1 <= c.ch <= 196):
            raise HTTPException(400, "canal requis (1–196)")
        if c.dur is not None and not (1 <= c.dur <= 60):
            raise HTTPException(400, "durée hors bornes (1–60 s)")
        payload["bssid"] = c.bssid.lower()
        payload["ch"] = c.ch
        payload["dur"] = c.dur if c.dur else 20
    elif c.cmd == "evil":
        dur = c.dur if c.dur and 0 < c.dur <= 86400 else 600
        payload["dur"] = dur
        if not c.ssid or not (1 <= len(c.ssid) <= 32):
            raise HTTPException(400, "SSID cible requis (1–32 caractères)")
        payload["ssid"] = c.ssid
    elif c.cmd == "sta":
        if not c.ssid or not (1 <= len(c.ssid) <= 32):
            raise HTTPException(400, "SSID requis (1–32 caractères)")
        if c.pass_ is not None and len(c.pass_) > 63:
            raise HTTPException(400, "mot de passe trop long (63 max)")
        payload["ssid"] = c.ssid
        if c.pass_:
            payload["pass"] = c.pass_
    elif c.cmd == "lan":
        # Inventaire LAN : mêmes paramètres que « sta », plus la durée de l'audit après le bail.
        if not c.ssid or not (1 <= len(c.ssid) <= 32):
            raise HTTPException(400, "SSID requis (1–32 caractères)")
        if c.pass_ is not None and len(c.pass_) > 63:
            raise HTTPException(400, "mot de passe trop long (63 max)")
        if c.dur is not None and not (10 <= c.dur <= 120):
            raise HTTPException(400, "durée d'audit hors bornes (10–120 s)")
        payload["ssid"] = c.ssid
        if c.pass_:
            payload["pass"] = c.pass_
        payload["dur"] = c.dur if c.dur else 60
    try:
        return {"rid": bridge.send_command(c.device, payload)}
    except RuntimeError as e:
        raise HTTPException(503, str(e))


# ---- Maintenance (purge des données) ----
class ClearRequest(BaseModel):
    scope: str = "captures"
    confirm: str


@app.post("/api/data/clear")
def clear_data(req: ClearRequest):
    if req.confirm != "EFFACER":
        raise HTTPException(400, "confirmation invalide (tapez EFFACER)")
    if req.scope not in ("captures", "commands", "all"):
        raise HTTPException(400, "périmètre inconnu")
    if not _rate_ok("__admin__", limit=3, window=60):
        raise HTTPException(429, "trop de purges, réessayez dans une minute")
    try:
        return db.clear_data(req.scope)
    except ValueError as e:
        raise HTTPException(400, str(e))


# ---- Export ----
@app.get("/api/export.csv")
def export(device: str | None = None, type: str | None = None, since: int | None = None):
    body = wigle.export(db.export_obs(device, type, since), device or "all")
    return PlainTextResponse(body, media_type="text/csv",
                             headers={"Content-Disposition": "attachment; filename=wardrive.csv"})
