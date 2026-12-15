"""Scoped, signed telemetry ingestion; agents have no owner privileges."""
import hashlib
import hmac
import json
import os
import re
import time
from typing import Literal

from fastapi import Depends, Header, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, ValidationError

DEVICE_ID = re.compile(r"[a-zA-Z0-9_-]{1,48}")
KEY = re.compile(r"[0-9a-f]{64}")
MAX_SKEW = 90


def signing_bytes(device_id, timestamp, body):
    return b"terra-heartbeat-v1\n" + device_id.encode("ascii") + b"\n" + timestamp.encode("ascii") + b"\n" + body


def configure_devices(app):
    keys = json.loads(os.getenv("TERRA_DEVICE_KEYS") or "{}")
    if not isinstance(keys, dict) or len(keys) > 32:
        raise ValueError("TERRA_DEVICE_KEYS must be an object with at most 32 entries")
    if any(not DEVICE_ID.fullmatch(k) or not isinstance(v, str) or not KEY.fullmatch(v)
           for k, v in keys.items()):
        raise ValueError("Invalid device ID or key; use 32 random bytes encoded as lowercase hex")
    if len(set(keys.values())) != len(keys):
        raise ValueError("Each device needs a unique key")
    if app.state.token in keys.values():
        raise ValueError("Do not reuse the owner token as a device key")
    app.state.device_keys = keys
    app.state.device_timeout = int(os.getenv("TERRA_DEVICE_TIMEOUT") or "180")
    if not 60 <= app.state.device_timeout <= 3600:
        raise ValueError("TERRA_DEVICE_TIMEOUT must be between 60 and 3600 seconds")


class Telemetry(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    platform: Literal["Windows", "Linux", "Darwin", "Other"]
    cpu_percent: float = Field(ge=0, le=100)
    ram_percent: float = Field(ge=0, le=100)
    disk_percent: float = Field(ge=0, le=100)
    uptime_seconds: int = Field(ge=0, le=3155760000)
    processes: dict[str, Literal["running", "not_running", "unknown"]] = Field(default_factory=dict, max_length=32)


def init_devices(app, db):
    with db(app) as conn:
        conn.execute("""CREATE TABLE IF NOT EXISTS devices(
            id TEXT PRIMARY KEY, signed_at INTEGER NOT NULL,
            last_seen REAL NOT NULL, status TEXT NOT NULL, payload TEXT NOT NULL)""")
        conn.execute("""CREATE TABLE IF NOT EXISTS device_samples(
            id INTEGER PRIMARY KEY, device TEXT NOT NULL, ts REAL NOT NULL, payload TEXT NOT NULL)""")
        conn.execute("CREATE INDEX IF NOT EXISTS device_samples_lookup ON device_samples(device,ts)")


def event(conn, device, status, now):
    conn.execute("INSERT INTO events(ts,service,status) VALUES(?,?,?)",
                 (now, "device:" + device, status))


def sweep_devices(app, db):
    now = time.time()
    with db(app) as conn:
        conn.execute("BEGIN IMMEDIATE")
        for row in conn.execute("SELECT id,last_seen FROM devices WHERE status='online'").fetchall():
            if row["id"] in app.state.device_keys and now - row["last_seen"] >= app.state.device_timeout:
                conn.execute("UPDATE devices SET status='offline' WHERE id=?", (row["id"],))
                event(conn, row["id"], "offline", now)
        conn.execute("DELETE FROM device_samples WHERE ts < ?", (now - 7 * 86400,))


def install_device_routes(app, db, authorize):
    @app.post("/api/agent/{device_id}/heartbeat")
    async def heartbeat(device_id: str, request: Request,
                        x_terra_timestamp: str = Header(default=""),
                        x_terra_signature: str = Header(default="")):
        key = app.state.device_keys.get(device_id)
        if not key or not re.fullmatch(r"[0-9]{1,12}", x_terra_timestamp) or not KEY.fullmatch(x_terra_signature):
            raise HTTPException(401, "Invalid device authentication")
        now = time.time()
        stamp = int(x_terra_timestamp)
        if abs(now - stamp) > MAX_SKEW:
            raise HTTPException(401, "Invalid device authentication")
        body = await request.body()
        expected = hmac.new(bytes.fromhex(key), signing_bytes(device_id, x_terra_timestamp, body),
                            hashlib.sha256).hexdigest()
        if not hmac.compare_digest(expected, x_terra_signature):
            raise HTTPException(401, "Invalid device authentication")
        try:
            data = Telemetry.model_validate_json(body)
            if any(not re.fullmatch(r"[a-zA-Z0-9_. -]{1,64}", name) for name in data.processes):
                raise ValueError("Invalid process name")
        except (ValidationError, ValueError):
            raise HTTPException(422, "Invalid telemetry") from None
        payload = data.model_dump_json()
        with db(app) as conn:
            conn.execute("BEGIN IMMEDIATE")
            old = conn.execute("SELECT signed_at,status,last_seen FROM devices WHERE id=?", (device_id,)).fetchone()
            if old and stamp <= old["signed_at"]:
                raise HTTPException(409, "Heartbeat already received or out of order")
            if old and now - old["last_seen"] < 5:
                raise HTTPException(429, "Heartbeat too frequent")
            if not old or old["status"] != "online":
                event(conn, device_id, "online", now)
            conn.execute("""INSERT INTO devices(id,signed_at,last_seen,status,payload) VALUES(?,?,?,'online',?)
                ON CONFLICT(id) DO UPDATE SET signed_at=excluded.signed_at,last_seen=excluded.last_seen,
                status=excluded.status,payload=excluded.payload""", (device_id, stamp, now, payload))
            conn.execute("INSERT INTO device_samples(device,ts,payload) VALUES(?,?,?)", (device_id, now, payload))
        return {"accepted": True}

    @app.get("/api/devices", dependencies=[Depends(authorize)])
    def list_devices():
        with db(app) as conn:
            rows = {row["id"]: row for row in conn.execute("SELECT * FROM devices")}
        result = []
        for device_id in sorted(app.state.device_keys):
            row = rows.get(device_id)
            if row is None:
                result.append({"id": device_id, "status": "never_seen", "last_seen": None, "sample": None})
                continue
            status = "offline" if time.time() - row["last_seen"] >= app.state.device_timeout else row["status"]
            result.append({"id": device_id, "status": status, "last_seen": row["last_seen"],
                           "sample": json.loads(row["payload"])})
        return result

    @app.get("/api/devices/{device_id}/history", dependencies=[Depends(authorize)])
    def device_history(device_id: str):
        if device_id not in app.state.device_keys:
            raise HTTPException(404, "Unknown device")
        with db(app) as conn:
            rows = conn.execute("SELECT ts,payload FROM device_samples WHERE device=? ORDER BY ts DESC LIMIT 100",
                                (device_id,)).fetchall()
        return [{"ts": row["ts"], "sample": json.loads(row["payload"])} for row in reversed(rows)]
