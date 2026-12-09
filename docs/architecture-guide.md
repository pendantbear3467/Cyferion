# Cyferion code and infrastructure guide

This guide explains what the application code does and why each boundary exists. It describes repository configuration, not a verified public deployment. Use the [README](../README.md) for setup and the [operations runbook](operations.md) for recovery procedures.

## The request path

- **Website:** browser → Traefik → Nginx → the React build. Traefik supplies one ingress; Nginx serves generated assets and falls back to `index.html` for client-side routes.
- **Account/contact API:** browser `/api/*` → Traefik → Nginx → Express → PostgreSQL. Nginx removes `/api`; Express routes remain `/auth/*`, `/account/*`, and `/contact` internally.
- **Text chat:** authenticated browser → API ticket request → same-origin `/chat/ws` → Python. A short-lived ticket authenticates the handshake without exposing the signing key to the browser.
- **Monitoring:** Prometheus scrapes itself and Traefik; optional Grafana is for operators. These services are not member-dashboard endpoints.
- **Future Terra:** a separate, unimplemented chatbot would sit behind the Cyferion API. It is not the current Python room-chat service.

## Infrastructure and builds

- [compose.yaml](../compose.yaml) defines the supported stack and network boundaries. It publishes only `127.0.0.1:8080` for the default ingress; API, chat, and PostgreSQL remain on private networks. This prevents bypassing the chosen proxy through public backend ports.
- [compose.dev.yaml](../compose.dev.yaml) explicitly opens API/chat/database ports on loopback for host development. It permits local Vite origins and disables proxy trust for direct API requests. Keep this override out of externally reachable environments.
- The root [Dockerfile](../Dockerfile) installs locked frontend dependencies, creates Vite's `out/` build, and copies it into Nginx. Serving compiled assets avoids running a development server in the application image.
- The API [Dockerfile](../Cyferion.tech/services/BACKEND-JS/Dockerfile) installs locked runtime dependencies and copies application/migration sources. The chat [Dockerfile](../Cyferion.tech/Python-servers/chat-room-py/Dockerfile) installs pinned Python requirements. Both build dependencies before startup so restarts do not resolve a new dependency graph.
- [traefik/dynamic/routes.yml](../traefik/dynamic/routes.yml) sends the application route to Nginx. There are no public API/chat/monitoring routes that independently bypass Nginx's routing boundary.
- [nginx/default.conf](../nginx/default.conf) serves the SPA, proxies `/api/` and `/chat/ws`, sets browser response headers, caps request sizes, and suppresses WebSocket query-ticket logs. The separate [proxy settings](../nginx/nginx.conf) normalize trusted ingress headers; arbitrary client headers must not determine rate-limit identity.
- Health checks distinguish a running process from a ready application. API `/health` is liveness; `/ready` requires PostgreSQL. Nginx `/healthz` and Python `/health` support container checks.
- Optional `monitoring` and `tunnel` profiles are explicit opt-ins. Monitoring binds loopback ports 9090/3001. A tunnel needs an existing operator-managed tunnel, hostname, access policy, and credential; Compose does not create those resources.
- Image digests fix the referenced image content. They do not prove that an image is vulnerability-free or that a running environment uses it.

## Node API: accounts, sessions, and stored data

The API lives in [Cyferion.tech/services/BACKEND-JS](../Cyferion.tech/services/BACKEND-JS).

- **[config.js](../Cyferion.tech/services/BACKEND-JS/config.js):** parses ports, database connection values, cookie policy, exact frontend origins, proxy trust, and signing-key configuration. It rejects unsafe production settings so a missing key or insecure cookie flag does not silently become a production default.
- **[server.js](../Cyferion.tech/services/BACKEND-JS/server.js):** creates the Express application, middleware, and routes. The exported app factory can be tested without importing a module that automatically opens a listener.
- **Request middleware:** applies Helmet, request identifiers, `no-store` API responses, bounded JSON bodies, Origin checks, CORS, and request limits. Error logs omit bodies, cookies, tokens, SQL, and raw database errors to reduce accidental disclosure.
- **Passwords:** bcrypt hashes are stored instead of plaintext. Signup/password changes enforce a minimum length and maximum UTF-8 byte length because bcrypt only processes a bounded input. Account lockout and request limits reduce repeated guessing; neither is a substitute for MFA.
- **Sessions:** the browser receives an HttpOnly session cookie. The API verifies token algorithm/audience/issuer/expiry and checks the token's SHA-256 hash against an unexpired database session. A signed token alone is insufficient after revocation.
- **Logout/password changes:** logout deletes the current session; changing the password deletes all of that user's sessions. This makes stolen old tokens unusable for subsequent API requests.
- **CSRF:** mutation routes compare the readable CSRF cookie with the request header. The token endpoint preserves a valid existing token so concurrent forms/tabs do not invalidate each other's in-flight requests.
- **SQL:** normal values use parameter placeholders. Settings-column names come from a fixed allowlist; user-provided field names are not interpolated as SQL identifiers.

### API route responsibilities

