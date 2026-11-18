# Recovery roadmap and acceptance checks

The repository recovery addresses the existing application baseline. It does not implement a hosting business, third-party identity providers, video calls, or the unavailable Terra application.

## Baseline acceptance

Use a clean checkout and the declared Node/Python versions. Install each JavaScript tree with `npm ci --ignore-scripts`. For Python, create a virtual environment and install pinned wheels:

```sh
python3 -m venv .venv
. .venv/bin/activate
python -m pip install --only-binary=:all: -r Cyferion.tech/Python-servers/chat-room-py/requirements.txt
```

Run the full repository check script with `bash scripts/check.sh`. Its main application checks include:

```sh
npm run lint
npm test
npm --prefix Cyferion.tech/services/BACKEND-JS test
npm --prefix Cyferion.tech/services/frontend-react run lint
npm --prefix Cyferion.tech/services/frontend-react test
npm --prefix Cyferion.tech/services/frontend-react run build
python3 -m unittest discover -s Cyferion.tech/Python-servers/chat-room-py/tests -v
python3 -m compileall -q Cyferion.tech/Python-servers
```

API database integration tests use `TEST_DATABASE_URL` and need an isolated test database; never point them at a database containing real records. Without that variable, database integration tests may be skipped. CI supplies a disposable PostgreSQL instance. Inspect test summaries so skipped integration coverage is not mistaken for a full pass.

Root `npm test` currently contains six credential/hook regressions. They exercise nested and unusual environment filenames, staged blobs versus working-tree replacements, value redaction, safe deletions, credentials removed later in a push, new/deleted refs, and merge-only introductions. They create disposable fixture repositories rather than changing the application's Git history.

## CI and credential checks

The workflow has three independent jobs:

| Job | Coverage |
| --- | --- |
| Quality | Node 22/24 matrix, Python 3.12, locked dependency installs, disposable PostgreSQL, and `bash scripts/check.sh` |
| Containers | Compose validation and builds for web/API/chat images; no service startup, image publication, or deployment |
| Secrets | Tracked-path/high-signal checks and redacted Git-history scanning with Gitleaks |

`bash scripts/run-gitleaks.sh` downloads the pinned MIT-licensed Gitleaks CLI, verifies the release archive's SHA-256 checksum, and scans Git history locally. The installer supports Linux x86_64 with `curl`, `tar`, and `sha256sum`; other platforms need the official CLI. It does not use the Gitleaks GitHub action, post PR comments, upload scan artifacts, or require a GitHub token.

Local hooks use the same credential-path/high-signal scanner: pre-commit reads staged blobs; pre-push checks each introduced commit, including credentials later removed from the same push. Hooks are executable and the Unix installer repairs their modes. These limited checks can be bypassed and do not replace required CI checks or a security review.

The recovery changes workflow and hook files only. No GitHub protection rules, required status checks, private-reporting settings, production service settings, or secrets have been changed. Configure and verify those operational controls separately.

## Application and image acceptance

Check both repository configuration and built images. `docker compose config --quiet` and `docker build --check .` are useful checks, but neither proves a successful image build, a healthy stack, or an operational restoration.

Verify these behaviors in an isolated stack:

- New signup and login reach protected pages without a reload. Unauthenticated account/chat access is denied.
- Failed network/API requests leave a usable error state. Logout failures are reported rather than presented as confirmed logout.
- Profile/settings changes persist. Password changes revoke old sessions; logout revokes the current session.
- Contact submissions reach the database and apply validation/rate limits. No staff notification is implied.
- Two authenticated clients exchange text and presence events. Invalid/expired/wrong-audience tickets, disallowed origins, malformed payloads, and abusive rates are rejected cleanly.
- API/database/chat ports remain private; monitoring remains local. Readiness and backup/restore checks work.

Audit every npm tree after dependency changes. Assess findings in their actual runtime/build context and do not treat old Dependabot PR targets as a complete remediation set. Scan candidate container images separately; no current production image scan is implied by package audits.

## Next milestones

For one experienced full-time developer, allow the first one to two days for local setup/CI verification and the rest of the first week for security and application regression work. Use a second week for migration/restore rehearsals, immutable image validation, monitoring access, and operational documentation. These are planning estimates, not release guarantees.

After that baseline:

1. Choose the next product capability and define its acceptance criteria. Complete reliable accounts and text chat before adding unrelated integrations.
2. Add account email verification, password recovery, and account export/deletion only with an approved mail/data-retention design.
3. Add durable chat history/private rooms only with explicit access rules, moderation, retention, and migration requirements.
4. Treat OAuth/MFA, billing/provisioning, and voice/video as separately scoped projects with provider and operational dependencies.
5. Assess [Terra](terra-integration.md) once its external source and API contract are available.

Repository rules, required status checks, external monitoring access, deployment configuration, and credential remediation are separate operational tasks. File changes do not establish that those settings have been applied to GitHub or a running environment.
