import hashlib
import json
import os
import re
import subprocess
import time
from pathlib import Path

from fastapi import Depends, HTTPException
from pydantic import BaseModel, Field


REPO_ID = re.compile(r"[a-zA-Z0-9_-]{1,64}")


class RepositoryInput(BaseModel):
    path: str = Field(min_length=1, max_length=4096)
    name: str | None = Field(default=None, max_length=100)


def configure_repositories(app):
    raw = os.getenv("TERRA_REPOSITORY_ROOTS") or "[]"
    values = json.loads(raw)
    if not isinstance(values, list) or len(values) > 20:
        raise ValueError("TERRA_REPOSITORY_ROOTS must be an array with at most 20 entries")
    roots = []
    for value in values:
        if not isinstance(value, str):
            raise ValueError("Invalid repository root")
        root = Path(value).expanduser().resolve()
        if root.exists() and root.is_dir():
            roots.append(root)
    app.state.repository_roots = roots


def init_repositories(app, db):
    with db(app) as conn:
        conn.executescript("""
        CREATE TABLE IF NOT EXISTS repositories(
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            path TEXT NOT NULL,
            revision TEXT,
            branches TEXT NOT NULL DEFAULT '[]',
            capabilities TEXT NOT NULL DEFAULT '["read-only"]',
            created REAL NOT NULL,
            updated REAL NOT NULL);
        CREATE TABLE IF NOT EXISTS repository_analyses(
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            repository_id TEXT NOT NULL,
            status TEXT NOT NULL,
            revision TEXT,
            progress INTEGER NOT NULL DEFAULT 0,
            report TEXT,
            failure_reason TEXT,
            created REAL NOT NULL,
            updated REAL NOT NULL);
        CREATE TABLE IF NOT EXISTS repository_findings(
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            analysis_id INTEGER NOT NULL,
            repository_id TEXT NOT NULL,
            severity TEXT NOT NULL,
            category TEXT NOT NULL,
            description TEXT NOT NULL,
            revision TEXT,
            file_path TEXT,
            line_start INTEGER,
            line_end INTEGER,
            confidence TEXT NOT NULL,
            status TEXT NOT NULL,
            evidence TEXT,
            remediation TEXT,
            created REAL NOT NULL);
        CREATE INDEX IF NOT EXISTS repository_analysis_lookup
            ON repository_analyses(repository_id,created);
        CREATE INDEX IF NOT EXISTS repository_finding_lookup
            ON repository_findings(repository_id,analysis_id);
        """)


def _inside_roots(path, roots):
    if not roots:
        return False
    try:
        resolved = path.resolve()
        return any(resolved == root or root in resolved.parents for root in roots)
    except OSError:
        return False


def _git(repo, *args):
    try:
        result = subprocess.run(
            ["git", "-C", str(repo), *args],
            capture_output=True,
            text=True,
            timeout=10,
            check=False,
        )
    except (OSError, subprocess.TimeoutExpired):
        raise HTTPException(502, "Git metadata could not be read")
    if result.returncode != 0:
        raise HTTPException(422, "The configured path is not a readable Git repository")
    return result.stdout.strip()


