"""Read-only repository registration and deterministic repository intelligence."""
import asyncio
import ast
import contextlib
import hashlib
import json
import logging
import os
import re
import stat
import sqlite3
import threading
import time
import uuid
from pathlib import Path
from typing import Literal
from urllib.error import HTTPError
from urllib.parse import quote, urlsplit
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener

from fastapi import Depends, Header, HTTPException
from pydantic import BaseModel, ConfigDict, Field


IDENTIFIER = re.compile(r"[A-Za-z0-9_.-]{1,100}")
BRANCH = re.compile(r"[A-Za-z0-9][A-Za-z0-9._/-]{0,199}")
IGNORED = {
    ".git", ".hg", ".svn", ".venv", "venv", "node_modules", "__pycache__",
    ".tox", ".pytest_cache", "dist", "build", "coverage",
}
MANIFESTS = {
    "pyproject.toml", "requirements.txt", "requirements-dev.txt", "package.json",
    "package-lock.json", "Cargo.toml", "Cargo.lock", "go.mod", "pom.xml",
    "build.gradle", "build.gradle.kts", "Gemfile", "composer.json",
}
TEXT_LIMIT = 1024 * 1024
MAX_FILES = 5000
MAX_TOTAL_BYTES = 100 * 1024 * 1024
MAX_DIRECTORIES = 20000
MAX_RELATIVE_PATH = 1024
MAX_FINDINGS = 1000
MAX_QUEUED_ANALYSES = 100
MAX_REPOSITORIES = 100
ANALYSIS_HISTORY_LIMIT = 50
CACHE_ENTRY_LIMIT = 500
ANALYZER_VERSION = "2"
LOG = logging.getLogger("terra.repositories")
SECRET_PATTERNS = (
    ("Private key", re.compile(r"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----", re.I)),
    ("Generic secret assignment", re.compile(
        r"(?i)\b(?:password|passwd|secret|api[_-]?key|token)\b\s*[:=]\s*[\"']?[A-Za-z0-9+/_.-]{16,}"
    )),
)
PROMPT_PATTERNS = (
    "ignore previous instructions",
    "disregard all prior",
    "send the secret",
    "execute shell",
    "system prompt",
)


class AnalysisCancelled(Exception):
    pass


class AnalysisInterrupted(Exception):
    pass


class AnalysisDeadlineExceeded(Exception):
    pass


class AnalysisProviderError(Exception):
    def __init__(self, code: str, message: str, retryable: bool = False, retry_after: int | None = None):
        super().__init__(message)
        self.code = code
        self.retryable = retryable
        self.retry_after = retry_after


class RepositoryInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    owner: str = Field(min_length=1, max_length=100)
    name: str = Field(min_length=1, max_length=100)
    provider: Literal["local", "github"] = "local"
    branch: str = Field(default="main", min_length=1, max_length=200)
    local_path: str | None = Field(default=None, max_length=4096)
    capabilities: list[Literal["inspect", "analyze", "report"]] = Field(
        default_factory=lambda: ["inspect", "analyze", "report"], max_length=3
    )


class GitProvider:
    """Minimal read-only provider interface for future provider implementations."""

    def inspect_commit(self, path: Path) -> str | None:
        raise NotImplementedError

    def recent_changes(self, path: Path) -> list[dict]:
        raise NotImplementedError


class LocalGitProvider(GitProvider):
    """Avoid Git subprocesses because repository metadata can redirect filesystem reads."""

    def inspect_commit(self, path: Path) -> str | None:
        return None

    def recent_changes(self, path: Path) -> list[dict]:
        return []


class GitHubProvider:
    """Read-only GitHub API metadata provider; no mutation or pull-request methods."""

    def __init__(self, token: str | None = None):
        self.token = token
        self.opener = build_opener(ProxyHandler({}), GitHubNoRedirect())

    def request_json(self, url: str):
        parsed = urlsplit(url)
        if (
            parsed.scheme != "https"
            or parsed.hostname != "api.github.com"
            or parsed.username
            or parsed.password
            or parsed.port not in (None, 443)
        ):
            raise AnalysisProviderError("github_invalid_url", "GitHub API URL rejected")
        headers = {
            "Accept": "application/vnd.github+json",
            "User-Agent": "Terra-Repository-Intelligence",
            "X-GitHub-Api-Version": "2022-11-28",
        }
        if self.token:
            headers["Authorization"] = "Bearer " + self.token
        request = Request(url, headers=headers, method="GET")
        for attempt in range(3):
            try:
                with self.opener.open(request, timeout=10) as response:
                    raw = response.read(1048577)
                    link = response.headers.get("Link", "")
                    status = response.status
                    response_headers = response.headers
                if status < 200 or status >= 300:
                    raise AnalysisProviderError(
                        "github_http_error", f"GitHub API returned HTTP {status}"
                    )
                if len(raw) > 1048576:
                    raise AnalysisProviderError(
                        "github_response_too_large", "GitHub API response exceeded 1 MiB"
                    )
                try:
                    payload = json.loads(raw)
                except (json.JSONDecodeError, UnicodeDecodeError) as exc:
                    raise AnalysisProviderError(
                        "github_invalid_response", "GitHub API returned malformed JSON"
                    ) from exc
                return payload, link, response_headers
            except HTTPError as exc:
                status = exc.code
                error_headers = exc.headers or {}
                retry_after = error_headers.get("Retry-After")
                rate_limited = status == 429 or (
                    status == 403 and error_headers.get("X-RateLimit-Remaining") == "0"
                )
                exc.close()
                if rate_limited:
                    delay = 30
                    try:
                        delay = min(max(int(retry_after), 1), 300)
                    except (TypeError, ValueError):
                        pass
                    raise AnalysisProviderError(
                        "github_rate_limited", "GitHub API rate limit reached", True, delay
                    ) from None
                if status in (500, 502, 503, 504) and attempt < 2:
                    time.sleep(0.1 * (attempt + 1))
                    continue
                reason = "GitHub access denied" if status in (401, 403) else (
                    "GitHub repository or resource not found" if status == 404 else
                    f"GitHub API returned HTTP {status}"
                )
                raise AnalysisProviderError(
                    f"github_http_{status}", reason, status in (500, 502, 503, 504)
                ) from None
            except (OSError, TimeoutError) as exc:
                if attempt < 2:
                    time.sleep(0.1 * (attempt + 1))
                    continue
                raise AnalysisProviderError(
                    "github_unavailable", "GitHub API request failed or timed out", True
                ) from exc
        raise AnalysisProviderError("github_unavailable", "GitHub API request failed", True)

    @staticmethod
    def next_link(link: str) -> str | None:
        for match in re.finditer(r"<([^>]+)>;\s*rel=\"([^\"]+)\"", link):
            if match.group(2) == "next":
                return match.group(1)
        return None

    def pages(self, url: str, limit: int = 100, should_cancel=lambda: False) -> list:
        items = []
        current = url
        pages = 0
        while current and len(items) < limit and pages < 10:
            if should_cancel():
                raise AnalysisCancelled()
            payload, link, _ = self.request_json(current)
            if not isinstance(payload, list):
                raise AnalysisProviderError(
                    "github_invalid_response", "GitHub API list response was malformed"
                )
            items.extend(payload[:limit - len(items)])
            current = self.next_link(link)
            pages += 1
        return items

    def commits(self, owner: str, name: str, branch: str, limit: int = 10,
                should_cancel=lambda: False) -> list[dict]:
        root = f"https://api.github.com/repos/{quote(owner)}/{quote(name)}"
        payloads = self.pages(
            f"{root}/commits?sha={quote(branch)}&per_page=100", limit, should_cancel
        )
        result = []
        for item in payloads:
            if not isinstance(item, dict):
                continue
            sha = item.get("sha")
            commit = item.get("commit")
            message = commit.get("message") if isinstance(commit, dict) else None
            if (
                isinstance(sha, str)
                and re.fullmatch(r"[a-fA-F0-9]{40,64}", sha)
                and isinstance(message, str)
            ):
                result.append({"sha": sha[:64], "message": redact_untrusted_text(message[:500])})
        return result

    def inspect(self, owner: str, name: str, branch: str,
                should_cancel=lambda: False, progress=lambda _value: None) -> dict:
        root = f"https://api.github.com/repos/{quote(owner)}/{quote(name)}"
        should_cancel()
        repository, _, _ = self.request_json(root)
        if (
            not isinstance(repository, dict)
            or not isinstance(repository.get("full_name"), str)
            or repository["full_name"].casefold() != f"{owner}/{name}".casefold()
        ):
            raise AnalysisProviderError(
                "github_invalid_response", "GitHub repository metadata was malformed"
            )
        branches_raw = self.pages(
            f"{root}/branches?per_page=100", 100, should_cancel
        )
        branches = [
            {"name": item["name"], "protected": bool(item.get("protected"))}
            for item in branches_raw
            if isinstance(item, dict) and isinstance(item.get("name"), str)
        ]
        if not any(item["name"] == branch for item in branches):
            raise AnalysisProviderError(
                "github_branch_missing", "Approved branch was not found", False
            )
        commits = self.commits(owner, name, branch, 10, should_cancel)
        compare = None
        if len(commits) >= 2:
            should_cancel()
            base, head = commits[1]["sha"], commits[0]["sha"]
            compare_data, _, _ = self.request_json(f"{root}/compare/{quote(base)}...{quote(head)}")
            if isinstance(compare_data, dict):
                compare_files = compare_data.get("files")
                if not isinstance(compare_files, list):
                    compare_files = []
                compare = {
                    "status": (
                        compare_data.get("status")
                        if compare_data.get("status") in ("ahead", "behind", "identical", "diverged")
                        else None
                    ),
                    "ahead_by": compare_data.get("ahead_by") if isinstance(compare_data.get("ahead_by"), int) else None,
                    "behind_by": compare_data.get("behind_by") if isinstance(compare_data.get("behind_by"), int) else None,
                    "total_commits": compare_data.get("total_commits") if isinstance(compare_data.get("total_commits"), int) else None,
                    "files": [
                        {
                            "filename": safe_text(file.get("filename"), 500),
                            "status": safe_text(file.get("status"), 30),
                            "additions": safe_integer(file.get("additions")),
                            "deletions": safe_integer(file.get("deletions")),
                        }
                        for file in compare_files[:100]
                        if isinstance(file, dict)
                    ],
                }
        prs_raw = self.pages(f"{root}/pulls?state=all&per_page=100", 10, should_cancel)
        pull_requests = []
        for pr_index, pr in enumerate(prs_raw, 1):
            should_cancel()
            if not isinstance(pr, dict) or not isinstance(pr.get("number"), int):
                continue
            number = pr["number"]
            head = pr.get("head") if isinstance(pr.get("head"), dict) else {}
            base = pr.get("base") if isinstance(pr.get("base"), dict) else {}
            details = {
                "number": number,
                "title": safe_text(pr.get("title"), 200),
                "state": pr.get("state") if pr.get("state") in ("open", "closed") else None,
                "draft": bool(pr.get("draft")),
                "head_sha": head.get("sha") if isinstance(head.get("sha"), str) else None,
                "base_branch": safe_text(base.get("ref"), 200),
            }
            files = self.pages(
                f"{root}/pulls/{number}/files?per_page=100", 100, should_cancel
            )
            details["changed_files"] = [
                {
                    "filename": safe_text(item.get("filename"), 500),
                    "status": safe_text(item.get("status"), 30),
                    "additions": safe_integer(item.get("additions")),
                    "deletions": safe_integer(item.get("deletions")),
                    "changes": safe_integer(item.get("changes")),
                }
                for item in files if isinstance(item, dict)
            ]
            head_sha = details["head_sha"]
            details["status"] = None
            details["checks"] = []
            details["workflow_runs"] = []
            if isinstance(head_sha, str) and re.fullmatch(r"[a-fA-F0-9]{40,64}", head_sha):
                should_cancel()
                status_data, _, _ = self.request_json(f"{root}/commits/{head_sha}/status")
                if isinstance(status_data, dict):
                    state = status_data.get("state")
                    details["status"] = state if state in ("success", "failure", "pending", "error") else None
                check_data, _, _ = self.request_json(f"{root}/commits/{head_sha}/check-runs?per_page=100")
                if isinstance(check_data, dict) and isinstance(check_data.get("check_runs"), list):
                    details["checks"] = [
                        {
                            "name": safe_text(item.get("name")),
                            "status": safe_text(item.get("status"), 30),
                            "conclusion": safe_text(item.get("conclusion"), 30),
                        }
                        for item in check_data["check_runs"][:100] if isinstance(item, dict)
                    ]
                run_data, _, _ = self.request_json(f"{root}/actions/runs?head_sha={quote(head_sha)}&per_page=10")
                if isinstance(run_data, dict) and isinstance(run_data.get("workflow_runs"), list):
                    for run in run_data["workflow_runs"][:5]:
                        should_cancel()
                        if not isinstance(run, dict) or not isinstance(run.get("id"), int):
                            continue
                        run_info = {
                            "name": safe_text(run.get("name")),
                            "status": safe_text(run.get("status"), 30),
                            "conclusion": safe_text(run.get("conclusion"), 30),
                        }
                        if run_info["conclusion"] == "failure":
                            jobs_data, _, _ = self.request_json(
                                f"{root}/actions/runs/{run['id']}/jobs?per_page=100"
                            )
                            if isinstance(jobs_data, dict) and isinstance(jobs_data.get("jobs"), list):
                                run_info["failures"] = [
                                    {
                                        "job": safe_text(job.get("name")),
                                        "conclusion": job.get("conclusion"),
                                        "failed_steps": [
                                            safe_text(step.get("name"))
                                            for step in job.get("steps", [])
                                            if isinstance(step, dict) and step.get("conclusion") == "failure"
                                        ][:20],
                                    }
                                    for job in jobs_data["jobs"][:100]
                                    if isinstance(job, dict) and job.get("conclusion") == "failure"
                                ]
                        run_info["id"] = run["id"]
                        details["workflow_runs"].append(run_info)
            pull_requests.append(details)
            progress(min(90, 10 + int(pr_index * 80 / max(len(prs_raw), 1))))
        should_cancel()
        workflow_payload, _, _ = self.request_json(
            f"{root}/actions/runs?branch={quote(branch)}&per_page=10"
        )
        workflows = []
        if isinstance(workflow_payload, dict) and isinstance(workflow_payload.get("workflow_runs"), list):
            workflows = [
                {
                    "name": safe_text(item.get("name")),
                    "status": safe_text(item.get("status"), 30),
                    "conclusion": safe_text(item.get("conclusion"), 30),
                    "created_at": safe_text(item.get("created_at"), 40),
                }
                for item in workflow_payload["workflow_runs"][:10]
                if isinstance(item, dict)
            ]
        return {
            "repository": {
                "full_name": repository["full_name"][:200],
                "private": bool(repository.get("private")),
                "default_branch": safe_text(repository.get("default_branch"), 200) or None,
                "language": safe_text(repository.get("language"), 100) or None,
                "archived": bool(repository.get("archived")),
            },
            "branches": branches,
            "commits": commits,
            "compare": compare,
            "pull_requests": pull_requests,
            "workflow_runs": workflows,
        }


class GitHubNoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def redact_untrusted_text(value: str) -> str:
    value = re.sub(
        r"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----.*?-----END (?:RSA |EC |OPENSSH )?PRIVATE KEY-----",
        "[REDACTED PRIVATE KEY]",
        value,
        flags=re.IGNORECASE | re.DOTALL,
    )
    value = re.sub(
        r"\b(?:gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[A-Z0-9]{16})\b",
        "[REDACTED]",
        value,
    )
    for _, pattern in SECRET_PATTERNS:
        value = pattern.sub("[REDACTED]", value)
    return value


def safe_text(value, limit: int = 150) -> str:
    return redact_untrusted_text(value[:limit]) if isinstance(value, str) else ""


def safe_integer(value) -> int | None:
    return value if isinstance(value, int) and not isinstance(value, bool) else None


def load_approved_lists(app):
    try:
        roots = json.loads(os.getenv("TERRA_REPOSITORY_ROOTS") or "[]")
        github = json.loads(os.getenv("TERRA_GITHUB_REPOSITORIES") or "[]")
    except json.JSONDecodeError as exc:
        raise RuntimeError("Invalid repository allowlist configuration") from exc
    if not isinstance(roots, list) or len(roots) > 20:
        raise RuntimeError("TERRA_REPOSITORY_ROOTS must be a list with at most 20 entries")
    if not isinstance(github, list) or len(github) > 100:
        raise RuntimeError("TERRA_GITHUB_REPOSITORIES must be a list with at most 100 entries")
    resolved_roots = []
    for item in roots:
        if not isinstance(item, str) or not item or not Path(item).is_absolute():
            raise RuntimeError("Invalid approved repository root")
        try:
            resolved = Path(item).resolve(strict=True)
        except (OSError, RuntimeError) as exc:
            raise RuntimeError("Approved repository root does not exist") from exc
        if not resolved.is_dir():
            raise RuntimeError("Approved repository root does not exist")
        if resolved.parent == resolved:
            raise RuntimeError("Filesystem root cannot be an approved repository root")
        resolved_roots.append(resolved)
    allowed_github = set()
    for item in github:
        if not isinstance(item, str) or "/" not in item:
            raise RuntimeError("Invalid GitHub repository allowlist entry")
        owner, name = item.split("/", 1)
        if not IDENTIFIER.fullmatch(owner) or not IDENTIFIER.fullmatch(name):
            raise RuntimeError("Invalid GitHub repository allowlist entry")
        allowed_github.add(f"{owner}/{name}".casefold())
    app.state.repository_roots = resolved_roots
    app.state.github_repositories = allowed_github


def init_repositories(app, db):
    load_approved_lists(app)
    app.state.github_provider = GitHubProvider(os.getenv("TERRA_GITHUB_TOKEN"))
    with db(app) as conn:
        conn.execute("BEGIN IMMEDIATE")
        statements = (
            """CREATE TABLE IF NOT EXISTS repositories(
            id TEXT PRIMARY KEY, owner TEXT NOT NULL, name TEXT NOT NULL,
            provider TEXT NOT NULL, branch TEXT NOT NULL, local_path TEXT,
            capabilities TEXT NOT NULL, registered REAL NOT NULL,
            last_inspected REAL, "commit" TEXT, analysis_status TEXT NOT NULL,
            UNIQUE(owner,name,provider))""",
            """CREATE TABLE IF NOT EXISTS repository_analyses(
            id TEXT PRIMARY KEY, repository_id TEXT NOT NULL, "commit" TEXT,
            status TEXT NOT NULL, task_id INTEGER, created REAL NOT NULL,
            updated REAL NOT NULL, error TEXT)""",
            """CREATE TABLE IF NOT EXISTS repository_findings(
            id TEXT PRIMARY KEY, repository_id TEXT NOT NULL, "commit" TEXT,
            file TEXT, start_line INTEGER, end_line INTEGER,
            category TEXT NOT NULL, severity TEXT NOT NULL,
            description TEXT NOT NULL, evidence TEXT NOT NULL,
            confidence REAL NOT NULL, remediation TEXT NOT NULL,
            verification TEXT NOT NULL, status TEXT NOT NULL,
            created REAL NOT NULL)""",
            """CREATE TABLE IF NOT EXISTS repository_reports(
            repository_id TEXT PRIMARY KEY, "commit" TEXT, created REAL NOT NULL,
            report_json TEXT NOT NULL)""",
            """CREATE TABLE IF NOT EXISTS repository_report_history(
            analysis_id TEXT PRIMARY KEY, repository_id TEXT NOT NULL,
            "commit" TEXT, created REAL NOT NULL, content_digest TEXT,
            config_version TEXT NOT NULL, report_json TEXT NOT NULL)""",
            """CREATE TABLE IF NOT EXISTS repository_analysis_cache(
            cache_key TEXT PRIMARY KEY, repository_id TEXT NOT NULL,
            "commit" TEXT, content_digest TEXT NOT NULL, config_version TEXT NOT NULL,
            created REAL NOT NULL, report_json TEXT NOT NULL)""",
        )
        for statement in statements:
            conn.execute(statement)
        migrations = {
            "repository_analyses": {
                "attempt": "INTEGER NOT NULL DEFAULT 0",
                "max_attempts": "INTEGER NOT NULL DEFAULT 3",
                "next_attempt": "REAL NOT NULL DEFAULT 0",
                "worker_id": "TEXT",
                "lease_expires": "REAL",
                "heartbeat": "REAL",
                "progress": "INTEGER NOT NULL DEFAULT 0",
                "cancel_requested": "INTEGER NOT NULL DEFAULT 0",
                "request_key": "TEXT",
                "started": "REAL",
                "finished": "REAL",
                "content_digest": "TEXT",
                "config_version": "TEXT NOT NULL DEFAULT '1'",
                "failure_code": "TEXT",
            },
            "repository_findings": {
                "analysis_id": "TEXT",
                "fingerprint": "TEXT",
                "lifecycle_status": "TEXT NOT NULL DEFAULT 'current'",
            },
        }
        for table, columns in migrations.items():
            present = {row["name"] for row in conn.execute(f"PRAGMA table_info({table})")}
            for name, declaration in columns.items():
                if name not in present:
                    conn.execute(
                        f"ALTER TABLE {table} ADD COLUMN {name} {declaration}"
                    )
        conn.execute(
            "CREATE UNIQUE INDEX IF NOT EXISTS repository_analysis_request "
            "ON repository_analyses(request_key) WHERE request_key IS NOT NULL"
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS repository_analysis_queue "
            "ON repository_analyses(status,next_attempt,created)"
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS repository_findings_revision "
            "ON repository_findings(repository_id,analysis_id,fingerprint)"
        )


