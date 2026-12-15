"""Terra single-operator API, task store and read-only monitoring."""
import asyncio
import hmac
import json
import logging
import os
import sqlite3
import threading
import time
import uuid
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
from repositories import (
    install_repository_routes,
    init_repositories,
    recover_repository_analyses,
    repository_worker,
)

LOG = logging.getLogger("terra")
ROOT = Path(__file__).resolve().parent
STATES = ("pending", "in_progress", "done")
# Single source of truth for the release version; the dashboard and bot read it from the API.
APP_VERSION = "0.3.3-rc.1"
TASK_STATES = (
    "pending", "queued", "running", "waiting_approval", "retry_scheduled",
    "completed", "failed", "cancelled", "in_progress", "done",
)
TASK_TRANSITIONS = {
    "pending": {"queued", "cancelled", "in_progress", "done"},
    "queued": {"running", "cancelled", "waiting_approval", "retry_scheduled", "failed"},
    "running": {"waiting_approval", "completed", "failed", "cancelled", "retry_scheduled", "done"},
    "waiting_approval": {"running", "cancelled"},
    "retry_scheduled": {"queued", "cancelled"},
    "completed": set(),
    "failed": {"pending", "cancelled"},
    "cancelled": {"pending"},
    "in_progress": {"done", "failed", "cancelled", "running"},
    "done": set(),
}
TASK_TABLE = """
CREATE TABLE {name}(
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN (
        'pending','queued','running','waiting_approval','retry_scheduled',
        'completed','failed','cancelled','in_progress','done'
    )),
    created REAL NOT NULL,
    updated REAL NOT NULL,
    priority INTEGER NOT NULL DEFAULT 0,
    dependencies TEXT NOT NULL DEFAULT '[]',
    idempotency_key TEXT,
    retry_count INTEGER NOT NULL DEFAULT 0,
    max_retries INTEGER NOT NULL DEFAULT 3,
    timeout_seconds INTEGER NOT NULL DEFAULT 3600,
    failure_reason TEXT,
    progress INTEGER NOT NULL DEFAULT 0
)
"""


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
        conn.execute("BEGIN IMMEDIATE")
        existing = conn.execute("SELECT sql FROM sqlite_master WHERE type='table' AND name='tasks'").fetchone()
        if not existing:
            conn.execute(TASK_TABLE.format(name="tasks"))
        else:
            columns = {
                row["name"] for row in conn.execute("PRAGMA table_info(tasks)")
            }
            required = {
                "id", "title", "status", "created", "updated", "priority",
                "dependencies", "idempotency_key", "retry_count", "max_retries",
                "timeout_seconds", "failure_reason", "progress",
            }
            table_sql = existing["sql"] or ""
            if not required.issubset(columns) or "waiting_approval" not in table_sql:
                old_required = {"id", "title", "status", "created", "updated"}
                if not old_required.issubset(columns):
                    raise RuntimeError("Cannot migrate tasks table: required legacy columns are missing")
                conn.execute(TASK_TABLE.format(name="tasks_migration"))
                additions = {
                    "priority": "0",
                    "dependencies": "'[]'",
                    "idempotency_key": "NULL",
                    "retry_count": "0",
                    "max_retries": "3",
                    "timeout_seconds": "3600",
                    "failure_reason": "NULL",
                    "progress": "0",
                }
                names = ["id", "title", "status", "created", "updated", *additions]
                expressions = [
                    name if name in columns else additions[name] for name in names
                ]
                conn.execute(
                    f"INSERT INTO tasks_migration({','.join(names)}) "
                    f"SELECT {','.join(expressions)} FROM tasks"
                )
                conn.execute("DROP TABLE tasks")
                conn.execute("ALTER TABLE tasks_migration RENAME TO tasks")
        conn.execute(
            "CREATE UNIQUE INDEX IF NOT EXISTS tasks_idempotency ON tasks(idempotency_key) "
            "WHERE idempotency_key IS NOT NULL"
        )
        conn.execute("""CREATE TABLE IF NOT EXISTS task_events(
            id INTEGER PRIMARY KEY AUTOINCREMENT, task_id INTEGER NOT NULL,
            ts REAL NOT NULL, from_status TEXT, to_status TEXT NOT NULL, detail TEXT)""")
        conn.execute("""CREATE TABLE IF NOT EXISTS observations(
            id INTEGER PRIMARY KEY AUTOINCREMENT, ts REAL NOT NULL, payload TEXT NOT NULL)""")
        conn.execute("""CREATE TABLE IF NOT EXISTS events(
            id INTEGER PRIMARY KEY AUTOINCREMENT, ts REAL NOT NULL,
            service TEXT NOT NULL, status TEXT NOT NULL)""")
        conn.execute("PRAGMA user_version=1")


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
    init_repositories(app, db)
    app.state.analysis_task_ids = {}
    recover_repository_analyses(app, db)
    worker_count = int(os.getenv("TERRA_REPOSITORY_WORKERS", "1"))
    if not 1 <= worker_count <= 4:
        raise RuntimeError("TERRA_REPOSITORY_WORKERS must be between 1 and 4")
    analysis_timeout = int(os.getenv("TERRA_ANALYSIS_TIMEOUT_SECONDS", "3600"))
    if not 30 <= analysis_timeout <= 7200:
        raise RuntimeError("TERRA_ANALYSIS_TIMEOUT_SECONDS must be between 30 and 7200")
    lease_seconds = int(os.getenv("TERRA_ANALYSIS_LEASE_SECONDS", "60"))
    if not 15 <= lease_seconds <= 300:
        raise RuntimeError("TERRA_ANALYSIS_LEASE_SECONDS must be between 15 and 300 seconds")
    task = asyncio.create_task(monitor(app))
    device_task = asyncio.create_task(device_watch(app))
    stop_workers = threading.Event()
    workers = [
        asyncio.create_task(
            repository_worker(
                app, db, stop_workers,
                f"{os.getpid()}-{uuid.uuid4().hex}-{index}",
            )
        )
        for index in range(worker_count)
    ]
    try:
        yield
    finally:
        stop_workers.set()
        task.cancel()
        device_task.cancel()
        with suppress(asyncio.CancelledError):
            await task
        with suppress(asyncio.CancelledError):
            await device_task
        await asyncio.gather(*workers, return_exceptions=True)


