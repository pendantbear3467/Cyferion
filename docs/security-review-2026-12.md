# Cyferion security review — 8 December 2026

- **Review date:** 8 December 2026, America/Halifax (the workspace may show 9 December in UTC).
- **Starting revision:** `d4c1b796363fde3f8c49b9cd823901c3bf7184e9` on `security/cyferion-hardening-2026-12`.
- **Status:** source hardening saved; validation results below. Remaining container findings are unresolved. This draft does not claim a new all-green run, zero vulnerabilities, a production deployment, or a live security audit.
- **Evidence rule:** a source change is an implemented mitigation; a passing named check is verification of that check only. Historical November results are not fresh December evidence.

## Fixes and why they matter

- **Dependency locks:** cross-spawn 7.0.6 → 7.1.2 in root/frontend tooling removes reported Windows command/argument injection advisories. Root minimatch 11.0.8 → 11.0.12 addresses a cache-weight issue. API dependencies required no change.
- **Python JWT:** PyJWT 2.13.0 → 2.15.1 clears 15 reported package advisories. The application uses HS256; scanner findings do not establish that every affected algorithm was reachable here.
- **Installation integrity:** Python requirements now contain SHA256 wheel hashes; CI and Docker enforce them. The Dockerfile frontend is pinned by digest.
- **CSRF:** security.js signs a random nonce with an HMAC bound to the session. Matching attacker-chosen cookie/header values no longer pass. Login/signup rotate the binding, while repeated reads reuse a valid token.
- **Password changes:** recheck the session after acquiring the user row lock, reject bcrypt inputs exceeding 72 bytes, and apply a per-account attempt limit. Expired login lockouts start a fresh attempt window.
- **Chat:** cap accepted TCP connections before authentication, abort slow receivers, reject ambiguous request targets/control-character origins, and handle overflowing token claims without server errors.
- **Browser sessions:** broadcast only non-secret change markers to other tabs; revalidate on focus/visibility and clear stale authentication on API 401 responses. This is UI hygiene, not server-side socket revocation.
- **Browser policy:** Nginx now supplies a same-origin Content Security Policy, including assets whose cache headers previously replaced inherited security headers. External API overrides require deliberate policy changes. Browser compatibility and deployment adoption still need testing.

## Verification record

- Source/configuration inspection confirmed the starting account API, database sessions, authenticated room chat, private default topology, and existing test/runbook boundaries.
- Fresh full scripts/check.sh run: **PASS** with isolated PostgreSQL on loopback port 55432, Node 24 and Python 3.12. Includes root/API/frontend/chat tests, both linters, frontend production build, syntax and tracked-file secret check.
- Fresh npm audits: **0 findings** in root, API and frontend. pip-audit 2.10.1: **0 known vulnerabilities** for the two pinned Python dependencies. Hash-enforced Python installation passed.
- Container rebuild attempt: **blocked by cloud proxy CA trust** during dependency installation; TLS verification was not disabled. Nginx header runtime/browser validation remains outstanding.
- Tracked-file credential check: **PASS**. Fresh full-history Gitleaks scan: **not run**.
- Live deployment, public TLS, tunnel, production database, and external account/settings checks: **not performed by this documentation work**.

## Residual and operational risks

- **Production adoption is unverified:** repository code does not establish what runs on a public host, whether an old exposed port remains open, or whether external TLS/Origin/cookie settings match the intended topology.
- **Credentials need operational review:** scanners can flag source/history exposure; they cannot establish that old credentials are unused, rotate provider credentials, or rule out past compromise.
- **Chat revocation has a window:** logout/password changes prevent new ticket issuance. An already-issued ticket can remain valid for up to 60 seconds; an existing socket can remain connected until close or the one-hour maximum lifetime. Closing the current tab's UI does not revoke another connected client.
- **Single-instance chat controls:** replay caches, rate counters, and active-client bounds are process-local. Multiple chat replicas need shared controls or another reviewed design.
- **Shared key boundary:** the current API/chat contract uses a shared signing secret. Isolate service access, keep the key outside Git, and review separate signing/verification capabilities before expanding service trust.
- **Local HTTP is deliberate development behavior:** use the default loopback bindings and avoid the development override in an externally reachable environment. Production still needs correctly operated HTTPS ingress.
- **Database recovery remains operational:** backups contain private data. Verify restoration separately, preserve migration compatibility, and keep application writers stopped during restore.
- **Image findings are separate:** npm/Python audits do not scan operating-system packages or prove the chosen image is free of CVEs. Pinning a digest fixes content; it does not patch it automatically.
- **GitHub controls are separate:** required checks, branch protections, private vulnerability reporting, deployment permissions, and secrets were not configured by editing application files.

## Product limits that must not be mistaken for completed security features

- No OAuth/MFA, account verification/password-reset email, account export/deletion, payment/billing/provisioning, Azure storage, durable/private chat, voice/video, or Terra implementation.
- Settings flags are stored preferences, not a full cookie-consent, analytics, caching, or retention engine.
- Contact messages are stored; staff notification and a management workflow are not implemented.
- Terra source/API/provider/license/retention contracts remain unavailable; see [Terra requirements](terra-integration.md).

## Read the implementation

- [Architecture and code guide](architecture-guide.md): point-form WHAT and WHY for files, routes, service boundaries, tests, and recovery helpers.
- [Operations runbook](operations.md): startup/readiness, backup, restore, migration, and rollback procedures.
- [Security policy](../SECURITY.md): reporting and production requirements.

## Outstanding container findings

- Trivy 0.77.0 scanned the pinned Linux amd64 upstream images. Counts include duplicate advisories across packages/binaries; they are scanner findings, not demonstrated exploitation. Images have not been upgraded in this patch.
- Latest candidate images were also scanned; several still contained advisories. Updating a tag alone did not eliminate the findings. Prioritize supported patched images and validate configuration before rollout.

| Pinned image | Findings | Severity counts |
|---|---:|---|
| cloudflare-cloudflared | 63 | {'MEDIUM': 29, 'LOW': 16, 'UNKNOWN': 13, 'HIGH': 5} |
| grafana-grafana | 227 | {'HIGH': 28, 'MEDIUM': 62, 'LOW': 11, 'UNKNOWN': 126} |
| nginx | 58 | {'HIGH': 19, 'MEDIUM': 22, 'LOW': 13, 'CRITICAL': 4} |
| node | 79 | {'HIGH': 41, 'MEDIUM': 26, 'LOW': 11, 'CRITICAL': 1} |
| postgres | 107 | {'HIGH': 39, 'MEDIUM': 45, 'LOW': 16, 'UNKNOWN': 6, 'CRITICAL': 1} |
| prom-prometheus | 24 | {'UNKNOWN': 18, 'HIGH': 2, 'MEDIUM': 4} |
| python | 65 | {'HIGH': 26, 'MEDIUM': 27, 'LOW': 12} |
| traefik | 37 | {'HIGH': 7, 'MEDIUM': 12, 'LOW': 10, 'UNKNOWN': 8} |

- GitHub code scanning is disabled according to its API. Dependabot/secret-scanning alert API reads returned 403. The subsequent Git push reported 16 default-branch dependency vulnerabilities (1 critical, 6 high, 8 moderate, 1 low); alert-level details remain inaccessible. These counts describe main, before this security branch is merged. Secret-scanning alert counts remain unknown. All 13 old dependency PRs are superseded by main; none was merged or closed.
- Scheduled dependency/image scanning and automated update configuration remain follow-up work. No service was deployed or production secret changed.