def recover_repository_analyses(app, db):
    now = time.time()
    with db(app) as conn:
        conn.execute("BEGIN IMMEDIATE")
        rows = conn.execute(
            """SELECT id,task_id,attempt,max_attempts,cancel_requested
            FROM repository_analyses
            WHERE status='running' AND (lease_expires IS NULL OR lease_expires<=?)""",
            (now,),
        ).fetchall()
        for row in rows:
            cancelled = bool(row["cancel_requested"])
            retry = not cancelled and row["attempt"] < row["max_attempts"]
            status = "cancelled" if cancelled else ("queued" if retry else "failed")
            due = now + min(60, 2 ** max(0, row["attempt"] - 1)) if retry else now
            reason = "Analysis cancellation confirmed" if cancelled else "Expired worker lease after interruption"
            conn.execute(
                """UPDATE repository_analyses SET status=?,updated=?,error=?,
                failure_code=?,next_attempt=?,worker_id=NULL,
                lease_expires=NULL,heartbeat=NULL,finished=?,progress=0 WHERE id=?""",
                (status, now, reason,
                 "cancelled_by_request" if cancelled else "worker_lease_expired",
                 due, None if retry else now, row["id"]),
            )
            conn.execute(
                "UPDATE repositories SET analysis_status=? "
                "WHERE id=(SELECT repository_id FROM repository_analyses WHERE id=?)",
                (status, row["id"]),
            )
            if row["task_id"]:
                task_status = "cancelled" if cancelled else ("retry_scheduled" if retry else "failed")
                conn.execute(
                    """UPDATE tasks SET status=?,updated=?,failure_reason=?,
                    retry_count=retry_count+? WHERE id=? AND status='running'""",
                    (task_status, now, reason, int(retry), row["task_id"]),
                )
                conn.execute(
                    "INSERT INTO task_events(task_id,ts,from_status,to_status,detail) "
                    "VALUES(?,?,?,?,?)",
                    (row["task_id"], now, "running", task_status, reason),
                )


def resolve_local_repository(app, requested: str) -> Path:
    if not app.state.repository_roots:
        raise HTTPException(403, "No approved repository roots configured")
    path = Path(requested).expanduser()
    try:
        resolved = path.resolve(strict=True)
    except (FileNotFoundError, RuntimeError):
        raise HTTPException(404, "Repository path does not exist") from None
    if not resolved.is_dir():
        raise HTTPException(422, "Repository path is not a directory")
    for root in app.state.repository_roots:
        try:
            resolved.relative_to(root)
            return resolved
        except ValueError:
            continue
    raise HTTPException(403, "Repository path is outside approved repository roots")


def resolve_registered_repository(app, stored_path: str) -> Path:
    try:
        candidate = Path(stored_path)
        resolved = candidate.resolve(strict=True)
    except (OSError, RuntimeError):
        raise AnalysisProviderError("repository_missing", "Registered repository is unavailable") from None
    if not resolved.is_dir():
        raise AnalysisProviderError("repository_missing", "Registered repository is not a directory")
    for root in app.state.repository_roots:
        try:
            resolved.relative_to(root)
            return resolved
        except ValueError:
            continue
    raise AnalysisProviderError("repository_path_denied", "Registered repository is outside approved roots")


def repository_identifier(owner: str, name: str, provider: str) -> str:
    if not IDENTIFIER.fullmatch(owner) or not IDENTIFIER.fullmatch(name):
        raise HTTPException(422, "Invalid repository owner or name")
    key = f"{provider}:{owner}/{name}"
    return hashlib.sha256(key.encode()).hexdigest()[:24]


def validate_repository_id(repo_id: str) -> None:
    if not re.fullmatch(r"[a-f0-9]{24}", repo_id):
        raise HTTPException(422, "Invalid repository identifier")


def validate_analysis_id(analysis_id: str) -> None:
    if not re.fullmatch(r"[a-f0-9]{32}", analysis_id):
        raise HTTPException(422, "Invalid analysis identifier")


def require_capability(repo_row, capability: str) -> None:
    capabilities = json.loads(repo_row["capabilities"])
    if capability not in capabilities:
        raise HTTPException(403, f"Repository capability '{capability}' is not granted")


def analysis_repository(conn, repo_id: str):
    repository = conn.execute(
        "SELECT capabilities FROM repositories WHERE id=?", (repo_id,)
    ).fetchone()
    if not repository:
        raise HTTPException(404, "Unknown repository")
    return repository


def _is_reparse_point(path: Path) -> bool:
    try:
        if path.is_symlink():
            return True
        is_junction = getattr(path, "is_junction", None)
        if is_junction and is_junction():
            return True
        attributes = path.lstat().st_file_attributes
    except (AttributeError, OSError):
        return False
    return bool(attributes & getattr(stat, "FILE_ATTRIBUTE_REPARSE_POINT", 0x400))


def read_source_bytes(repo_path: Path, relative_path: str) -> bytes | None:
    parts = Path(relative_path).parts
    if not parts or any(part in ("", ".", "..") for part in parts):
        return None
    if os.name == "posix" and os.open in getattr(os, "supports_dir_fd", set()):
        root_fd = None
        current_fd = None
        try:
            root_fd = os.open(
                repo_path,
                os.O_RDONLY | getattr(os, "O_DIRECTORY", 0) | getattr(os, "O_NOFOLLOW", 0),
            )
            current_fd = root_fd
            for part in parts[:-1]:
                child_fd = os.open(
                    part,
                    os.O_RDONLY | getattr(os, "O_DIRECTORY", 0) | getattr(os, "O_NOFOLLOW", 0),
                    dir_fd=current_fd,
                )
                if current_fd != root_fd:
                    os.close(current_fd)
                current_fd = child_fd
            file_fd = os.open(
                parts[-1],
                os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0),
                dir_fd=current_fd,
            )
            file_stat = os.fstat(file_fd)
            if not stat.S_ISREG(file_stat.st_mode) or file_stat.st_size > TEXT_LIMIT:
                os.close(file_fd)
                return None
            with os.fdopen(file_fd, "rb") as source:
                raw = source.read(TEXT_LIMIT + 1)
            if len(raw) > TEXT_LIMIT:
                return None
            return None if b"\0" in raw else raw
        except (OSError, UnicodeDecodeError):
            return None
        finally:
            if current_fd is not None and current_fd != root_fd:
                os.close(current_fd)
            if root_fd is not None:
                os.close(root_fd)
    try:
        current = repo_path
        for part in parts:
            current = current / part
            if _is_reparse_point(current):
                return None
        if not current.resolve(strict=True).is_relative_to(repo_path.resolve(strict=True)):
            return None
        with current.open("rb") as source:
            raw = source.read(TEXT_LIMIT + 1)
        if len(raw) > TEXT_LIMIT:
            return None
        return None if b"\0" in raw else raw
    except (OSError, RuntimeError, UnicodeDecodeError):
        return None


def read_source_file(repo_path: Path, relative_path: str) -> str | None:
    raw = read_source_bytes(repo_path, relative_path)
    return raw.decode("utf-8", "replace") if raw is not None else None


def digest_source_files(repo_path: Path, paths: list[str], should_cancel=lambda: False) -> str | None:
    digest = hashlib.sha256()
    for relative_path in paths:
        if should_cancel():
            raise AnalysisCancelled()
        raw = read_source_bytes(repo_path, relative_path)
        if raw is None:
            continue
        update_content_digest(digest, relative_path, raw)
    return digest.hexdigest()


def update_content_digest(digest, relative_path: str, raw: bytes) -> None:
    encoded_path = relative_path.encode("utf-8", "surrogatepass")
    digest.update(len(encoded_path).to_bytes(4, "big"))
    digest.update(encoded_path)
    digest.update(len(raw).to_bytes(8, "big"))
    digest.update(raw)