All browser paths below include `/api`; Nginx removes that prefix before forwarding.

- `GET /api/health` and `GET /api/ready`: process liveness and database readiness. Keeping these separate makes an outage distinguishable from a dead process.
- `GET /api/auth/csrf`: supplies the CSRF token for mutation requests.
- `POST /api/auth/signup` and `/api/auth/login`: validate credentials, create/check the user, and issue a session.
- `POST /api/auth/logout`: revokes the current session and clears its cookies.
- `GET /api/auth/me`: hydrates the current user's React state. `GET /api/auth/forward` is a session-check endpoint, not a configured public monitoring gateway.
- `POST /api/chat/ticket`: requires a valid session and CSRF token; issues an audience-bound, 60-second room-chat ticket. This does not create a Terra conversation.
- `GET/PATCH /api/account/profile`: reads/changes the authenticated user's profile.
- `PATCH /api/account/password`: checks the current password, changes its hash, and revokes sessions.
- `GET/PATCH /api/account/settings`: stores the allowed boolean preferences. These are saved preferences, not a complete analytics/cookie/cache policy engine.
- `GET/DELETE /api/account/subscription`: reads/cancels existing subscription records. It does not purchase hosting, contact a payment provider, or provision a server.
- `POST /api/contact`: validates and stores a contact message under a separate rate limit. No email delivery, staff notification, or moderation console is implied.

### Database and migrations

- [migrate.js](../Cyferion.tech/services/BACKEND-JS/migrate.js) applies numbered SQL files before the API listens. A transaction and PostgreSQL advisory lock serialize concurrent migration attempts; checksums detect edits to an already applied migration.
- [001_initial.sql](../Cyferion.tech/services/BACKEND-JS/migrations/001_initial.sql) defines `users`, `user_settings`, `subscriptions`, and `contact_messages`, preserving the former table layout when it already exists.
- [002_sessions.sql](../Cyferion.tech/services/BACKEND-JS/migrations/002_sessions.sql) adds revocable sessions and indexes. Old JWT-only login cookies intentionally require a new sign-in after that upgrade.
- `schema_migrations` records migration history. `sessions` contains token hashes and expiry/ownership records; it does not store raw browser session tokens.
- `npm run migrate` runs the same migration machinery explicitly. There are no automatic down-migrations; use a tested database backup and compatible application revision for rollback.

## React frontend: browser state and user flows

The frontend lives in [Cyferion.tech/services/frontend-react](../Cyferion.tech/services/frontend-react).

- **[src/main.jsx](../Cyferion.tech/services/frontend-react/src/main.jsx):** creates the React root and providers. **[src/App.jsx](../Cyferion.tech/services/frontend-react/src/App.jsx):** maps public/member routes and wraps account/dashboard/chat pages in the UI route guard.
- **[AuthProvider.jsx](../Cyferion.tech/services/frontend-react/src/components/AuthProvider.jsx):** fetches the current user and shares auth state. Its update revision prevents a slower initial hydration response from overwriting a newer sign-in/sign-out action.
- **[ProtectedRoute.jsx](../Cyferion.tech/services/frontend-react/src/components/ProtectedRoute.jsx):** redirects unauthenticated browser navigation. This is a user-experience guard; the API and WebSocket handshake enforce actual authorization separately.
- **[Registration.jsx](../Cyferion.tech/services/frontend-react/src/pages/Registration.jsx):** submits signup/login, updates shared auth state, and then navigates. It labels unavailable social sign-in/recovery honestly instead of rendering controls that promise working providers.
- **[src/lib/api.js](../Cyferion.tech/services/frontend-react/src/lib/api.js):** centralizes API URLs and credentialed fetches. Same-origin `/api` is the normal path, keeping development and container behavior aligned.
- **[src/lib/auth.js](../Cyferion.tech/services/frontend-react/src/lib/auth.js):** obtains CSRF tokens, calls auth routes, translates errors, and validates post-login navigation. Redirect input must not become an external destination or change account credentials' recipient.
- **[src/lib/account.js](../Cyferion.tech/services/frontend-react/src/lib/account.js):** provides account request helpers so page components do not duplicate cookie/CSRF/error handling.
- **[AccountSettings.jsx](../Cyferion.tech/services/frontend-react/src/pages/AccountSettings.jsx):** displays profile, password, preferences, and subscription records. Loading/network failures produce retryable states; password changes return the user to sign-in after server-side revocation.
- **[UserMenu.jsx](../Cyferion.tech/services/frontend-react/src/components/UserMenu.jsx):** manages account navigation and confirmed logout. A failed logout request must not be presented as a successfully revoked session.
- **[src/lib/chat.js](../Cyferion.tech/services/frontend-react/src/lib/chat.js):** requests a CSRF-protected ticket and constructs same-origin `ws:`/`wss:` URLs. The ticket is short-lived; the browser never receives a signing key.
- **[ChatRoom.jsx](../Cyferion.tech/services/frontend-react/src/pages/ChatRoom.jsx):** opens/closes the socket, shows connection/error state, sends text, and bounds displayed history. It does not capture camera/microphone or implement WebRTC calls.
- **[vite.config.js](../Cyferion.tech/services/frontend-react/vite.config.js):** proxies `/api` and `/chat/ws` for local development and writes production assets to `out/`. It is not the production ingress configuration.
- Home, hosting, dashboard, privacy, and terms pages describe the actual baseline. Hosting plans, payment checkout, infrastructure provisioning, and third-party identity integrations remain unavailable.

