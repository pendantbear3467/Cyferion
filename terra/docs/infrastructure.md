# Terra v0.2 infrastructure guide

## Topology

Run one Terra API worker on your NAS or Linux host; run a read-only agent on each owned Windows/Linux machine. The agent initiates outbound HTTPS requests to Terra. The dashboard and Discord bot use the owner token; agents use individual HMAC-SHA256 keys and cannot read tasks, chat or telemetry. No inbound ports are needed on monitored PCs.

Keep Terra bound to loopback by default. For private remote access, configure a VPN (e.g. WireGuard or Tailscale) and a trusted HTTPS reverse proxy on the Terra host that forwards to 127.0.0.1:8765. Restrict proxy ingress to your enrolled devices/users; do not forward this port from your Internet router. Use a certificate trusted by the agent OS. This repository does not provision a VPN, certificate, DNS, firewall or proxy. If using Docker, host loopback is separate from container loopback; the published port is the host endpoint. Local HTTP is permitted for agents only at loopback for development.

## Enroll a machine

On a trusted computer generate separate random keys for each device:
```sh
python -c "import secrets; print(secrets.token_hex(32))"
```
Configure the server's TERRA_DEVICE_KEYS environment variable (or the NAS Compose .env) as a JSON object mapping IDs to generated lowercase 64-character hex keys. Example structure: {"desktop":"REPLACE_WITH_GENERATED_HEX","nas":"REPLACE_WITH_ANOTHER_GENERATED_HEX"}. Never commit the actual keys or reuse the owner token. Restart Terra to load the configuration. Compose passes these variables to the API. Default offline timeout is 180 seconds (TERRA_DEVICE_TIMEOUT, 60–3600 seconds); use a timeout comfortably longer than each agent's heartbeat interval.

On Windows, from the Terra directory:
```powershell
python -m venv .agent-venv
.\.agent-venv\Scripts\python.exe -m pip install -r requirements-agent.txt
$env:TERRA_DEVICE_ID = "desktop"
$env:TERRA_DEVICE_KEY = Read-Host "Device-specific key"
$env:TERRA_AGENT_URL = "https://YOUR-PRIVATE-TERRA-HOST"
$env:TERRA_AGENT_PROCESSES = '["java.exe","Code.exe"]'
.\.agent-venv\Scripts\python.exe agent.py --once
.\.agent-venv\Scripts\python.exe agent.py
```
On Linux:
```sh
python3 -m venv .agent-venv
.agent-venv/bin/python -m pip install -r requirements-agent.txt
export TERRA_DEVICE_ID=nas
export TERRA_AGENT_URL=https://YOUR-PRIVATE-TERRA-HOST
read -rs TERRA_DEVICE_KEY
export TERRA_DEVICE_KEY
export TERRA_AGENT_PROCESSES='["java","dockerd"]'
.agent-venv/bin/python agent.py --once
.agent-venv/bin/python agent.py
```
Use exact executable names, no paths, arguments or wildcard matching. Process names are optional; the agent reports only the configured names and running/not_running/unknown status. It does not collect window contents, usernames, command lines, file contents or credentials. Run without administrative privileges; visibility may be limited. TERRA_AGENT_DISK selects the local filesystem to measure (defaults to home drive/root). TERRA_AGENT_INTERVAL defaults to 30 seconds (10–300). Keep OS clocks synchronized; requests outside a 90-second window and repeated timestamps are rejected.

A successful heartbeat appears in Connected devices and the Discord !devices command. Offline/online transitions are forwarded by the running Discord bot, subject to its existing polling and delivery behavior. Offline means no recent accepted heartbeat; it does not prove a machine shut down. The API stores up to seven days of sampled history and the last known sample, including for offline devices. An agent running inside a container may see container rather than physical host telemetry.

## NAS setup

Use the NAS's supported Docker/Compose environment and the existing terra/compose.yaml. Set owner token, device keys and optional service URLs in a private .env. Keep the data volume persistent and back up SQLite consistently (stop the API before copying the database or use SQLite's online backup API). The container is non-root with no host socket or host filesystem mount. For physical NAS metrics, run the agent on the host only if the NAS supports that safely, or use a dedicated supported Linux host. No host modifications are performed by this project.

For unattended startup, configure a non-privileged Windows Task Scheduler job or Linux service under your own account after interactive tests pass. Use a local protected configuration/credential store and restrict read access. This release deliberately does not install startup tasks or store credentials for you.

## Revocation and rollback

Remove a device ID from TERRA_DEVICE_KEYS or replace its key, then restart the API. Removed devices can no longer post or be queried through the device endpoints. Historical rows and prior event labels remain in the local database; use a backup and explicit maintenance to remove them. Device IDs should not be reused for unrelated machines. Roll back to the prior commit if needed; the extra SQLite tables are additive and do not replace v0.1 data. Back up before any rollback.

## Acceptance checklist

- Owner token can view devices; missing/agent credentials cannot.
- An enrolled agent can send a heartbeat, and replay/tampering fails.
- Stop an agent and confirm offline status/Discord notification after timeout; start again and confirm online.
- Verify private HTTPS from a phone and PC, and that the endpoint is inaccessible from outside the VPN.
- Confirm real machine CPU/RAM/disk readings and allowed process names.
- Verify NAS restart retains data and agents reconnect.
- Never enable public port forwarding, unsigned telemetry or arbitrary command execution.