def install_repository_routes(app, db, authorize):
    @app.get("/api/repositories", dependencies=[Depends(authorize)])
    def repositories():
        with db(app) as conn:
            return [dict(row) for row in conn.execute(
                "SELECT * FROM repositories ORDER BY name COLLATE NOCASE"
            )]

    @app.post("/api/repositories", status_code=201, dependencies=[Depends(authorize)])
    def register_repository(payload: RepositoryInput):
        if not app.state.repository_roots:
            raise HTTPException(503, "No repository roots configured")
        path = Path(payload.path).expanduser()
        if not _inside_roots(path, app.state.repository_roots):
            raise HTTPException(403, "Repository is outside configured roots")
        if not (path / ".git").exists():
            raise HTTPException(422, "Repository is not a local Git checkout")
        revision = _git(path, "rev-parse", "HEAD")
        branches = _git(path, "for-each-ref", "--format=%(refname:short)", "refs/heads")
        name = (payload.name or path.name).strip()
        if not name:
            raise HTTPException(422, "Repository name cannot be empty")
        repo_id = hashlib.sha256(str(path.resolve()).encode("utf-8")).hexdigest()[:16]
        now = time.time()
        branch_json = json.dumps([item for item in branches.splitlines() if item][:100])
        with db(app) as conn:
            conn.execute(
                """INSERT INTO repositories(id,name,path,revision,branches,capabilities,created,updated)
                   VALUES(?,?,?,?,?,?,?,?)
                   ON CONFLICT(id) DO UPDATE SET name=excluded.name,revision=excluded.revision,
                   branches=excluded.branches,updated=excluded.updated""",
                (repo_id, name, str(path.resolve()), revision, branch_json,
                 json.dumps(["read-only"]), now, now),
            )
            return dict(conn.execute("SELECT * FROM repositories WHERE id=?", (repo_id,)).fetchone())

    @app.get("/api/repositories/{repository_id}", dependencies=[Depends(authorize)])
    def repository_detail(repository_id: str):
        with db(app) as conn:
            row = conn.execute("SELECT * FROM repositories WHERE id=?", (repository_id,)).fetchone()
            if not row:
                raise HTTPException(404, "Unknown repository")
            analyses = [dict(item) for item in conn.execute(
                "SELECT * FROM repository_analyses WHERE repository_id=? ORDER BY id DESC LIMIT 100",
                (repository_id,),
            )]
        return {**dict(row), "analyses": analyses}

    @app.post("/api/repositories/{repository_id}/analyses", status_code=201, dependencies=[Depends(authorize)])
    def start_analysis(repository_id: str):
        with db(app) as conn:
            row = conn.execute("SELECT * FROM repositories WHERE id=?", (repository_id,)).fetchone()
            if not row:
                raise HTTPException(404, "Unknown repository")
            now = time.time()
            cursor = conn.execute(
                """INSERT INTO repository_analyses
                   (repository_id,status,revision,progress,created,updated)
                   VALUES(?,'queued',?,0,?,?)""",
                (repository_id, row["revision"], now, now),
            )
            analysis_id = cursor.lastrowid
        path = Path(row["path"])
        if not _inside_roots(path, app.state.repository_roots):
            raise HTTPException(403, "Repository is outside configured roots")
        try:
            revision = _git(path, "rev-parse", "HEAD")
            subject = _git(path, "log", "-1", "--format=%H%n%s%n%an%n%aI")
            status_output = _git(path, "status", "--porcelain")
            report = {
                "repository": dict(row),
                "revision": revision,
                "commit": subject,
                "working_tree": "clean" if not status_output else "modified",
                "limitations": [
                    "No security, architecture or CI findings were inferred.",
                    "This milestone provides read-only Git metadata, not model-based analysis.",
                ],
            }
            with db(app) as conn:
                conn.execute(
                    """UPDATE repository_analyses SET status='completed',revision=?,progress=100,
                       report=?,updated=? WHERE id=?""",
                    (revision, json.dumps(report), time.time(), analysis_id),
                )
        except HTTPException as exc:
            with db(app) as conn:
                conn.execute(
                    "UPDATE repository_analyses SET status='failed',failure_reason=?,updated=? WHERE id=?",
                    (str(exc.detail), time.time(), analysis_id),
                )
        with db(app) as conn:
            return dict(conn.execute(
                "SELECT * FROM repository_analyses WHERE id=?", (analysis_id,)
            ).fetchone())

    @app.get("/api/analyses/{analysis_id}", dependencies=[Depends(authorize)])
    def analysis_detail(analysis_id: int):
        with db(app) as conn:
            row = conn.execute(
                "SELECT * FROM repository_analyses WHERE id=?", (analysis_id,)
            ).fetchone()
            if not row:
                raise HTTPException(404, "Unknown analysis")
            findings = [dict(item) for item in conn.execute(
                "SELECT * FROM repository_findings WHERE analysis_id=? ORDER BY id",
                (analysis_id,),
            )]
        result = dict(row)
        result["report"] = json.loads(row["report"]) if row["report"] else None
        result["findings"] = findings
        return result
