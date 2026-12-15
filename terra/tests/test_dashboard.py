import re
import unittest
from pathlib import Path

from app import app

DASHBOARD = Path(__file__).resolve().parents[1] / "dashboard.html"

# Every backend route the dashboard depends on, as (method, path template).
REQUIRED_ROUTES = {
    ("GET", "/api/status"), ("GET", "/api/info"), ("GET", "/api/tasks"), ("POST", "/api/tasks"),
    ("PATCH", "/api/tasks/{task_id}"), ("GET", "/api/devices"), ("GET", "/api/events"),
    ("GET", "/api/events/latest"), ("POST", "/api/chat"),
    ("GET", "/api/repositories"), ("POST", "/api/repositories"),
    ("POST", "/api/repositories/{repo_id}/analyses"), ("GET", "/api/repositories/{repo_id}/analyses"),
    ("GET", "/api/repositories/{repo_id}/compare"),
    ("GET", "/api/repository-analyses/{analysis_id}/report"),
    ("POST", "/api/repository-analyses/{analysis_id}/cancel"),
}


class DashboardSourceTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.source = DASHBOARD.read_text(encoding="utf-8")

    def test_dom_is_built_without_html_injection(self):
        for forbidden in (
            "innerHTML", "outerHTML", "insertAdjacentHTML", "document.write",
            "eval(", "new Function", "srcdoc",
        ):
            self.assertNotIn(forbidden, self.source, forbidden)

    def test_no_external_resources_or_secret_persistence(self):
        self.assertIsNone(re.search(r"(?:src|href)=[\"']https?://", self.source))
        self.assertNotIn("@import", self.source)
        for storage in ("localStorage", "sessionStorage", "document.cookie", "indexedDB"):
            self.assertNotIn(storage, self.source)

    def test_every_workspace_is_present(self):
        for workspace in ("overview", "devices", "services", "tasks", "repositories",
                          "assistant", "notifications", "settings"):
            self.assertIn(f'data-workspace="{workspace}"', self.source)
            self.assertIn(f'id="{workspace}"', self.source)

    def test_dashboard_only_uses_routes_the_backend_provides(self):
        routes = {
            (method, route.path)
            for route in app.routes if hasattr(route, "methods")
            for method in route.methods
        }
        self.assertFalse(REQUIRED_ROUTES - routes, REQUIRED_ROUTES - routes)
        # Literal API paths referenced by the script must resolve to a known route template.
        templates = [
            re.compile("^" + re.sub(r"\{[^}]+\}", "[^/]+", path) + "$")
            for _, path in routes if path.startswith("/api/")
        ]
        for literal in set(re.findall(r'"(/api/[^"?]*)', self.source)):
            candidate = literal.rstrip("/")
            self.assertTrue(
                any(t.match(candidate) or t.match(candidate + "/x") for t in templates)
                or any(path.startswith(candidate) for _, path in routes),
                literal,
            )

    def test_dashboard_does_not_advertise_unsupported_repository_actions(self):
        # Local Git subprocess/metadata access is intentionally disabled in the backend;
        # the UI must not offer git branches, remotes or fetch/pull/checkout operations.
        lowered = self.source.lower()
        for unsupported in ("git fetch", "git pull", "git checkout", "remote url", "branches"):
            self.assertNotIn(unsupported, lowered, unsupported)


if __name__ == "__main__":
    unittest.main()
