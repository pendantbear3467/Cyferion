# Terra v0.3.3-rc.1 — personal operations assistant

Independent, local-first service for monitoring assigned programs, tracking tasks, and communicating via a phone-friendly web app and optional Discord bot. This is new source, not a recovery of the old PyCharm project. Cyferion website integration remains disabled.

## Start on Windows, Linux or NAS

Requires Python 3.11+ (3.12 recommended). From this directory:
```sh
python -m venv .venv
# Linux/macOS: source .venv/bin/activate
# Windows PowerShell: .venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
```
Generate a random API token: `python -c "import secrets; print(secrets.token_urlsafe(32))"`
Set TERRA_TOKEN to that value in your environment. Linux: `export TERRA_TOKEN='your-generated-token'`; PowerShell: `$env:TERRA_TOKEN='your-generated-token'`.
```sh
python -m uvicorn app:app --host 127.0.0.1 --port 8765
```
Open http://127.0.0.1:8765 and paste the token. No default credential. The browser keeps the token only in memory. Do not publish this endpoint directly to the Internet. For a phone use an authenticated private VPN and HTTPS reverse proxy; configure those separately. The API supports one operator only.

## Monitoring and tasks

Set TERRA_SERVICES to a JSON object of operator-approved HTTP health endpoints, e.g. `{"cyferion":"http://192.168.1.10:8080/health"}` (replace example). No API allows adding URLs or running shell commands. Redirects are not followed. Checks treat 2xx as healthy; results and transitions are stored in SQLite. Sampling defaults to 60 seconds. Host CPU/RAM/disk are measured from the running environment; Docker metrics may not reflect the physical host. Tasks have explicit pending/in-progress/done states; they are tracked, not automatically executed.

Set TERRA_DB to change the database path (default data/terra.db). Back it up; it contains task text and monitoring history. Samples retain at most 7 days; tasks persist until the database is managed manually. Terra uses SQLite and supports one API process with 1–4 repository analysis workers (`TERRA_REPOSITORY_WORKERS`, default 1). The NAS-friendly default is one worker. Dashboard shows latest status, recent observations and tasks.

Tasks are durably queued in SQLite. Repository jobs use atomic claims, renewable leases, a 1-hour default deadline, bounded retry with backoff and cancellation checks. `POST /api/repositories/{id}/analyses` returns `202 Accepted`; poll `GET /api/repository-analyses/{analysis_id}` for status/progress. If Docker is used, mount only explicitly approved repository folders read-only and set `TERRA_REPOSITORY_ROOTS` to their in-container paths. The default Compose file intentionally does not mount host source directories.

## Optional AI chat

