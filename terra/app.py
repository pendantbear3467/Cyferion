"""Terra single-operator API, task store and read-only monitoring."""
import asyncio
import hmac
import json
import logging
import os
import sqlite3
import time
from contextlib import asynccontextmanager, contextmanager, suppress
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener

import psutil
from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from typing import Literal

from devices import install_device_routes, configure_devices, init_devices, sweep_devices
from repositories import configure_repositories, init_repositories, install_repository_routes

LOG = logging.getLogger("terra")
ROOT = Path(__file__).resolve().parent
STATES = (
    "pending",
    "queued",
    "running",
    "in_progress",
    "waiting_approval",
    "retry_scheduled",
    "completed",
    "done",
    "failed",
    "cancelled",
)
APP_VERSION = "0.3.3"


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def endpoint(value):
    parsed = urlsplit(value)
    if parsed.scheme not in ("http", "https") or not parsed.hostname or parsed.username or parsed.password or parsed.fragment:
        raise ValueError("Expected an operator-configured HTTP(S) URL without credentials or fragment")
    return value


def load_services():
    value = json.loads(os.getenv("TERRA_SERVICES") or "{}")
    if not isinstance(value, dict) or len(value) > 20:
        raise ValueError("TERRA_SERVICES must be an object with at most 20 entries")
    for name, url in value.items():
        if not isinstance(name, str) or not 1 <= len(name) <= 100 or not isinstance(url, str):
            raise ValueError("Invalid service configuration")
        endpoint(url)
    return value


@contextmanager
def db(app):
    conn = sqlite3.connect(app.state.db, timeout=10)
    conn.row_factory = sqlite3.Row
    try:
        with conn:
            yield conn
    finally:
        conn.close()


def init_db(app):
    app.state.db.parent.mkdir(parents=True, exist_ok=True)
    with db(app) as conn:
        conn.executescript("""
        CREATE TABLE IF NOT EXISTS tasks(
            id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL,
            status TEXT NOT NULL,
            created REAL NOT NULL, updated REAL NOT NULL);
        CREATE TABLE IF NOT EXISTS observations(
            id INTEGER PRIMARY KEY AUTOINCREMENT, ts REAL NOT NULL, payload TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS events(
            id INTEGER PRIMARY KEY AUTOINCREMENT, ts REAL NOT NULL,
            service TEXT NOT NULL, status TEXT NOT NULL);
        """)
        task_columns = {row["name"] for row in conn.execute("PRAGMA table_info(tasks)")}
        additions = {
            "task_type": "TEXT NOT NULL DEFAULT 'human'",
            "priority": "TEXT NOT NULL DEFAULT 'normal'",
            "progress": "INTEGER NOT NULL DEFAULT 0",
            "failure_reason": "TEXT",
            "retry_at": "REAL",
            "resource_type": "TEXT",
            "resource_id": "TEXT",
        }
        for name, definition in additions.items():
            if name not in task_columns:
                conn.execute(f"ALTER TABLE tasks ADD COLUMN {name} {definition}")


def probe(url):
    start = time.monotonic()
    try:
        with build_opener(ProxyHandler({}), NoRedirect()).open(Request(url, method="GET"), timeout=4) as response:
            status = response.status
        return {"status": "up" if 200 <= status < 300 else "down",
                "http": status, "latency_ms": round((time.monotonic() - start) * 1000)}
    except HTTPError as exc:
        exc.close()
        return {"status": "down", "http": exc.code}
    except (OSError, ValueError):
        return {"status": "down"}


def sample(app):
    disk = psutil.disk_usage(str(app.state.db.parent))
    snapshot = {"ts": time.time(), "cpu_percent": psutil.cpu_percent(interval=0.1),
                "ram_percent": psutil.virtual_memory().percent,
                "disk_percent": disk.percent,
                "services": {name: probe(url) for name, url in app.state.services.items()}}
    with db(app) as conn:
        previous = conn.execute("SELECT payload FROM observations ORDER BY id DESC LIMIT 1").fetchone()
        old = json.loads(previous["payload"])["services"] if previous else {}
        for name, current in snapshot["services"].items():
            if old.get(name, {}).get("status") != current["status"]:
                conn.execute("INSERT INTO events(ts,service,status) VALUES(?,?,?)",
                             (snapshot["ts"], name, current["status"]))
        conn.execute("INSERT INTO observations(ts,payload) VALUES(?,?)",
                     (snapshot["ts"], json.dumps(snapshot)))
        cutoff = time.time() - 7 * 86400
        conn.execute("DELETE FROM observations WHERE ts < ?", (cutoff,))
        conn.execute("DELETE FROM events WHERE ts < ?", (cutoff,))
    return snapshot