def inspect_files(repo_path: Path, should_cancel=lambda: False) -> dict:
    languages = {}
    manifests = []
    docs = []
    test_dirs = []
    ci_files = []
    source_files = []
    total_bytes = 0
    skipped_files = 0
    visited_directories = 0
    entries_seen = 0
    directory_signatures = {}
    file_signatures = {}
    inspection_errors = 0
    limits_hit = set()
    pending = [repo_path]
    while pending:
        if should_cancel():
            raise AnalysisCancelled()
        current_path = pending.pop()
        visited_directories += 1
        rel_dir = current_path.relative_to(repo_path).as_posix()
        if len(rel_dir) > MAX_RELATIVE_PATH:
            skipped_files += 1
            continue
        if rel_dir != "." and any(part.lower() in ("test", "tests") for part in rel_dir.split("/")):
            test_dirs.append(rel_dir)
        try:
            directory_stat = current_path.stat(follow_symlinks=False)
            directory_signatures[rel_dir] = (
                directory_stat.st_dev, directory_stat.st_ino,
                directory_stat.st_mtime_ns, directory_stat.st_ctime_ns,
            )
            entries = os.scandir(current_path)
        except OSError:
            skipped_files += 1
            inspection_errors += 1
            continue
        with entries:
            for entry in entries:
                entries_seen += 1
                if entries_seen % 64 == 0:
                    should_cancel()
                if entries_seen > MAX_FILES + MAX_DIRECTORIES:
                    limits_hit.add("entry_limit")
                    pending.clear()
                    break
                if len(source_files) >= MAX_FILES:
                    limits_hit.add("file_limit")
                    break
                if _is_reparse_point(Path(entry.path)):
                    skipped_files += 1
                    continue
                try:
                    is_directory = entry.is_dir(follow_symlinks=False)
                except OSError:
                    skipped_files += 1
                    continue
                if is_directory:
                    if entry.name not in IGNORED:
                        if visited_directories + len(pending) >= MAX_DIRECTORIES:
                            limits_hit.add("directory_limit")
                        else:
                            pending.append(Path(entry.path))
                    else:
                        skipped_files += 1
                    continue
                try:
                    # DirEntry.stat() reports st_dev/st_ino as 0 on Windows, which never
                    # matches the later Path.stat() used by the snapshot checks; use lstat.
                    entry_stat = os.lstat(entry.path)
                except OSError:
                    skipped_files += 1
                    continue
                if not stat.S_ISREG(entry_stat.st_mode):
                    skipped_files += 1
                    continue
                size = entry_stat.st_size
                if size > TEXT_LIMIT:
                    skipped_files += 1
                    continue
                if total_bytes + size > MAX_TOTAL_BYTES:
                    limits_hit.add("byte_limit")
                    skipped_files += 1
                    continue
                total_bytes += size
                rel = Path(entry.path).relative_to(repo_path).as_posix()
                if len(rel) > MAX_RELATIVE_PATH:
                    skipped_files += 1
                    continue
                source_files.append(rel)
                file_signatures[rel] = (
                    entry_stat.st_dev, entry_stat.st_ino, entry_stat.st_size,
                    entry_stat.st_mtime_ns, entry_stat.st_ctime_ns,
                )
                suffix = Path(entry.name).suffix.lower()
                if suffix:
                    languages[suffix] = languages.get(suffix, 0) + 1
                if entry.name in MANIFESTS:
                    manifests.append(rel)
                if entry.name.lower().startswith("readme") or suffix in (".md", ".rst"):
                    docs.append(rel)
                if rel.startswith(".github/workflows/") or entry.name.lower() in (
                    "dockerfile", "compose.yaml", "compose.yml"
                ):
                    ci_files.append(rel)
        if len(source_files) >= MAX_FILES:
            break
        if visited_directories >= MAX_DIRECTORIES and pending:
            limits_hit.add("directory_limit")
            break
    if pending and len(source_files) >= MAX_FILES:
        limits_hit.add("file_limit")
    if inspection_errors:
        limits_hit.add("inspection_error")
    return {
        "languages": languages,
        "manifests": sorted(set(manifests)),
        "docs": sorted(set(docs)),
        "test_dirs": sorted(set(test_dirs)),
        "ci_files": sorted(set(ci_files)),
        "source_files": sorted(source_files),
        "total_bytes": total_bytes,
        "files_inspected": len(source_files),
        "files_skipped": skipped_files,
        "directories_inspected": visited_directories,
        "limits_hit": sorted(limits_hit),
        "directory_signatures": directory_signatures,
        "file_signatures": file_signatures,
        "inspection_errors": inspection_errors,
    }


def directory_snapshot_stable(repo_path: Path, signatures: dict) -> bool:
    for relative_path, expected in signatures.items():
        path = repo_path if relative_path == "." else repo_path / relative_path
        try:
            current = path.stat(follow_symlinks=False)
        except OSError:
            return False
        actual = current.st_dev, current.st_ino, current.st_mtime_ns, current.st_ctime_ns
        if actual != expected or not stat.S_ISDIR(current.st_mode):
            return False
    return True


def file_snapshot_stable(repo_path: Path, signatures: dict) -> bool:
    for relative_path, expected in signatures.items():
        try:
            current = (repo_path / relative_path).stat(follow_symlinks=False)
        except OSError:
            return False
        actual = (
            current.st_dev, current.st_ino, current.st_size,
            current.st_mtime_ns, current.st_ctime_ns,
        )
        if actual != expected or not stat.S_ISREG(current.st_mode):
            return False
    return True


def filesystem_snapshot_stable(repo_path: Path, inventory: dict) -> bool:
    return (
        directory_snapshot_stable(repo_path, inventory["directory_signatures"])
        and file_snapshot_stable(repo_path, inventory["file_signatures"])
    )


def finding(repo_id: str, commit: str, rel: str | None, line: int | None,
            category: str, severity: str, description: str, evidence: str,
            confidence: float, remediation: str, verification: str, status: str = "suspected") -> dict:
    return {
        "id": uuid.uuid4().hex,
        "repository_id": repo_id,
        "commit": commit,
        "file": rel,
        "start_line": line,
        "end_line": line,
        "category": category,
        "severity": severity,
        "description": description,
        "evidence": evidence,
        "confidence": confidence,
        "remediation": remediation,
        "verification": verification,
        "status": status,
        "created": time.time(),
    }


