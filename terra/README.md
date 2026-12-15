# Terra v0.3.3 — personal operations assistant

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

Set TERRA_DB to change the database path (default data/terra.db). Back it up; it contains task text and monitoring history. Samples retain at most 7 days; tasks persist until the database is managed manually. One API worker only. Dashboard shows latest status, recent observations and tasks.

## Optional AI chat

Set TERRA_OLLAMA_URL (e.g. http://127.0.0.1:11434) and TERRA_MODEL (an installed Ollama model). Chat calls the configured endpoint, has no tools, and cannot execute code, change tasks or grant itself permissions. Use a trusted local provider; prompts are sent to it but are not stored by Terra. Chat returns unavailable until configured. Install Ollama/model separately.

## Optional Discord bot

Install `python -m pip install -r requirements-bot.txt`. Create a Discord application/bot, enable Message Content intent, and invite it only to a private server. Set DISCORD_TOKEN, TERRA_DISCORD_USER_ID (your numeric Discord ID), TERRA_TOKEN, and optionally TERRA_API_URL (default loopback API). Run `python bot.py` in a separate process. Commands are accepted only in direct messages from the specified user: !status, !devices, !tasks, !task description, !done id, !ask message. The bot sends service change notifications to that user while running; it does not replay old notifications after restart. Do not share credentials or grant administrator permissions.

## Docker / NAS

Create a local .env with TERRA_TOKEN and optional TERRA_SERVICES, TERRA_MODEL and TERRA_OLLAMA_URL. Run `docker compose up -d --build` from this directory. Only localhost port 8765 is published; use an authenticated HTTPS proxy/VPN for remote access. The compose file does not mount the host Docker socket or host filesystem. Run the bot separately if desired. No deployment is performed by this branch.

## Verification

```sh
python -m pip install -r requirements-test.txt
python -m unittest discover -s tests -v
```
Dependency ranges are not a fully locked production build. Review and lock transitive dependencies before rollout.

## Remote devices (v0.2)

See [infrastructure setup](docs/infrastructure.md) for Windows/Linux agents, NAS, private HTTPS access, per-device key enrollment and revocation, and Discord online/offline notifications. Agent credentials cannot read tasks or invoke AI. Telemetry is read-only, not remote control.

## Next milestones

1. Validate the v0.2 deployment on real hardware; private VPN/TLS setup, native phone push and unattended agent startup are follow-up configuration.
2. GitHub read-only review, scoped GitHub App credentials and Codex integration. No credentials in the browser or model.
3. Approved task execution via explicit allowlisted actions with timeouts, logs, quotas and cancellation.
4. Self-improvement only through isolated branches, tests and draft PRs. Owner approval before merge/deployment; no autonomous permission escalation or deletion.
5. Native desktop/mobile UI, voice opt-in, browsing and knowledge retrieval with source and permission boundaries.
6. Separate Cyferion chatbot adapter using existing authentication and ownership checks, after security review.

## v0.3.3 repository metadata

Set `TERRA_REPOSITORY_ROOTS` to a JSON array of explicitly approved local Git checkout roots, for example `["/srv/repos"]`. Registering a repository is allowed only beneath those roots. Repository operations use read-only `git` metadata commands and do not browse arbitrary filesystem paths or execute repository scripts. Analysis currently records commit and working-tree metadata; findings and CI/GitHub integrations require a later implementation when the underlying providers are available.