async def monitor(app):
    while True:
        try:
            await asyncio.to_thread(sample, app)
        except Exception:
            LOG.error("Monitoring sample failed; retrying next interval")
        await asyncio.sleep(app.state.interval)


async def device_watch(app):
    while True:
        try:
            await asyncio.to_thread(sweep_devices, app, db)
        except Exception:
            LOG.error("Device sweep failed; retrying")
        await asyncio.sleep(15)


@asynccontextmanager
async def lifespan(app):
    token = os.getenv("TERRA_TOKEN", "")
    if len(token) < 32 or token != token.strip() or not token.isascii():
        raise RuntimeError("Set an ASCII TERRA_TOKEN of at least 32 characters")
    app.state.token = token
    app.state.db = Path(os.getenv("TERRA_DB", str(ROOT / "data" / "terra.db"))).resolve()
    app.state.services = load_services()
    app.state.interval = max(10, int(os.getenv("TERRA_INTERVAL", "60")))
    app.state.ollama = os.getenv("TERRA_OLLAMA_URL", "").rstrip("/")
    if app.state.ollama:
        endpoint(app.state.ollama)
    app.state.model = os.getenv("TERRA_MODEL", "")
    app.state.chat_lock = asyncio.Lock()
    init_db(app)
    configure_devices(app)
    init_devices(app, db)
    configure_repositories(app)
    init_repositories(app, db)
    task = asyncio.create_task(monitor(app))
    device_task = asyncio.create_task(device_watch(app))
    try:
        yield
    finally:
        task.cancel()
        device_task.cancel()
        with suppress(asyncio.CancelledError):
            await task
        with suppress(asyncio.CancelledError):
            await device_task


app = FastAPI(title="Terra", version=APP_VERSION, lifespan=lifespan,
              docs_url=None, redoc_url=None, openapi_url=None)


def authorize(authorization: str = Header(default="")):
    expected = ("Bearer " + app.state.token).encode()
    if not hmac.compare_digest(authorization.encode(), expected):
        raise HTTPException(401, "Unauthorized", headers={"WWW-Authenticate": "Bearer"})


class TaskInput(BaseModel):
    title: str = Field(min_length=1, max_length=500)
    task_type: Literal["human", "background"] = "human"
    priority: Literal["low", "normal", "high", "critical"] = "normal"
    resource_type: str | None = Field(default=None, max_length=100)
    resource_id: str | None = Field(default=None, max_length=100)


class TaskStatus(BaseModel):
    status: Literal[
        "pending", "queued", "running", "in_progress", "waiting_approval",
        "retry_scheduled", "completed", "done", "failed", "cancelled",
    ]
    progress: int | None = Field(default=None, ge=0, le=100)
    failure_reason: str | None = Field(default=None, max_length=2000)
    retry_at: float | None = Field(default=None, ge=0)


class ChatInput(BaseModel):
    message: str = Field(min_length=1, max_length=4000)


@app.middleware("http")
async def security_headers(request, call_next):
    if request.method in ("POST", "PATCH"):
        # Reject oversized JSON bodies, including chunked requests.
        body = bytearray()
        async for chunk in request.stream():
            body.extend(chunk)
            if len(body) > 16384:
                from fastapi.responses import JSONResponse
                return JSONResponse({"detail": "Request too large"}, status_code=413)
        request._body = bytes(body)
    response = await call_next(request)
    response.headers["Cache-Control"] = "no-store"
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["Content-Security-Policy"] = "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
    return response


@app.get("/")
def dashboard():
    return FileResponse(ROOT / "dashboard.html")


@app.get("/health")
def health():
    return {"status": "ok", "version": APP_VERSION}


@app.get("/api/info", dependencies=[Depends(authorize)])
def info():
    return {
        "name": "Terra",
        "version": APP_VERSION,
        "ai_configured": bool(app.state.ollama and app.state.model),
        "task_states": list(STATES),
    }