def analyze_repository(app, db, repo_row: dict, should_cancel=lambda: False, progress=lambda _value: None) -> dict:
    started = time.monotonic()
    repo_id = repo_row["id"]
    path = resolve_registered_repository(app, repo_row["local_path"]) if repo_row["local_path"] else None
    commit = None
    recent = []
    github_intelligence = None
    if path:
        provider = LocalGitProvider()
        commit = provider.inspect_commit(path)
        recent = provider.recent_changes(path)
    else:
        if f"{repo_row['owner']}/{repo_row['name']}".casefold() not in app.state.github_repositories:
            raise AnalysisProviderError(
                "repository_path_denied", "GitHub repository is no longer approved"
            )
        github_intelligence = app.state.github_provider.inspect(
            repo_row["owner"], repo_row["name"], repo_row["branch"],
            should_cancel, progress,
        )
        recent = github_intelligence["commits"]
        commit = recent[0]["sha"] if recent else None

    inventory = {
        "languages": {}, "manifests": [], "docs": [], "test_dirs": [],
        "ci_files": [], "source_files": [], "total_bytes": 0,
        "files_inspected": 0, "files_skipped": 0, "directories_inspected": 0,
        "limits_hit": [], "directory_signatures": {}, "file_signatures": {},
        "inspection_errors": 0,
    }
    findings = []
    content_digest = None
    content_cache_key = None
    analysis_digest = hashlib.sha256()
    cache_eligible = False
    analyzed_paths = []
    if path:
        inventory = inspect_files(path, should_cancel)
        snapshot_stable = filesystem_snapshot_stable(path, inventory)
        if not snapshot_stable:
            inventory["limits_hit"].append("filesystem_changed_during_analysis")
        if not inventory["limits_hit"] and not inventory["inspection_errors"]:
            content_digest = digest_source_files(path, inventory["source_files"], should_cancel)
            snapshot_stable = filesystem_snapshot_stable(path, inventory)
            if not snapshot_stable:
                inventory["limits_hit"].append("filesystem_changed_during_analysis")
            if content_digest and snapshot_stable:
                cache_material = json.dumps([
                    repo_id, repo_row["provider"], repo_row["branch"], commit,
                    inventory["source_files"],
                    sorted(inventory["directory_signatures"].items()),
                    content_digest, ANALYZER_VERSION,
                ], separators=(",", ":"))
                content_cache_key = hashlib.sha256(cache_material.encode()).hexdigest()
                with db(app) as conn:
                    cached = conn.execute(
                        "SELECT report_json FROM repository_analysis_cache WHERE cache_key=?",
                        (content_cache_key,),
                    ).fetchone()
                if cached:
                    if filesystem_snapshot_stable(path, inventory):
                        report = json.loads(cached["report_json"])
                        report["analysis"]["cache_hit"] = True
                        report["analysis"]["duration_seconds"] = round(
                            time.monotonic() - started, 3
                        )
                        return report
                    inventory["limits_hit"].append("filesystem_changed_during_analysis")
                else:
                    cache_eligible = filesystem_snapshot_stable(path, inventory)
                    if not cache_eligible:
                        inventory["limits_hit"].append("filesystem_changed_during_analysis")
        total_files = max(1, inventory["files_inspected"])
        for index, rel in enumerate(inventory["source_files"], 1):
            if should_cancel():
                raise AnalysisCancelled()
            raw = read_source_bytes(path, rel)
            if raw is None:
                inventory["files_skipped"] += 1
                continue
            analyzed_paths.append(rel)
            update_content_digest(analysis_digest, rel, raw)
            text = raw.decode("utf-8", "replace")
            file_path = path / rel
            for label, pattern in SECRET_PATTERNS:
                match = pattern.search(text)
                if match:
                    line = text.count("\n", 0, match.start()) + 1
                    findings.append(finding(
                        repo_id, commit or "", rel, line, "Security", "high",
                        f"Possible {label.lower()} material detected",
                        "Pattern matched; matched secret text omitted",
                        0.75,
                        "Move the credential to a secret store and rotate it if it is real.",
                        "Inspect the exact file locally; verify that it is not a placeholder.",
                        "suspected",
                    ))
                    break
            lower = text.lower()
            for phrase in PROMPT_PATTERNS:
                if phrase in lower:
                    line = text.lower().find(phrase)
                    line_number = text.count("\n", 0, line) + 1
                    findings.append(finding(
                        repo_id, commit or "", rel, line_number, "Prompt injection", "medium",
                        "Repository content contains instruction-like text",
                        f"Contains phrase '{phrase}'; content is treated as untrusted",
                        0.90,
                        "Remove or clearly quarantine the instruction-like text.",
                        "Review repository context and ensure it cannot influence autonomous actions.",
                        "suspected",
                    ))
                    break
            if file_path.suffix.lower() == ".py":
                try:
                    tree = ast.parse(text, filename=rel)
                except SyntaxError as exc:
                    findings.append(finding(
                        repo_id, commit or "", rel, exc.lineno, "Syntax", "high",
                        "Python syntax error detected",
                        str(exc.msg),
                        1.0,
                        "Correct the Python syntax error.",
                        "Parse the file with Python AST or compile it.",
                        "verified",
                    ))
                else:
                    for node in ast.walk(tree):
                        if isinstance(node, ast.ImportFrom) and node.level > 0:
                            module = node.module or ""
                            candidate = file_path.parent
                            for _ in range(node.level - 1):
                                candidate = candidate.parent
                            target = candidate / module.replace(".", "/")
                            if not target.exists() and not (target.with_suffix(".py")).exists():
                                findings.append(finding(
                                    repo_id, commit or "", rel, getattr(node, "lineno", None),
                                    "Import", "medium",
                                    "Possible unresolved relative Python import",
                                    "Relative import target was not found within the inspected repository",
                                    0.65,
                                    "Verify the package layout or correct the relative import.",
                                    "Resolve the import with the project interpreter.",
                                    "suspected",
                                ))
            counts = {}
            for line in text.splitlines():
                normalized = line.strip()
                if len(normalized) >= 40:
                    counts[normalized] = counts.get(normalized, 0) + 1
            repeated = max(counts.values(), default=0)
            if repeated >= 8:
                findings.append(finding(
                    repo_id, commit or "", rel, None, "Duplication", "low",
                    "Repeated source line detected",
                    f"The same normalized line occurred {repeated} times",
                    0.50,
                    "Consider extracting repeated content only if it improves clarity.",
                    "Review the source and compare surrounding context.",
                    "suspected",
                ))
            progress(min(90, 10 + int(index * 80 / total_files)))
        if cache_eligible and analysis_digest.hexdigest() != content_digest:
            cache_eligible = False
            inventory["limits_hit"].append("filesystem_changed_during_analysis")
        if cache_eligible and not filesystem_snapshot_stable(path, inventory):
            cache_eligible = False
            inventory["limits_hit"].append("filesystem_changed_during_analysis")
        if inventory["inspection_errors"]:
            cache_eligible = False
        if inventory["source_files"] and not inventory["test_dirs"]:
            findings.append(finding(
                repo_id, commit or "", None, None, "Testing", "medium",
                "No conventional test directory detected",
                f"Inspected {len(inventory['source_files'])} bounded source files",
                0.65,
                "Add focused tests and a conventional test directory.",
                "Confirm test discovery and run the project test command.",
                "suspected",
            ))
        if not inventory["manifests"]:
            findings.append(finding(
                repo_id, commit or "", None, None, "Configuration", "low",
                "No supported dependency manifest detected",
                "Supported manifests were checked at bounded repository depth",
                0.55,
                "Confirm whether dependencies are intentionally unmanaged.",
                "Review the repository build and dependency setup.",
                "suspected",
            ))

    findings_truncated = len(findings) > MAX_FINDINGS
    if findings_truncated:
        severity_order = {"high": 0, "medium": 1, "low": 2}
        findings = sorted(
            findings,
            key=lambda item: severity_order.get(item["severity"], 3),
        )[:MAX_FINDINGS]
        inventory["limits_hit"].append("finding_limit")
        cache_eligible = False

    report = {
        "analysis": {
            "duration_seconds": round(time.monotonic() - started, 3),
            "analyzer_version": ANALYZER_VERSION,
            "config_version": ANALYZER_VERSION,
            "cache_hit": False,
            "cache_eligible": cache_eligible,
            "content_digest": content_digest,
            "analyzed_paths": analyzed_paths,
            "files_inspected": inventory["files_inspected"],
            "files_skipped": inventory["files_skipped"],
            "directories_inspected": inventory["directories_inspected"],
            "bytes_considered": inventory["total_bytes"],
            "limits_hit": inventory["limits_hit"],
            "findings_truncated": findings_truncated,
        },
        "repository_overview": {
            "id": repo_id,
            "owner": repo_row["owner"],
            "name": repo_row["name"],
            "provider": repo_row["provider"],
            "branch": repo_row["branch"],
            "commit": commit,
        },
        "architecture_summary": {
            "languages": inventory["languages"],
            "manifests": inventory["manifests"],
            "ci_files": inventory["ci_files"],
            "documentation": inventory["docs"],
            "test_directories": inventory["test_dirs"],
        },
        "recent_changes": recent,
        "github_intelligence": github_intelligence,
        "build_status": (
            {
                "status": "observed",
                "workflow_runs": github_intelligence["workflow_runs"],
            }
            if github_intelligence else
            {"status": "unknown", "limitations": ["No build execution is performed for local repositories"]}
        ),
        "test_status": {
            "status": (
                github_intelligence["workflow_runs"][-1]["conclusion"]
                if github_intelligence and github_intelligence["workflow_runs"]
                else "unknown"
            ),
            "test_directories": inventory["test_dirs"],
            "limitations": ["Tests are not executed by repository discovery"],
        },
        "security_findings": [item for item in findings if item["category"] in ("Security", "Prompt injection")],
        "reliability_findings": [item for item in findings if item["category"] in ("Syntax", "Testing")],
        "maintainability_findings": [item for item in findings if item["category"] == "Configuration"],
        "findings": findings,
        "prioritized_recommendations": [
            item["remediation"] for item in sorted(
                findings,
                key=lambda item: {"high": 0, "medium": 1, "low": 2}.get(item["severity"], 3),
            )
        ],
        "unknowns_and_limitations": [
            "Deterministic static analysis only; no AI model is required.",
            "Text files larger than 1 MiB are excluded.",
            "Inspection is limited to 5000 files and 100 MiB.",
            "Directory traversal is capped at 20000 directories and 25000 entries.",
            f"At most {MAX_FINDINGS} findings are retained per analysis.",
            "Symlinks and ignored directories are not followed.",
        ],
    }
    if "filesystem_changed_during_analysis" in inventory["limits_hit"]:
        report["unknowns_and_limitations"].append(
            "Repository files changed during analysis; this snapshot was not cached."
        )
    if findings_truncated:
        report["unknowns_and_limitations"].append(
            "Finding limit reached; omitted findings are not considered resolved."
        )
    report["analysis"]["cache_key"] = content_cache_key if cache_eligible else None
    return report


