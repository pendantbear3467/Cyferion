# Terra Known Issues

- Local analysis reads the current working tree, not a detached checkout of the configured branch. It intentionally does not read local Git metadata or launch Git commands; reports identify inspected content by digest, so local commit history is unavailable. Uncommitted changes are included.
- GitHub CI/PR data is read-only metadata and summaries. Workflow logs, complete PR patch bodies, build execution and failure reproduction are intentionally excluded.
- The GitHub API integration is bounded and may return rate-limit/provider errors. It requires the repository allowlist; private repository metadata additionally requires an operator-provided read-only token.
- Deterministic rules are heuristics. “Resolved” means a prior deterministic rule did not match when the same file was fully re-read; it is not a human code-review verdict.
- Filesystem traversal is race-resistant on POSIX through descriptor-relative opens. On Windows, reparse-point checks are best effort; do not use an approved root writable by untrusted local users.
- Analysis cancellation is cooperative and checked during directory/file processing; a single in-flight GitHub HTTP call can take up to 10 seconds.
- SQLite is suitable for the current single NAS service; multi-host distributed scheduling is deferred.
- Existing task migration preserves legacy `pending`, `in_progress`, and `done` states for compatibility.
- **Missing v0.3.2 hardening (integration blocker):** the backend-hardening agent's uncommitted workspace was not recoverable, so SQLite backup/restore utilities, sensitive-file exclusions (the analyzer currently skips only ignored directory names and reads `.env`-style text files, redacting evidence), GitHub branch/workflow correlation and any further task-state protections from that work are absent. See [INTEGRATION_REPORT.md](INTEGRATION_REPORT.md).
- Windows file symlinks cannot be created without the symlink privilege, so `test_symlink_source_is_not_read` is skipped there (it runs on Linux); Windows directory escapes are covered with a junction. Windows reparse-point handling remains best effort against an untrusted writer.
- The dashboard inline script requires CSP `script-src 'unsafe-inline'`; moving it to a same-origin file would permit a strict CSP. `GET /api/repositories` returns the stored `local_path` to the authenticated owner (the dashboard does not display it).
- `/api/events` returns at most 100 events per request; the dashboard requests the most recent window, and older events are not paged in the UI.
- The Notifications workspace lists recorded service/device status transitions only; analysis completion/failure notifications, persistence and cooldowns are not implemented.
- `docker compose` was unavailable on the validation host; the Terra image builds and imports, but the compose file was not re-validated.