@app.get("/api/status", dependencies=[Depends(authorize)])
def status():
    with db(app) as conn:
        row = conn.execute("SELECT payload FROM observations ORDER BY id DESC LIMIT 1").fetchone()
    return {"sample": json.loads(row["payload"]) if row else None,
            "interval_seconds": app.state.interval,
            "ai_configured": bool(app.state.ollama and app.state.model),
            "version": APP_VERSION}


@app.get("/api/history", dependencies=[Depends(authorize)])
def history():
    with db(app) as conn:
        rows = conn.execute("SELECT payload FROM observations ORDER BY id DESC LIMIT 100").fetchall()
    return [json.loads(row["payload"]) for row in reversed(rows)]


@app.get("/api/events", dependencies=[Depends(authorize)])
def events(after: int = 0):
    with db(app) as conn:
        return [dict(r) for r in conn.execute("SELECT * FROM events WHERE id > ? ORDER BY id LIMIT 100", (after,))]


@app.get("/api/events/latest", dependencies=[Depends(authorize)])
def latest_event():
    with db(app) as conn:
        return {"id": conn.execute("SELECT COALESCE(MAX(id),0) FROM events").fetchone()[0]}


@app.get("/api/tasks", dependencies=[Depends(authorize)])
def tasks():
    with db(app) as conn:
        return [dict(r) for r in conn.execute("SELECT * FROM tasks ORDER BY id DESC LIMIT 200")]


@app.post("/api/tasks", status_code=201, dependencies=[Depends(authorize)])
def add_task(payload: TaskInput):
    title = payload.title.strip()
    if not title:
        raise HTTPException(422, "Task cannot be empty")
    now = time.time()
    with db(app) as conn:
        cursor = conn.execute(
            """INSERT INTO tasks(title,status,created,updated,task_type,priority,
               resource_type,resource_id) VALUES(?,?,?,?,?,?,?,?)""",
            (title, "pending", now, now, payload.task_type, payload.priority,
             payload.resource_type, payload.resource_id),
        )
        return dict(conn.execute("SELECT * FROM tasks WHERE id=?", (cursor.lastrowid,)).fetchone())


@app.patch("/api/tasks/{task_id}", dependencies=[Depends(authorize)])
def change_task(task_id: int, payload: TaskStatus):
    if payload.status in ("completed", "done", "cancelled", "failed") and payload.progress is None:
        progress = 100 if payload.status in ("completed", "done") else None
    else:
        progress = payload.progress
    with db(app) as conn:
        cursor = conn.execute(
            """UPDATE tasks SET status=?,updated=?,
               progress=COALESCE(?,progress),
               failure_reason=?,
               retry_at=? WHERE id=?""",
            (payload.status, time.time(), progress, payload.failure_reason,
             payload.retry_at, task_id),
        )
        if not cursor.rowcount:
            raise HTTPException(404, "Unknown task")
        return dict(conn.execute("SELECT * FROM tasks WHERE id=?", (task_id,)).fetchone())


def ask_model(message):
    body = json.dumps({"model": app.state.model, "stream": False,
        "messages": [{"role": "system", "content": "You are Terra, a personal assistant. You have no tools or system access. Never claim to have executed actions."},
                     {"role": "user", "content": message}],
        "options": {"num_predict": 512}}).encode()
    request = Request(app.state.ollama + "/api/chat", data=body, headers={"Content-Type": "application/json"})
    with build_opener(ProxyHandler({}), NoRedirect()).open(request, timeout=60) as response:
        raw = response.read(1048577)
    if len(raw) > 1048576:
        raise ValueError("Response too large")
    reply = json.loads(raw)["message"]["content"]
    if not isinstance(reply, str):
        raise ValueError("Invalid provider response")
    return reply


@app.post("/api/chat", dependencies=[Depends(authorize)])
async def chat(payload: ChatInput):
    if not app.state.ollama or not app.state.model:
        raise HTTPException(503, "Local model not configured")
    if app.state.chat_lock.locked():
        raise HTTPException(429, "Terra is processing another request")
    async with app.state.chat_lock:
        try:
            return {"reply": await asyncio.to_thread(ask_model, payload.message)}
        except (OSError, ValueError, KeyError, TypeError):
            raise HTTPException(502, "Local model request failed") from None


install_device_routes(app, db, authorize)
install_repository_routes(app, db, authorize)