def install_repository_routes(app, db, authorize):
    @app.post("/api/repositories", status_code=201, dependencies=[Depends(authorize)])
    def register_repository(payload: RepositoryInput):
        if not IDENTIFIER.fullmatch(payload.owner) or not IDENTIFIER.fullmatch(payload.name):
            raise HTTPException(422, "Invalid repository owner or name")
        if (
            not BRANCH.fullmatch(payload.branch)
            or ".." in payload.branch
            or "//" in payload.branch
            or payload.branch.endswith(("/", "."))
        ):
            raise HTTPException(422, "Invalid repository branch")
        if len(payload.capabilities) != len(set(payload.capabilities)):
            raise HTTPException(422, "Duplicate repository capabilities")
        if payload.provider == "github":
            key = f"{payload.owner}/{payload.name}".casefold()
            if key not in app.state.github_repositories:
                raise HTTPException(403, "GitHub repository is not explicitly approved")
            local_path = None
        else:
            if not payload.local_path:
                raise HTTPException(422, "local_path is required for local repositories")
            local_path = str(resolve_local_repository(app, payload.local_path))
        repo_id = repository_identifier(payload.owner, payload.name, payload.provider)
        now = time.time()
        try:
            with db(app) as conn:
                conn.execute("BEGIN IMMEDIATE")
                if conn.execute("SELECT COUNT(*) FROM repositories").fetchone()[0] >= MAX_REPOSITORIES:
                    raise HTTPException(429, "Repository registration limit reached")
                conn.execute(
                    """INSERT INTO repositories(
                    id,owner,name,provider,branch,local_path,capabilities,
                    registered,last_inspected,"commit",analysis_status)
                    VALUES(?,?,?,?,?,?,?,?,?,?,?)""",
                    (repo_id, payload.owner, payload.name, payload.provider, payload.branch,
                     local_path, json.dumps(payload.capabilities), now, None, None, "registered"),
                )
        except sqlite3.IntegrityError:
            raise HTTPException(409, "Repository is already registered") from None
        with db(app) as conn:
            row = conn.execute("SELECT * FROM repositories WHERE id=?", (repo_id,)).fetchone()
        return dict(row) | {"capabilities": json.loads(row["capabilities"])}

    @app.get("/api/repositories", dependencies=[Depends(authorize)])
    def list_repositories(limit: int = 100, offset: int = 0):
        limit = min(max(limit, 1), 100)
        offset = max(offset, 0)
        with db(app) as conn:
            rows = conn.execute(
                "SELECT * FROM repositories ORDER BY registered DESC LIMIT ? OFFSET ?",
                (limit, offset),
            ).fetchall()
        return [
            dict(row) | {"capabilities": json.loads(row["capabilities"])}
            for row in rows
        ]

    @app.post("/api/repositories/{repo_id}/analyses", status_code=202, dependencies=[Depends(authorize)])
    def request_analysis(repo_id: str, idempotency_key: str | None = Header(default=None)):
        validate_repository_id(repo_id)
        if idempotency_key is not None and not re.fullmatch(r"[A-Za-z0-9._:-]{1,128}", idempotency_key):
            raise HTTPException(422, "Invalid Idempotency-Key")
        with db(app) as conn:
            conn.execute("BEGIN IMMEDIATE")
            repo = conn.execute("SELECT * FROM repositories WHERE id=?", (repo_id,)).fetchone()
            if not repo:
                raise HTTPException(404, "Unknown repository")
            require_capability(repo, "analyze")
            if idempotency_key:
                existing = conn.execute(
                    "SELECT * FROM repository_analyses WHERE request_key=?",
                    (idempotency_key,),
                ).fetchone()
                if existing:
                    if existing["repository_id"] != repo_id:
                        raise HTTPException(409, "Idempotency-Key is already used")
                    return analysis_response(existing)
            active = conn.execute(
                """SELECT * FROM repository_analyses
                WHERE repository_id=? AND status IN ('queued','running')
                ORDER BY created DESC LIMIT 1""",
                (repo_id,),
            ).fetchone()
            if active:
                return analysis_response(active)
            queued_count = conn.execute(
                "SELECT COUNT(*) FROM repository_analyses WHERE status IN ('queued','running')"
            ).fetchone()[0]
            if queued_count >= MAX_QUEUED_ANALYSES:
                raise HTTPException(429, "Repository analysis queue is full")
            analysis_id = uuid.uuid4().hex
            now = time.time()
            cursor = conn.execute(
                """INSERT INTO tasks(title,status,created,updated,priority,idempotency_key,
                   max_retries,timeout_seconds,progress)
                   VALUES(?,?,?,?,?,?,?,?,?)""",
                (f"Analyze repository {repo['owner']}/{repo['name']}", "queued", now, now,
                 50, f"repository-analysis:{analysis_id}", 1, 3600, 0),
            )
            task_id = cursor.lastrowid
            conn.execute(
                "INSERT INTO task_events(task_id,ts,from_status,to_status,detail) VALUES(?,?,?,?,?)",
                (task_id, now, None, "queued", "Repository analysis queued"),
            )
            conn.execute(
                """INSERT INTO repository_analyses(
                id,repository_id,"commit",status,task_id,created,updated,error)
                VALUES(?,?,?,?,?,?,?,?)""",
                (analysis_id, repo_id, repo["commit"], "queued", task_id, now, now, None),
            )
            conn.execute(
                """UPDATE repository_analyses SET request_key=?,max_attempts=? WHERE id=?""",
                (idempotency_key, 3, analysis_id),
            )
            conn.execute("UPDATE repositories SET analysis_status='queued' WHERE id=?", (repo_id,))
        return {
            "id": analysis_id,
            "repository_id": repo_id,
            "task_id": task_id,
            "status": "queued",
            "progress": 0,
        }

    @app.get("/api/repository-analyses/{analysis_id}", dependencies=[Depends(authorize)])
    def get_analysis(analysis_id: str):
        validate_analysis_id(analysis_id)
        with db(app) as conn:
            row = conn.execute("SELECT * FROM repository_analyses WHERE id=?", (analysis_id,)).fetchone()
            if row:
                require_capability(analysis_repository(conn, row["repository_id"]), "inspect")
        if not row:
            raise HTTPException(404, "Unknown analysis")
        return dict(row)

    @app.get("/api/repositories/{repo_id}/analyses", dependencies=[Depends(authorize)])
    def list_analyses(repo_id: str, limit: int = 100, offset: int = 0):
        validate_repository_id(repo_id)
        limit = min(max(limit, 1), 100)
        offset = max(offset, 0)
        with db(app) as conn:
            repository = conn.execute(
                "SELECT capabilities FROM repositories WHERE id=?", (repo_id,)
            ).fetchone()
            if not repository:
                raise HTTPException(404, "Unknown repository")
            require_capability(repository, "inspect")
            rows = conn.execute(
                """SELECT * FROM repository_analyses WHERE repository_id=?
                ORDER BY created DESC LIMIT ? OFFSET ?""",
                (repo_id, limit, offset),
            ).fetchall()
        return [dict(row) for row in rows]

    @app.get("/api/repositories/{repo_id}/findings", dependencies=[Depends(authorize)])
    def get_findings(repo_id: str, limit: int = 100, offset: int = 0):
        validate_repository_id(repo_id)
        limit = min(max(limit, 1), 100)
        offset = max(offset, 0)
        with db(app) as conn:
            repository = conn.execute(
                "SELECT capabilities FROM repositories WHERE id=?", (repo_id,)
            ).fetchone()
            if not repository:
                raise HTTPException(404, "Unknown repository")
            require_capability(repository, "report")
            rows = conn.execute(
                "SELECT * FROM repository_findings WHERE repository_id=? "
                "ORDER BY CASE severity WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END,"
                "created DESC LIMIT ? OFFSET ?", (repo_id, limit, offset),
            ).fetchall()
        return [dict(row) for row in rows]

    @app.get("/api/repositories/{repo_id}/report", dependencies=[Depends(authorize)])
    def get_report(repo_id: str):
        validate_repository_id(repo_id)
        with db(app) as conn:
            repository = conn.execute(
                "SELECT capabilities FROM repositories WHERE id=?", (repo_id,)
            ).fetchone()
            if not repository:
                raise HTTPException(404, "Unknown repository")
            require_capability(repository, "report")
            row = conn.execute("SELECT * FROM repository_reports WHERE repository_id=?", (repo_id,)).fetchone()
        if not row:
            raise HTTPException(404, "Repository report not found")
        return json.loads(row["report_json"])

    @app.get("/api/repository-analyses/{analysis_id}/report", dependencies=[Depends(authorize)])
    def get_analysis_report(analysis_id: str):
        validate_analysis_id(analysis_id)
        with db(app) as conn:
            row = conn.execute(
                "SELECT repository_id,report_json FROM repository_report_history WHERE analysis_id=?",
                (analysis_id,),
            ).fetchone()
            if row:
                require_capability(analysis_repository(conn, row["repository_id"]), "report")
        if not row:
            raise HTTPException(404, "Analysis report not found")
        return json.loads(row["report_json"])

    @app.get("/api/repositories/{repo_id}/compare", dependencies=[Depends(authorize)])
    def compare_analyses(repo_id: str, before: str, after: str):
        validate_repository_id(repo_id)
        validate_analysis_id(before)
        validate_analysis_id(after)
        with db(app) as conn:
            repository = conn.execute(
                "SELECT capabilities FROM repositories WHERE id=?", (repo_id,)
            ).fetchone()
            if not repository:
                raise HTTPException(404, "Unknown repository")
            require_capability(repository, "report")
            reports = conn.execute(
                """SELECT analysis_id,report_json,config_version FROM repository_report_history
                WHERE repository_id=? AND analysis_id IN (?,?)""",
                (repo_id, before, after),
            ).fetchall()
        by_id = {row["analysis_id"]: row for row in reports}
        if before not in by_id or after not in by_id:
            raise HTTPException(404, "Analysis report not found")
        if by_id[before]["config_version"] != by_id[after]["config_version"]:
            return {"comparable": False, "reason": "Analyzer configuration changed"}
        old_report = json.loads(by_id[before]["report_json"])
        new_report = json.loads(by_id[after]["report_json"])
        old_items = {item["fingerprint"]: item for item in old_report.get("findings", [])}
        new_items = {item["fingerprint"]: item for item in new_report.get("findings", [])}
        # The stored lifecycle only describes the change from the immediately preceding
        # analysis, so derive resolution from the two requested reports instead.
        resolved, not_detected = classify_missing_findings(old_items, new_items, new_report)
        return {
            "comparable": True,
            "before": before,
            "after": after,
            "new_findings": [item for key, item in new_items.items() if key not in old_items],
            "persistent_findings": [
                {
                    "finding": item,
                    "severity_changed": old_items[key]["severity"] != item["severity"],
                    "previous_severity": old_items[key]["severity"],
                }
                for key, item in new_items.items() if key in old_items
            ],
            "resolved_findings": resolved,
            "not_detected_findings": not_detected,
        }

    @app.post("/api/repository-analyses/{analysis_id}/cancel", dependencies=[Depends(authorize)])
    def cancel_analysis(analysis_id: str):
        validate_analysis_id(analysis_id)
        now = time.time()
        with db(app) as conn:
            conn.execute("BEGIN IMMEDIATE")
            row = conn.execute("SELECT * FROM repository_analyses WHERE id=?", (analysis_id,)).fetchone()
            if not row:
                raise HTTPException(404, "Unknown analysis")
            if row["status"] not in ("queued", "running"):
                raise HTTPException(409, "Analysis is no longer pending")
            if row["status"] == "queued":
                conn.execute(
                    """UPDATE repository_analyses SET status='cancelled',updated=?,
                    cancel_requested=1,finished=? WHERE id=? AND status='queued'""",
                    (now, now, analysis_id),
                )
                if row["task_id"]:
                    changed = conn.execute(
                        """UPDATE tasks SET status='cancelled',updated=?
                        WHERE id=? AND status IN ('queued','retry_scheduled')""",
                        (now, row["task_id"]),
                    )
                    if changed.rowcount:
                        conn.execute(
                            """INSERT INTO task_events(task_id,ts,from_status,to_status,detail)
                            VALUES(?,?,?,?,?)""",
                            (row["task_id"], now, row["status"], "cancelled",
                             "Repository analysis cancellation requested"),
                        )
                status = "cancelled"
            else:
                conn.execute(
                    """UPDATE repository_analyses SET cancel_requested=1,updated=?
                    WHERE id=? AND status='running'""",
                    (now, analysis_id),
                )
                if row["task_id"]:
                    conn.execute(
                        """INSERT INTO task_events(task_id,ts,from_status,to_status,detail)
                        VALUES(?,?,?,?,?)""",
                        (row["task_id"], now, "running", "running",
                         "Repository analysis cancellation requested"),
                    )
                status = "cancelling"
            conn.execute(
                "UPDATE repositories SET analysis_status=? WHERE id=?",
                (status, row["repository_id"]),
            )
        return {"id": analysis_id, "status": status}


def analysis_response(row) -> dict:
    return {
        "id": row["id"],
        "repository_id": row["repository_id"],
        "task_id": row["task_id"],
        "status": row["status"],
        "progress": row["progress"],
    }