## Python text chat

The room server lives in [Cyferion.tech/Python-servers/chat-room-py](../Cyferion.tech/Python-servers/chat-room-py).

- **[server.py](../Cyferion.tech/Python-servers/chat-room-py/server.py):** serves health checks, authenticates WebSocket handshakes, tracks connected clients, and broadcasts validated text/presence events.
- **Handshake checks:** require an allowed browser Origin and a valid short-lived HS256 ticket for audience `cyferion-chat`, issued by `cyferion-api`. Claim/type/expiry validation prevents using another token kind as a chat credential.
- **Replay handling:** consumed ticket identifiers remain in an expiring local cache. One ticket should not establish multiple connections in the same process.
- **Resource bounds:** message/frame size, queues, client counts, per-user connections, message rates, send deadlines, and connection lifetime constrain a slow or abusive client.
- **Storage:** clients, rate counters, replay records, and messages are in memory. A restart loses room history; multiple processes do not share those controls.
- **Revocation boundary:** API logout/password changes block new ticket issuance; an already minted ticket can still be used until expiry, and an accepted socket can remain connected until close or its maximum lifetime. There is no cross-service session-revocation notification channel.
- **[requirements.txt](../Cyferion.tech/Python-servers/chat-room-py/requirements.txt):** pins the WebSocket/JWT libraries installed into the image. Re-audit them when versions or environment change.

## Quality, dependency, and recovery tools

- [scripts/check.sh](../scripts/check.sh) runs root/API/frontend checks, Python tests/syntax, frontend build, and credential/script checks. Database integration coverage needs an isolated `TEST_DATABASE_URL`; inspect skipped-test output.
- [.github/workflows/ci.yml](../.github/workflows/ci.yml) defines Node 22/24 quality jobs with disposable PostgreSQL, application image builds, and secret scans. It does not publish images or deploy a stack.
- API [tests](../Cyferion.tech/services/BACKEND-JS/test) cover configuration/guards and real database-backed behavior. Frontend [tests](../Cyferion.tech/services/frontend-react/src/test) exercise browser auth/account/chat flows. Python [tests](../Cyferion.tech/Python-servers/chat-room-py/tests) exercise local WebSocket authentication/protocol behavior.
- Each JavaScript directory owns a manifest and lockfile. Install with `npm ci --ignore-scripts` to reproduce its graph without lifecycle scripts. A registry audit is time-specific evidence, not a permanent security guarantee.
- [scripts/check-secrets.py](../scripts/check-secrets.py) checks prohibited paths/high-signal patterns. Executable [.githooks](../.githooks/README.md) scan staged blobs and outgoing commit history without printing matched values.
- [scripts/run-gitleaks.sh](../scripts/run-gitleaks.sh) verifies the pinned scanner archive checksum before a redacted Git-history scan. Hooks and CI cannot prove a credential was never exposed or rotate it in a provider.
- [scripts/db-backup.sh](../scripts/db-backup.sh) creates a restricted custom-format dump and refuses to overwrite an existing backup. [scripts/db-restore.sh](../scripts/db-restore.sh) requires explicit confirmation, restores the selected database, and invalidates restored sessions to avoid reviving revoked logins.
- [docs/operations.md](operations.md) explains upgrade, isolated restore rehearsal, and rollback. A written restore procedure is not evidence that a real backup has been tested.

## Reconstructing a lost development environment

- This Git repository preserves source, lockfiles, migrations, builds, tests, and instructions. It does not contain your former `.env`, database volume, provider accounts, tunnel configuration, DNS, or private Terra source.
- Start with a clean checkout and the README's local development configuration. Generate new local-only credentials for a new local database; do not replace a surviving environment's key/password accidentally.
- Restore real application data only from a verified backup using the operations runbook. A Git checkout or conversation summary cannot recreate missing database records.
- Keep real provider credentials outside Git and do not paste cookie/ticket/signing-key values into logs or handoffs.
- Validate the recreated environment with fresh tests and readiness checks. Historical green CI does not establish the current dependency or deployment state.

## Implemented versus reserved integrations

- [services/tools/mcp](../Cyferion.tech/services/tools/mcp) contains documentation placeholders for possible provider tooling, not working OAuth or MCP servers.
- [Terra requirements](terra-integration.md) define the source/API/provider/ownership/retention/limits/testing decisions required before a chatbot can be integrated. No Terra service or model client is enabled by these documents.
- OAuth/MFA, password-reset email, account export/deletion, durable/private chat rooms, video, Azure storage, payments, and hosting provisioning need separate product/provider work.