app = FastAPI(title="Terra", version=APP_VERSION, lifespan=lifespan,
              docs_url=None, redoc_url=None, openapi_url=None)


def authorize(authorization: str = Header(default="")):
    expected = ("Bearer " + app.state.token).encode()
    if not hmac.compare_digest(authorization.encode(), expected):
        raise HTTPException(401, "Unauthorized", headers={"WWW-Authenticate": "Bearer"})


class TaskInput(BaseModel):
    title: str = Field(min_length=1, max_length=500)
    priority: int = Field(default=0, ge=0, le=100)
    idempotency_key: str | None = Field(default=None, min_length=1, max_length=128)
    max_retries: int = Field(default=3, ge=0, le=10)


class TaskStatus(BaseModel):
    status: Literal[
        "pending", "queued", "running", "waiting_approval", "retry_scheduled",
        "completed", "failed", "cancelled", "in_progress", "done",
    ]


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
    return {"status": "ok"}


@app.get("/api/status", dependencies=[Depends(authorize)])
def status():
    with db(app) as conn:
        row = conn.execute("SELECT payload FROM observations ORDER BY id DESC LIMIT 1").fetchone()
    return {"sample": json.loads(row["payload"]) if row else None,
            "interval_seconds": app.state.interval, "ai_configured": bool(app.state.ollama and app.state.model),
            "version": APP_VERSION}


@app.get("/api/info", dependencies=[Depends(authorize)])
def info():
    return {
        "name": "Terra",
        "version": APP_VERSION,
        "ai_configured": bool(app.state.ollama and app.state.model),
        "task_states": list(TASK_STATES),
        "task_transitions": {state: sorted(targets) for state, targets in TASK_TRANSITIONS.items()},
        "repository_intelligence": {
            "approved_local_roots": len(app.state.repository_roots),
            "approved_github_repositories": len(app.state.github_repositories),
        },
    }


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
        conn.execute("BEGIN IMMEDIATE")
        if payload.idempotency_key:
            old = conn.execute("SELECT * FROM tasks WHERE idempotency_key=?", (payload.idempotency_key,)).fetchone()
            if old:
                if (
                    old["title"] != title
                    or old["priority"] != payload.priority
                    or old["max_retries"] != payload.max_retries
                ):
                    raise HTTPException(409, "Idempotency-Key was already used with different task data")
                return dict(old)
        cursor = conn.execute("INSERT INTO tasks(title,status,created,updated) VALUES(?,?,?,?)",
                              (title, "pending", now, now))
        task_id = cursor.lastrowid
        conn.execute("""UPDATE tasks SET priority=?,idempotency_key=?,max_retries=? WHERE id=?""",
                     (payload.priority, payload.idempotency_key, payload.max_retries, task_id))
        conn.execute("INSERT INTO task_events(task_id,ts,from_status,to_status,detail) "
                     "VALUES(?,?,?,?,?)", (task_id, now, None, "pending", "Task created"))
        return dict(conn.execute("SELECT * FROM tasks WHERE id=?", (task_id,)).fetchone())


@app.patch("/api/tasks/{task_id}", dependencies=[Depends(authorize)])
def change_task(task_id: int, payload: TaskStatus):
    with db(app) as conn:
        conn.execute("BEGIN IMMEDIATE")
        old = conn.execute("SELECT * FROM tasks WHERE id=?", (task_id,)).fetchone()
        if not old:
            raise HTTPException(404, "Unknown task")
        if conn.execute(
            "SELECT 1 FROM repository_analyses WHERE task_id=?", (task_id,)
        ).fetchone():
            raise HTTPException(409, "Repository analysis tasks must be managed through analysis endpoints")
        old_status = old["status"]
        if payload.status not in TASK_TRANSITIONS.get(old_status, set()):
            raise HTTPException(409, "Invalid task state transition")
        now = time.time()
        cursor = conn.execute(
            "UPDATE tasks SET status=?,updated=? WHERE id=? AND status=?",
            (payload.status, now, task_id, old_status),
        )
        if cursor.rowcount != 1:
            raise HTTPException(409, "Task status changed concurrently; retry the request")
        conn.execute("INSERT INTO task_events(task_id,ts,from_status,to_status,detail) "
                     "VALUES(?,?,?,?,?)", (task_id, now, old_status, payload.status, "Status changed"))
        return dict(conn.execute("SELECT * FROM tasks WHERE id=?", (task_id,)).fetchone())


@app.get("/api/tasks/{task_id}/events", dependencies=[Depends(authorize)])
def task_events(task_id: int, limit: int = 100, offset: int = 0):
    if task_id < 1:
        raise HTTPException(422, "Invalid task identifier")
    limit = min(max(limit, 1), 100)
    offset = max(offset, 0)
    with db(app) as conn:
        if not conn.execute("SELECT 1 FROM tasks WHERE id=?", (task_id,)).fetchone():
            raise HTTPException(404, "Unknown task")
        rows = conn.execute(
            "SELECT id,ts,from_status,to_status,detail FROM task_events "
            "WHERE task_id=? ORDER BY id LIMIT ? OFFSET ?",
            (task_id, limit, offset),
        ).fetchall()
    return [dict(row) for row in rows]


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