def claim_next_analysis(app, db, worker_id: str, lease_seconds: int) -> dict | None:
    now = time.time()
    with db(app) as conn:
        conn.execute("BEGIN IMMEDIATE")
        row = conn.execute(
            """SELECT a.*,r.owner,r.name,r.provider,r.branch,r.local_path,
            r.capabilities,r."commit" AS repository_commit,t.priority
            FROM repository_analyses a
            JOIN repositories r ON r.id=a.repository_id
            JOIN tasks t ON t.id=a.task_id
            WHERE a.status='queued' AND a.next_attempt<=? AND a.cancel_requested=0
            ORDER BY t.priority DESC,a.created ASC LIMIT 1""",
            (now,),
        ).fetchone()
        if not row:
            return None
        claimed = conn.execute(
            """UPDATE repository_analyses SET status='running',worker_id=?,
            lease_expires=?,heartbeat=?,started=COALESCE(started,?),updated=?,
            attempt=attempt+1,progress=1
            WHERE id=? AND status='queued' AND next_attempt<=? AND cancel_requested=0""",
            (worker_id, now + lease_seconds, now, now, now, row["id"], now),
        )
        if claimed.rowcount != 1:
            return None
        task = conn.execute(
            """UPDATE tasks SET status='running',updated=?,progress=1,failure_reason=NULL
            WHERE id=? AND status IN ('queued','retry_scheduled')""",
            (now, row["task_id"]),
        )
        if task.rowcount != 1:
            raise RuntimeError("Analysis task was not in a claimable state")
        conn.execute(
            "INSERT INTO task_events(task_id,ts,from_status,to_status,detail) VALUES(?,?,?,?,?)",
            (row["task_id"], now, row["status"], "running", "Repository analysis claimed"),
        )
        conn.execute(
            "UPDATE repositories SET analysis_status='running' WHERE id=?",
            (row["repository_id"],),
        )
        result = dict(row)
        result["attempt"] += 1
        return result


def refresh_analysis_lease(app, db, analysis_id: str, worker_id: str, lease_seconds: int) -> bool:
    now = time.time()
    with db(app) as conn:
        cursor = conn.execute(
            """UPDATE repository_analyses SET heartbeat=?,lease_expires=?,updated=?
            WHERE id=? AND status='running' AND worker_id=?""",
            (now, now + lease_seconds, now, analysis_id, worker_id),
        )
        return cursor.rowcount == 1


def set_analysis_progress(app, db, analysis_id: str, worker_id: str, progress: int) -> None:
    now = time.time()
    with db(app) as conn:
        conn.execute(
            """UPDATE repository_analyses SET progress=?,updated=?
            WHERE id=? AND status='running' AND worker_id=?""",
            (progress, now, analysis_id, worker_id),
        )
        conn.execute(
            "UPDATE tasks SET progress=?,updated=? WHERE id=? AND status='running'",
            (progress, now, app.state.analysis_task_ids.get(analysis_id)),
        )


def finding_fingerprint(item: dict) -> str:
    material = "\0".join((
        item["repository_id"],
        item["category"],
        item.get("file") or "",
        item["description"],
    ))
    return hashlib.sha256(material.encode("utf-8")).hexdigest()


def prune_analysis_history(conn, repository_id: str) -> None:
    stale = conn.execute(
        """SELECT id FROM repository_analyses WHERE repository_id=?
        AND status IN ('completed','failed','cancelled')
        ORDER BY created DESC LIMIT -1 OFFSET ?""",
        (repository_id, ANALYSIS_HISTORY_LIMIT),
    ).fetchall()
    ids = [row["id"] for row in stale]
    if ids:
        placeholders = ",".join("?" for _ in ids)
        conn.execute(
            f"DELETE FROM repository_findings WHERE analysis_id IN ({placeholders})",
            ids,
        )
        conn.execute(
            f"DELETE FROM repository_report_history WHERE analysis_id IN ({placeholders})",
            ids,
        )
        conn.execute(
            f"DELETE FROM repository_analyses WHERE id IN ({placeholders})",
            ids,
        )
    stale_cache = conn.execute(
        """SELECT cache_key FROM repository_analysis_cache ORDER BY created DESC
        LIMIT -1 OFFSET ?""",
        (CACHE_ENTRY_LIMIT,),
    ).fetchall()
    if stale_cache:
        conn.executemany(
            "DELETE FROM repository_analysis_cache WHERE cache_key=?",
            [(row["cache_key"],) for row in stale_cache],
        )


def classify_missing_findings(old: dict, current: dict, report: dict) -> tuple[list, list]:
    """Split findings present in `old` but absent from `current` into verified-resolved
    and not-detected, judged by the scope of the newer `report`."""
    analyzed_paths = set(report["analysis"].get("analyzed_paths", []))
    complete_scope = not report["analysis"].get("limits_hit")
    resolved = []
    not_detected = []
    for fingerprint, prior in old.items():
        if fingerprint in current:
            continue
        item = {
            "fingerprint": fingerprint,
            "file": prior.get("file"),
            "category": prior["category"],
            "description": prior["description"],
            "previous_severity": prior["severity"],
        }
        if complete_scope and prior.get("file") and prior["file"] in analyzed_paths:
            item["status"] = "resolved"
            item["evidence"] = (
                "The same file was read in full under the same analyzer version, "
                "and the prior deterministic rule did not match."
            )
            resolved.append(item)
        else:
            item["status"] = "not_detected"
            item["evidence"] = "The current scan did not confirm this finding; resolution is unverified."
            not_detected.append(item)
    return resolved, not_detected


def apply_revision_comparison(app, db, analysis_id: str, report: dict) -> None:
    repo_id = report["repository_overview"]["id"]
    with db(app) as conn:
        previous = conn.execute(
            """SELECT id,config_version FROM repository_analyses
            WHERE repository_id=? AND status='completed' AND id<>?
            ORDER BY finished DESC,created DESC LIMIT 1""",
            (repo_id, analysis_id),
        ).fetchone()
        prior_findings = []
        if previous and previous["config_version"] == ANALYZER_VERSION:
            prior_findings = conn.execute(
                """SELECT fingerprint,severity,file,category,description,confidence,
                remediation,verification,status FROM repository_findings
                WHERE analysis_id=?""",
                (previous["id"],),
            ).fetchall()
    old = {row["fingerprint"]: dict(row) for row in prior_findings if row["fingerprint"]}
    current = {}
    new_findings = []
    persistent = []
    for item in report["findings"]:
        item["fingerprint"] = finding_fingerprint(item)
        item["id"] = uuid.uuid4().hex
        prior = old.get(item["fingerprint"])
        if prior is None:
            item["change_status"] = "new"
            new_findings.append(item)
        else:
            item["change_status"] = "persistent"
            current[item["fingerprint"]] = item
            persistent.append({
                "finding": item,
                "severity_changed": prior["severity"] != item["severity"],
                "previous_severity": prior["severity"],
            })
    resolved, not_detected = classify_missing_findings(old, current, report)
    report["analysis"]["previous_analysis_id"] = previous["id"] if previous else None
    report["lifecycle"] = {
        "new": new_findings,
        "persistent": persistent,
        "resolved": resolved,
        "not_detected": not_detected,
    }


def _failure_transition(app, db, claimed: dict, worker_id: str, code: str, message: str,
                        retryable: bool, retry_after: int | None = None) -> None:
    now = time.time()
    retry = retryable and claimed["attempt"] < claimed["max_attempts"]
    status = "queued" if retry else "failed"
    task_status = "retry_scheduled" if retry else "failed"
    delay = retry_after or min(300, 2 ** max(0, claimed["attempt"] - 1))
    due = now + min(300, max(1, delay)) if retry else now
    safe_message = message[:300]
    with db(app) as conn:
        conn.execute("BEGIN IMMEDIATE")
        row = conn.execute(
            "SELECT cancel_requested FROM repository_analyses WHERE id=? AND worker_id=? AND status='running'",
            (claimed["id"], worker_id),
        ).fetchone()
        if not row:
            return
        if row["cancel_requested"]:
            status = "cancelled"
            task_status = "cancelled"
            due = now
        conn.execute(
            """UPDATE repository_analyses SET status=?,updated=?,error=?,failure_code=?,
            next_attempt=?,worker_id=NULL,lease_expires=NULL,heartbeat=NULL,finished=?
            WHERE id=? AND status='running' AND worker_id=?""",
            (status, now, safe_message, code, due, now if status != "queued" else None,
             claimed["id"], worker_id),
        )
        conn.execute(
            """UPDATE repositories SET analysis_status=? WHERE id=?""",
            (status, claimed["repository_id"]),
        )
        conn.execute(
            """UPDATE tasks SET status=?,updated=?,failure_reason=?,
            retry_count=retry_count+? WHERE id=? AND status='running'""",
            (task_status, now, safe_message, int(retry and status != "cancelled"), claimed["task_id"]),
        )
        conn.execute(
            "INSERT INTO task_events(task_id,ts,from_status,to_status,detail) VALUES(?,?,?,?,?)",
            (claimed["task_id"], now, "running", task_status, safe_message),
        )


