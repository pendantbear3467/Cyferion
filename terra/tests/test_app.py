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
            "TERRA_INTERVAL": "3600", "TERRA_OLLAMA_URL": "", "TERRA_MODEL": "",
            "TERRA_REPOSITORY_ROOTS": "[]"})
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
        info = self.client.get("/api/info", headers=self.auth)
        self.assertEqual(info.status_code, 200)
        self.assertEqual(info.json()["version"], "0.3.3")
        self.assertIn("failed", info.json()["task_states"])

    def test_task_lifecycle(self):
        created = self.client.post("/api/tasks", headers=self.auth, json={"title":"Review backups"})
        self.assertEqual(created.status_code, 201)
        row = created.json()
        self.assertEqual(row["status"], "pending")
        path = "/api/tasks/" + str(row["id"])
        self.assertEqual(self.client.patch(path, headers=self.auth, json={"status":"in_progress"}).json()["status"], "in_progress")
        self.assertEqual(self.client.patch(path, headers=self.auth, json={"status":"done"}).json()["status"], "done")
        self.assertEqual(self.client.get("/api/tasks", headers=self.auth).json()[0]["status"], "done")
        self.assertEqual(self.client.patch(path, headers=self.auth, json={"status":"bad"}).status_code, 422)
        self.assertEqual(self.client.patch("/api/tasks/999", headers=self.auth, json={"status":"done"}).status_code, 404)

    def test_validation(self):
        self.assertEqual(self.client.post("/api/tasks", headers=self.auth, json={"title":"   "}).status_code, 422)
        self.assertEqual(self.client.post("/api/tasks", headers=self.auth, json={"title":"x"*501}).status_code, 422)
        self.assertEqual(self.client.post("/api/tasks", headers=self.auth, json={"title":"x"*20000}).status_code, 413)
        for url in ("file:///etc/passwd", "https://user:pass@example.com", "http://"):
            with self.assertRaises(ValueError):
                endpoint(url)

    def test_repository_scope_without_roots(self):
        self.assertEqual(self.client.get("/api/repositories").status_code, 401)
        self.assertEqual(self.client.get("/api/repositories", headers=self.auth).json(), [])
        response = self.client.post(
            "/api/repositories",
            headers=self.auth,
            json={"path": "/tmp/not-approved"},
        )
        self.assertEqual(response.status_code, 503)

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


if __name__ == "__main__":
    unittest.main()
