# Terra Architecture

Terra v0.3.1 is a single-operator FastAPI service with SQLite persistence. The NAS-friendly default is one analysis worker; `TERRA_REPOSITORY_WORKERS` permits 1–4 workers. SQLite serializes claims across workers and processes.

## Components and request lifecycle

- **API/core:** `app.py` owns configuration, lifecycle, owner authentication, tasks, monitoring and API routing.
- **Devices:** `devices.py` authenticates telemetry; `agent.py` is a read-only outbound telemetry client.
- **Repository intelligence:** `repositories.py` owns allowlists, filesystem inspection, deterministic analysis, GitHub read-only access and job workers.
- **Notifications:** optional Discord DM bot in `bot.py`.
- **Persistence:** SQLite in the configured data directory; no Redis or production deployment dependency.

Repository request path:

```text
Owner bearer auth -> typed request -> approved repository/capability check
 -> atomic SQLite task + analysis enqueue -> worker claim + lease
 -> bounded read-only inspection -> revision comparison -> transactional report/findings
 -> task/analysis completion and task event
```

## Durable analysis job lifecycle

Jobs are `queued`, `running`, `retry_scheduled`, `completed`, `failed`, or `cancelled`. Workers atomically claim the highest-priority due job inside `BEGIN IMMEDIATE`; a unique process/worker ID owns its lease. The worker refreshes lease heartbeats, checks cancellation and a bounded deadline during traversal, reports progress, and commits findings/reports only if it still owns the job. Lease expiry triggers bounded retry with exponential delay; restart does not fail another process's unexpired job. Shutdown requests cooperative interruption so the job can be reclaimed.

Jobs are read-only and idempotent. They do not launch Git subprocesses or execute repository content; local revision identity is the digest of the inspected content. A cache entry is eligible only when revision, branch, scanned-content digest, analyzer version and directory snapshot match and the filesystem remained stable during analysis.

## GitHub provider

The provider is read-only and restricted to configured `owner/name` allowlist entries. It retrieves repository metadata, branches, bounded commit history/comparison, recent pull requests and changed-file metadata, status/check runs, and bounded Actions job/failed-step summaries. Redirects and external proxy configuration are not followed. Each response, page count, request timeout, retry count, and item count is bounded.

## Persistent repository knowledge

Analysis reports are append-only by analysis ID, with a pointer to the latest report. Findings have stable fingerprints based on repository, category, path and deterministic finding identity. Comparisons expose new/persistent/resolved/not-detected groups and severity changes. A finding is resolved only when its source file was re-read in full under the same analyzer version and its deterministic rule no longer matches; otherwise resolution stays unverified.

## v0.4 Cognitive Intelligence proposal

Add a `ModelProvider` interface with health, bounded structured request, cancellation and normalized error methods. A context assembler should select provenance-bearing repository findings and explicitly mark repository text, logs, commit messages and model replies as untrusted evidence. Validate model output against a strict response schema; attach evidence references, uncertainty and confidence. The model may explain deterministic findings but cannot alter authorization, write task outcomes, or execute actions. Deterministic analysis must remain available when inference is offline.

For a desktop-hosted Ollama provider, use an outbound-only authenticated TLS connection from the desktop to the NAS or a mutually authenticated private VPN. Keep Ollama private to the desktop, restrict the NAS provider URL by operator configuration, use short-lived scoped credentials if available, enforce request/response/context timeouts, and do not send private source content without explicit owner consent. No remote command or model-controlled scheduling is proposed.

## Dashboard and API contract (v0.3.3-rc.1)

`dashboard.html` is a single static page served at `/`. It consumes only existing owner-authenticated routes (a test checks every literal API path against the FastAPI route table): `/api/status`, `/api/info`, `/api/tasks`, `/api/devices`, `/api/events[/latest]`, `/api/chat` and the repository routes listed in the README. `APP_VERSION` in `app.py` is the only version source; `/api/info` also publishes task states and allowed transitions so the UI never hard-codes them, and repository-analysis tasks (idempotency key prefix `repository-analysis:`) are shown read-only because the backend rejects direct changes. The Repository Intelligence workspace renders what the API stores: analysis jobs with progress and cancellation, per-analysis reports, findings with severity/confidence/lifecycle, limits hit, cache state, unknowns and limitations, and comparison of any two completed analyses. `compare` derives resolved and not-detected findings from the two requested reports, not from the newer report's adjacent-analysis lifecycle.