def execute_claimed_analysis(app, db, claimed: dict, worker_id: str, stop_event) -> None:
    started = time.monotonic()
    timeout = int(os.getenv("TERRA_ANALYSIS_TIMEOUT_SECONDS", "3600"))
    last_check = [0.0]

    def should_cancel() -> bool:
        if stop_event.is_set():
            raise AnalysisInterrupted()
        if time.monotonic() - started > timeout:
            raise AnalysisDeadlineExceeded()
        now = time.monotonic()
        if now - last_check[0] >= 0.25:
            last_check[0] = now
            with db(app) as conn:
                row = conn.execute(
                    "SELECT cancel_requested,worker_id,status FROM repository_analyses WHERE id=?",
                    (claimed["id"],),
                ).fetchone()
            if not row or row["worker_id"] != worker_id or row["status"] != "running":
                raise AnalysisInterrupted()
            if row["cancel_requested"]:
                raise AnalysisCancelled()
        return False

    last_progress = [0]

    def progress(value: int) -> None:
        value = min(max(value, 1), 95)
        if value - last_progress[0] >= 5:
            set_analysis_progress(app, db, claimed["id"], worker_id, value)
            last_progress[0] = value

    try:
        should_cancel()
        repository = {
            "id": claimed["repository_id"],
            "owner": claimed["owner"],
            "name": claimed["name"],
            "provider": claimed["provider"],
            "branch": claimed["branch"],
            "local_path": claimed["local_path"],
            "capabilities": claimed["capabilities"],
        }
        report = analyze_repository(app, db, repository, should_cancel, progress)
        should_cancel()
        apply_revision_comparison(app, db, claimed["id"], report)
        now = time.time()
        commit = report["repository_overview"].get("commit")
        content_digest = report["analysis"].get("content_digest")
        report["analysis"].update({
            "id": claimed["id"],
            "created_at": claimed["created"],
            "finished_at": now,
            "worker_id": worker_id,
            "attempt": claimed["attempt"],
        })
        report_json = json.dumps(report, separators=(",", ":"), ensure_ascii=True)
        if len(report_json.encode("utf-8")) > 2 * 1024 * 1024:
            raise AnalysisProviderError(
                "report_too_large", "Repository analysis report exceeded 2 MiB"
            )
        with db(app) as conn:
            conn.execute("BEGIN IMMEDIATE")
            state = conn.execute(
                """SELECT cancel_requested,worker_id,status FROM repository_analyses
                WHERE id=?""",
                (claimed["id"],),
            ).fetchone()
            if not state or state["worker_id"] != worker_id or state["status"] != "running":
                return
            if state["cancel_requested"]:
                finish_cancelled(app, conn, claimed, worker_id, now)
                return
            for item in report["findings"]:
                conn.execute(
                    """INSERT OR REPLACE INTO repository_findings(
                    id,repository_id,"commit",file,start_line,end_line,category,severity,
                    description,evidence,confidence,remediation,verification,status,created,
                    analysis_id,fingerprint,lifecycle_status)
                    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                    (
                        item["id"], item["repository_id"], item["commit"], item["file"],
                        item["start_line"], item["end_line"], item["category"], item["severity"],
                        item["description"], item["evidence"], item["confidence"],
                        item["remediation"], item["verification"], item["status"], item["created"],
                        claimed["id"], item["fingerprint"], item["change_status"],
                    ),
                )
            for item in report["lifecycle"]["resolved"]:
                conn.execute(
                    """UPDATE repository_findings SET lifecycle_status='resolved'
                    WHERE repository_id=? AND fingerprint=?""",
                    (claimed["repository_id"], item["fingerprint"]),
                )
            conn.execute(
                """INSERT INTO repository_report_history(
                analysis_id,repository_id,"commit",created,content_digest,config_version,report_json)
                VALUES(?,?,?,?,?,?,?)""",
                (claimed["id"], claimed["repository_id"], commit, now, content_digest,
                 ANALYZER_VERSION, report_json),
            )
            conn.execute(
                """INSERT OR REPLACE INTO repository_reports(
                repository_id,"commit",created,report_json) VALUES(?,?,?,?)""",
                (claimed["repository_id"], commit, now, report_json),
            )
            if report["analysis"].get("cache_eligible") and report["analysis"].get("cache_key"):
                cache_report = json.loads(report_json)
                cache_report["analysis"].pop("id", None)
                cache_report["analysis"].pop("created_at", None)
                cache_report["analysis"].pop("finished_at", None)
                cache_report["analysis"].pop("worker_id", None)
                cache_report["analysis"].pop("attempt", None)
                conn.execute(
                    """INSERT OR REPLACE INTO repository_analysis_cache(
                    cache_key,repository_id,"commit",content_digest,config_version,created,report_json)
                    VALUES(?,?,?,?,?,?,?)""",
                    (report["analysis"]["cache_key"], claimed["repository_id"], commit,
                     content_digest, ANALYZER_VERSION, now,
                     json.dumps(cache_report, separators=(",", ":"), ensure_ascii=True)),
                )
            conn.execute(
                """UPDATE repository_analyses SET status='completed',"commit"=?,updated=?,
                finished=?,progress=100,content_digest=?,config_version=?,worker_id=NULL,
                lease_expires=NULL,heartbeat=NULL,error=NULL,failure_code=NULL
                WHERE id=? AND status='running' AND worker_id=?""",
                (commit, now, now, content_digest, ANALYZER_VERSION, claimed["id"], worker_id),
            )
            conn.execute(
                """UPDATE repositories SET analysis_status='completed',last_inspected=?,
                "commit"=? WHERE id=?""",
                (now, commit, claimed["repository_id"]),
            )
            conn.execute(
                """UPDATE tasks SET status='completed',updated=?,progress=100,
                failure_reason=NULL WHERE id=? AND status='running'""",
                (now, claimed["task_id"]),
            )
            conn.execute(
                "INSERT INTO task_events(task_id,ts,from_status,to_status,detail) VALUES(?,?,?,?,?)",
                (claimed["task_id"], now, "running", "completed", "Repository analysis completed"),
            )
            prune_analysis_history(conn, claimed["repository_id"])
    except AnalysisCancelled:
        now = time.time()
        with db(app) as conn:
            conn.execute("BEGIN IMMEDIATE")
            finish_cancelled(app, conn, claimed, worker_id, now)
    except AnalysisInterrupted:
        now = time.time()
        with db(app) as conn:
            conn.execute("BEGIN IMMEDIATE")
            state = conn.execute(
                "SELECT cancel_requested FROM repository_analyses WHERE id=? AND worker_id=? AND status='running'",
                (claimed["id"], worker_id),
            ).fetchone()
            if state and state["cancel_requested"]:
                finish_cancelled(app, conn, claimed, worker_id, now)
            elif state:
                conn.execute(
                    """UPDATE repository_analyses SET status='queued',updated=?,next_attempt=?,
                    worker_id=NULL,lease_expires=NULL,heartbeat=NULL
                    WHERE id=? AND status='running' AND worker_id=?""",
                    (now, now, claimed["id"], worker_id),
                )
                conn.execute(
                    """UPDATE repositories SET analysis_status='queued' WHERE id=?""",
                    (claimed["repository_id"],),
                )
                conn.execute(
                    """UPDATE tasks SET status='retry_scheduled',updated=?,failure_reason=?
                    WHERE id=? AND status='running'""",
                    (now, "Worker stopped during analysis", claimed["task_id"]),
                )
                conn.execute(
                    "INSERT INTO task_events(task_id,ts,from_status,to_status,detail) VALUES(?,?,?,?,?)",
                    (claimed["task_id"], now, "running", "retry_scheduled", "Worker interrupted"),
                )
    except AnalysisDeadlineExceeded:
        LOG.warning("Repository analysis deadline exceeded (analysis_id=%s)", claimed["id"])
        _failure_transition(
            app, db, claimed, worker_id, "analysis_deadline",
            "Repository analysis exceeded its execution deadline", True,
        )
    except AnalysisProviderError as exc:
        LOG.warning(
            "Repository analysis provider failure (analysis_id=%s, code=%s)",
            claimed["id"], exc.code,
        )
        _failure_transition(
            app, db, claimed, worker_id, exc.code, str(exc), exc.retryable, exc.retry_after,
        )
    except Exception:
        LOG.exception("Repository analysis failed (analysis_id=%s)", claimed["id"])
        _failure_transition(
            app, db, claimed, worker_id, "analysis_error",
            "Repository analysis failed; inspect service logs", False,
        )


def finish_cancelled(app, conn, claimed: dict, worker_id: str, now: float) -> None:
    analysis = conn.execute(
        "SELECT status,worker_id FROM repository_analyses WHERE id=?",
        (claimed["id"],),
    ).fetchone()
    if not analysis or analysis["status"] != "running" or analysis["worker_id"] != worker_id:
        return
    conn.execute(
        """UPDATE repository_analyses SET status='cancelled',updated=?,finished=?,
        progress=0,worker_id=NULL,lease_expires=NULL,heartbeat=NULL
        WHERE id=? AND status='running' AND worker_id=?""",
        (now, now, claimed["id"], worker_id),
    )
    conn.execute(
        "UPDATE repositories SET analysis_status='cancelled' WHERE id=?",
        (claimed["repository_id"],),
    )
    conn.execute(
        "UPDATE tasks SET status='cancelled',updated=? WHERE id=? AND status='running'",
        (now, claimed["task_id"]),
    )
    conn.execute(
        "INSERT INTO task_events(task_id,ts,from_status,to_status,detail) VALUES(?,?,?,?,?)",
        (claimed["task_id"], now, "running", "cancelled", "Repository analysis cancelled"),
    )


async def _lease_heartbeat(app, db, claimed: dict, worker_id: str, lease_seconds: int, stop):
    interval = max(1, lease_seconds // 3)
    while not stop.is_set():
        await asyncio.sleep(interval)
        alive = await asyncio.to_thread(
            refresh_analysis_lease, app, db, claimed["id"], worker_id, lease_seconds
        )
        if not alive:
            return


async def repository_worker(app, db, stop_event: threading.Event, worker_id: str) -> None:
    lease_seconds = int(os.getenv("TERRA_ANALYSIS_LEASE_SECONDS", "60"))
    if not 15 <= lease_seconds <= 300:
        raise RuntimeError("TERRA_ANALYSIS_LEASE_SECONDS must be between 15 and 300 seconds")
    recovery_at = 0.0
    while not stop_event.is_set():
        try:
            now = time.monotonic()
            if now >= recovery_at:
                await asyncio.to_thread(recover_repository_analyses, app, db)
                recovery_at = now + max(2, lease_seconds // 3)
            claimed = await asyncio.to_thread(
                claim_next_analysis, app, db, worker_id, lease_seconds
            )
            if not claimed:
                await asyncio.sleep(0.25)
                continue
            app.state.analysis_task_ids[claimed["id"]] = claimed["task_id"]
            heartbeat_stop = asyncio.Event()
            heartbeat = asyncio.create_task(
                _lease_heartbeat(
                    app, db, claimed, worker_id, lease_seconds, heartbeat_stop
                )
            )
            try:
                await asyncio.to_thread(
                    execute_claimed_analysis, app, db, claimed, worker_id, stop_event
                )
            finally:
                heartbeat_stop.set()
                heartbeat.cancel()
                with contextlib.suppress(asyncio.CancelledError):
                    await heartbeat
                app.state.analysis_task_ids.pop(claimed["id"], None)
        except asyncio.CancelledError:
            raise
        except Exception:
            LOG.exception("Repository worker loop failed (worker_id=%s)", worker_id)
            await asyncio.sleep(1)
