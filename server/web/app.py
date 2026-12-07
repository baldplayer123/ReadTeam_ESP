"""Site du projet wardriving : API JSON + page web (static/), protégés par HTTP Basic."""
import logging
import os
import re
import secrets
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, HTTPException, Query
from fastapi.responses import FileResponse, PlainTextResponse
from fastapi.security import HTTPBasic, HTTPBasicCredentials
from pydantic import BaseModel

import bridge
import db
import wigle

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
STATIC = os.path.join(os.path.dirname(__file__), "static")
_basic = HTTPBasic()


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


app = FastAPI(title="wardrive", lifespan=lifespan, dependencies=[Depends(auth)],
              docs_url=None, redoc_url=None, openapi_url=None)

_STATIC_FILES = {"app.js", "style.css", "company_ids.json"}
_DEVICE_RE = re.compile(r"^[A-Za-z0-9_-]{1,32}$")


@app.get("/")
def index():
    return FileResponse(os.path.join(STATIC, "index.html"))


@app.get("/static/{name}")
def static(name: str):
    if name not in _STATIC_FILES:
        raise HTTPException(404)
    return FileResponse(os.path.join(STATIC, name))


@app.get("/api/summary")
def summary():
    return {"broker": bridge.connected, "devices": db.devices(), "counts": db.counts()}


@app.get("/api/sessions")
def sessions(device: str | None = None, limit: int = Query(50, ge=1, le=500)):
    return db.sessions(device, limit)


@app.get("/api/networks")
def networks(type: str | None = None, q: str | None = Query(None, max_length=64), sort: str = "last",
             limit: int = Query(200, ge=1, le=5000)):
    return db.networks(type, q, sort, limit)


@app.get("/api/acks")
def acks(after: int = 0):
    return db.acks(after)


class Command(BaseModel):
    device: str
    cmd: str
    s: int | None = None


@app.post("/api/cmd")
def command(c: Command):
    if not _DEVICE_RE.match(c.device):
        raise HTTPException(400, "module invalide")
    if c.cmd not in ("scan", "interval", "status"):
        raise HTTPException(400, "commande inconnue")
    payload = {"cmd": c.cmd}
    if c.cmd == "interval":
        if c.s is None:
            raise HTTPException(400, "intervalle manquant")
        payload["s"] = c.s                       # bornes vérifiées par le module (réponse err: range)
    try:
        return {"rid": bridge.send_command(c.device, payload)}
    except RuntimeError as e:
        raise HTTPException(503, str(e))


@app.get("/api/export.csv")
def export(device: str | None = None):
    body = wigle.export(db.export_obs(device), device or "all")
    return PlainTextResponse(body, media_type="text/csv",
                             headers={"Content-Disposition": "attachment; filename=wardrive.csv"})
