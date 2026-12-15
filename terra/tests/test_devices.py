import hashlib
import hmac
import json
import os
import tempfile
import time
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from agent import signed_request
from app import app, db
from devices import signing_bytes, sweep_devices


class DeviceTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.key = "a1" * 32
        self.env = patch.dict(os.environ, {"TERRA_TOKEN": "t"*40,
            "TERRA_DB": tmp.name + "/terra.db", "TERRA_SERVICES": "{}",
            "TERRA_INTERVAL": "3600", "TERRA_DEVICE_TIMEOUT": "60",
            "TERRA_DEVICE_KEYS": json.dumps({"desktop": self.key, "nas": "b2"*32}),
            "TERRA_OLLAMA_URL": "", "TERRA_MODEL": ""})
        self.env.start()
        self.addCleanup(self.env.stop)
        async def idle(_app):
            return
        for target in ("app.monitor", "app.device_watch"):
            p = patch(target, new=idle)
            p.start()
            self.addCleanup(p.stop)
        self.client = TestClient(app)
        self.client.__enter__()
        self.addCleanup(self.client.__exit__, None, None, None)
        self.auth = {"Authorization": "Bearer " + "t"*40}
        self.payload = {"platform":"Windows","cpu_percent":10,"ram_percent":20,
                        "disk_percent":30,"uptime_seconds":400,"processes":{"java.exe":"running"}}

    def packet(self, stamp=None, payload=None, key=None, device="desktop"):
        request = signed_request(device, key or self.key, "http://127.0.0.1",
                                 self.payload if payload is None else payload, stamp)
        return request.data, dict(request.header_items())

    def post(self, body, headers, device="desktop"):
        return self.client.post("/api/agent/" + device + "/heartbeat", content=body, headers=headers)

    def test_device_auth_and_isolation(self):
        self.assertEqual(self.client.get("/api/devices").status_code, 401)
        self.assertEqual(self.client.get("/api/devices", headers={"Authorization":"Bearer "+self.key}).status_code, 401)
        self.assertEqual(self.client.get("/api/tasks", headers={"Authorization":"Bearer "+self.key}).status_code, 401)
        self.assertEqual(self.client.get("/api/devices", headers=self.auth).json()[0]["status"], "never_seen")
        body, headers = self.packet()
        self.assertEqual(self.post(body, headers, "nas").status_code, 401)
        self.assertEqual(self.post(body, headers, "unknown").status_code, 401)
        self.assertEqual(self.post(body+b" ", headers).status_code, 401)
        self.assertEqual(self.post(body, headers).status_code, 200)
        self.assertEqual(self.post(body, headers).status_code, 409)
        items = self.client.get("/api/devices", headers=self.auth).json()
        self.assertEqual(items[0]["sample"]["processes"], {"java.exe":"running"})
        self.assertEqual(items[1]["status"], "never_seen")
        self.assertEqual(len(self.client.get("/api/devices/desktop/history", headers=self.auth).json()), 1)

    def test_stale_bad_and_invalid_samples(self):
        body, headers = self.packet(stamp=int(time.time())-1000)
        self.assertEqual(self.post(body, headers).status_code, 401)
        body, headers = self.packet(key="c3"*32)
        self.assertEqual(self.post(body, headers).status_code, 401)
        body, headers = self.packet(payload={**self.payload,"cpu_percent":101})
        self.assertEqual(self.post(body, headers).status_code, 422)
        body, headers = self.packet(payload={**self.payload,"unexpected":"secret"})
        self.assertEqual(self.post(body, headers).status_code, 422)

    def test_offline_recovery_and_revocation(self):
        stamp = int(time.time())-10
        body, headers = self.packet(stamp=stamp)
        self.assertEqual(self.post(body, headers).status_code, 200)
        with db(app) as conn:
            conn.execute("UPDATE devices SET last_seen=? WHERE id='desktop'", (time.time()-90,))
        sweep_devices(app, db)
        sweep_devices(app, db)
        self.assertEqual(self.client.get("/api/devices", headers=self.auth).json()[0]["status"], "offline")
        body, headers = self.packet(stamp=stamp+10)
        self.assertEqual(self.post(body, headers).status_code, 200)
        states = [e["status"] for e in self.client.get("/api/events", headers=self.auth).json()]
        self.assertEqual(states, ["online","offline","online"])
        del app.state.device_keys["desktop"]
        body, headers = self.packet(stamp=stamp+11)
        self.assertEqual(self.post(body, headers).status_code, 401)
        self.assertEqual(self.client.get("/api/devices/desktop/history", headers=self.auth).status_code, 404)

    def test_signature_contract(self):
        body, headers = self.packet(stamp=123456)
        expected = hmac.new(bytes.fromhex(self.key), signing_bytes("desktop","123456",body),hashlib.sha256).hexdigest()
        self.assertEqual({k.lower():v for k,v in headers.items()}["x-terra-signature"], expected)
