import os
import tempfile
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from app import app, endpoint, sample


class TerraTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        env = patch.dict(os.environ, {"TERRA_TOKEN": "t"*40,
            "TERRA_DB": self.temp.name + "/terra.db", "TERRA_SERVICES": "{}",
            "TERRA_INTERVAL": "3600", "TERRA_OLLAMA_URL": "", "TERRA_MODEL": ""})
        env.start()
        self.addCleanup(env.stop)
        # Disable the concurrent sampler for deterministic API tests.
        async def idle_monitor(_app):
            return
        monitor_patch = patch("app.monitor", new=idle_monitor)
        monitor_patch.start()
        self.addCleanup(monitor_patch.stop)
        self.client = TestClient(app)
        self.client.__enter__()
        self.addCleanup(self.client.__exit__, None, None, None)
        self.auth = {"Authorization": "Bearer " + "t"*40}

    def test_authentication(self):
        self.assertEqual(self.client.get("/health").status_code, 200)
        self.assertEqual(self.client.get("/api/status").status_code, 401)
        self.assertEqual(self.client.get("/api/tasks", headers={"Authorization":"Bearer invalid"}).status_code, 401)
        self.assertEqual(self.client.get("/api/tasks", headers=self.auth).status_code, 200)

    def test_task_lifecycle(self):
        created = self.client.post("/api/tasks", headers=self.auth, json={"title":"Review backups"})
        self.assertEqual(created.status_code, 201)
        row = created.json()
        self.assertEqual(row["status"], "pending")
        path = "/api/tasks/" + str(row["id"])
        self.assertEqual(self.client.patch(path, headers=self.auth, json={"status":"in_progress"}).json()["status"], "in_progress")
        self.assertEqual(self.client.patch(path, headers=self.auth, json={"status":"done"}).json()["status"], "done")
        self.assertEqual(self.client.get("/api/tasks", headers=self.auth).json()[0]["status"], "done")
        self.assertEqual(self.client.patch(path, headers=self.auth, json={"status":"in_progress"}).status_code, 409)
        history = self.client.get(path + "/events", headers=self.auth)
        self.assertEqual(history.status_code, 200)
        self.assertEqual([event["to_status"] for event in history.json()], ["pending", "in_progress", "done"])
        self.assertEqual(self.client.patch(path, headers=self.auth, json={"status":"bad"}).status_code, 422)
        self.assertEqual(self.client.patch("/api/tasks/999", headers=self.auth, json={"status":"done"}).status_code, 404)

    def test_validation(self):
        self.assertEqual(self.client.post("/api/tasks", headers=self.auth, json={"title":"   "}).status_code, 422)
        self.assertEqual(self.client.post("/api/tasks", headers=self.auth, json={"title":"x"*501}).status_code, 422)
        self.assertEqual(self.client.post("/api/tasks", headers=self.auth, json={"title":"x"*20000}).status_code, 413)
        for url in ("file:///etc/passwd", "https://user:pass@example.com", "http://"):
            with self.assertRaises(ValueError):
                endpoint(url)

    def test_monitor_and_history(self):
        with patch("app.probe", return_value={"status":"up"}):
            app.state.services = {"demo":"http://example.invalid"}
            sample(app)
            sample(app)
        with patch("app.probe", return_value={"status":"down"}):
            sample(app)
        status = self.client.get("/api/status", headers=self.auth).json()
        self.assertEqual(status["sample"]["services"]["demo"]["status"], "down")
        events = self.client.get("/api/events", headers=self.auth).json()
        self.assertEqual([e["status"] for e in events if e["service"]=="demo"], ["up","down"])
        self.assertGreaterEqual(len(self.client.get("/api/history", headers=self.auth).json()), 3)

    def test_chat_disabled_and_ui(self):
        self.assertEqual(self.client.post("/api/chat", headers=self.auth, json={"message":"hello"}).status_code, 503)
        home = self.client.get("/")
        self.assertEqual(home.status_code, 200)
        self.assertIn("TERRA", home.text)
        self.assertEqual(home.headers["cache-control"], "no-store")

    def test_every_api_route_requires_authentication(self):
        # Device heartbeats use per-device HMAC signatures instead of the operator token.
        signed = {"/api/agent/{device_id}/heartbeat"}
        checked = 0
        for route in app.routes:
            path = getattr(route, "path", "")
            if not path.startswith("/api/") or path in signed:
                continue
            concrete = path.replace("{task_id}", "1").replace("{device_id}", "device") \
                .replace("{repo_id}", "a" * 24).replace("{analysis_id}", "b" * 32)
            for method in route.methods - {"HEAD", "OPTIONS"}:
                for headers in ({}, {"Authorization": "Bearer wrong"}):
                    response = self.client.request(method, concrete, headers=headers, json={})
                    self.assertEqual(response.status_code, 401, f"{method} {path}")
                    checked += 1
        self.assertGreater(checked, 20)

    def test_info_reports_backend_authoritative_version(self):
        from app import APP_VERSION, TASK_TRANSITIONS
        self.assertEqual(self.client.get("/api/info").status_code, 401)
        info = self.client.get("/api/info", headers=self.auth).json()
        self.assertEqual(info["version"], APP_VERSION)
        self.assertEqual(app.version, APP_VERSION)
        status = self.client.get("/api/status", headers=self.auth).json()
        self.assertEqual(status["version"], APP_VERSION)
        self.assertEqual(set(info["task_transitions"]), set(TASK_TRANSITIONS))
        self.assertIn("failed", info["task_states"])
        self.assertEqual(self.client.get("/health").json(), {"status": "ok"})
        # Only counts are exposed; never configured filesystem paths or repository names.
        self.assertEqual(set(info["repository_intelligence"]),
                         {"approved_local_roots", "approved_github_repositories"})


if __name__ == "__main__":
    unittest.main()