Set TERRA_OLLAMA_URL (e.g. http://127.0.0.1:11434) and TERRA_MODEL (an installed Ollama model). Chat calls the configured endpoint, has no tools, and cannot execute code, change tasks or grant itself permissions. Use a trusted local provider; prompts are sent to it but are not stored by Terra. Chat returns unavailable until configured. Install Ollama/model separately.

## Optional Discord bot

Install `python -m pip install -r requirements-bot.txt`. Create a Discord application/bot, enable Message Content intent, and invite it only to a private server. Set DISCORD_TOKEN, TERRA_DISCORD_USER_ID (your numeric Discord ID), TERRA_TOKEN, and optionally TERRA_API_URL (default loopback API). Run `python bot.py` in a separate process. Commands are accepted only in direct messages from the specified user: !help, !status, !devices, !tasks, !task description, !done id, !repos, !analyze repository-id (a full id or an unambiguous prefix of at least 8 hex characters; it queues an analysis through the normal API), !ask message. The bot sends service change notifications to that user while running; it does not replay old notifications after restart. Do not share credentials or grant administrator permissions.

## Docker / NAS

Create a local .env with TERRA_TOKEN and optional TERRA_SERVICES, TERRA_MODEL and TERRA_OLLAMA_URL. Run `docker compose up -d --build` from this directory. Only localhost port 8765 is published; use an authenticated HTTPS proxy/VPN for remote access. The compose file does not mount the host Docker socket or host filesystem. To analyze repositories in Docker, use an operator-maintained Compose override that bind-mounts only approved directories read-only; never mount broad host paths. Run the bot separately if desired. No deployment is performed by this branch.

## Verification

```sh
python -m pip install -r requirements-test.txt -r requirements-bot.txt
python -m unittest discover -s tests -v
```
The Discord bot tests are skipped when `discord.py` (requirements-bot.txt) is not installed. On Windows without the symbolic-link privilege, the file-symlink test is skipped (directory escapes are tested with a junction); it runs on Linux. The root suite (`npm test`) covers the secret-scanning hooks.
Dependency ranges are not a fully locked production build. Review and lock transitive dependencies before rollout.

## Remote devices (v0.2)

See [infrastructure setup](docs/infrastructure.md) for Windows/Linux agents, NAS, private HTTPS access, per-device key enrollment and revocation, and Discord online/offline notifications. Agent credentials cannot read tasks or invoke AI. Telemetry is read-only, not remote control.

## Next milestones

1. Validate the v0.2 deployment on real hardware; private VPN/TLS setup, native phone push and unattended agent startup are follow-up configuration.
2. GitHub metadata review uses explicitly allowlisted repositories and an optional read-only fine-grained credential. No credentials are accepted in browser requests or model prompts.
3. Approved task execution via explicit allowlisted actions with timeouts, logs, quotas and cancellation.
4. Self-improvement only through isolated branches, tests and draft PRs. Owner approval before merge/deployment; no autonomous permission escalation or deletion.
5. Native desktop/mobile UI, voice opt-in, browsing and knowledge retrieval with source and permission boundaries.
6. Separate Cyferion chatbot adapter using existing authentication and ownership checks, after security review.

## Repository intelligence (v0.3)

Set `TERRA_REPOSITORY_ROOTS` to a JSON list of absolute approved workspace roots and optionally set `TERRA_GITHUB_REPOSITORIES` to `["owner/name"]` for approved GitHub metadata. `TERRA_GITHUB_TOKEN` may contain a fine-grained read-only credential; it is never accepted by API payloads or returned in reports.

The owner-authenticated API supports:

- `GET /api/info` (version, task states/transitions, approved-root counts; the dashboard reads its version from here)
- `POST /api/repositories`
- `GET /api/repositories`
- `POST /api/repositories/{id}/analyses`
- `GET /api/repository-analyses/{id}`
- `GET /api/repository-analyses/{id}/report`
- `GET /api/repositories/{id}/analyses`
- `GET /api/repositories/{id}/compare?before={analysis_id}&after={analysis_id}`
- `GET /api/repositories/{id}/findings`
- `GET /api/repositories/{id}/report`
- `POST /api/repository-analyses/{id}/cancel`

Local analysis is bounded, read-only and deterministic: up to 5000 files, 1 MiB per text file, 100 MiB total, 20,000 directories, 25,000 directory entries and 1,024 characters per relative path. Symlinks/reparse points and ignored directories are not followed. On POSIX, source reads use directory file descriptors and no-follow opens to reduce path replacement races. Reports distinguish verified defects from suspected findings and redact matched secret material.

GitHub access is read-only and limited to explicitly allowlisted repositories. It retrieves repository/branch metadata, commit history and comparisons, recent pull requests and changed-file metadata, commit statuses/checks, workflow runs and bounded failed-job/step summaries. Responses are size-limited, paginated with caps, time-limited, and redirects are rejected. No source patches, workflow logs, or repository scripts are executed or transmitted to AI providers.

Completed analyses are retained by revision. Finding fingerprints are stable across runs; comparison reports identify new and persistent findings and severity changes. A previously observed finding is marked resolved only when its same source file was fully re-read under the same analyzer version and its deterministic rule no longer matches; otherwise it is explicitly “not detected” and remains unverified. Cache keys include commit, scanned content digest, branch and analyzer version; files changing during analysis disable caching.
