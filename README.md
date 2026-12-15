# Cyferion

Cyferion is a React website with an Express/PostgreSQL account API and an authenticated Python text-chat service. This repository is recovering toward a tested application baseline; it is not a complete hosting or billing platform.

## What works

- Email/password registration, login, logout, profile changes, password changes, and server-revocable sessions.
- Saved account preferences, subscription-record lookup/cancellation, and contact-message storage.
- One authenticated, in-memory text-chat room with presence notifications. Messages disappear when the chat service restarts.
- Container builds, database migrations, health/readiness checks, and optional local monitoring.

Google/Microsoft/Discord sign-in, MFA, password-reset email, chat history/channels, voice/video, customer-facing payments and server provisioning, Azure storage, and Terra are not available. Hosting and dashboard pages are informational. The repository includes an optional Stripe/provisioning backend foundation that is not exposed through the hosting page. Saved preference flags do not by themselves enable analytics, change browser caching, or manage cookie consent.

## Architecture

| Browser request | Route |
| --- | --- |
| `/` and client-side pages | Traefik → Nginx → React build from `out/` |
| `/api/*` | Traefik → Nginx → Express; Nginx removes `/api` |
| `/chat/ws` | Traefik → Nginx → Python WebSocket service |

Only the local ingress is published by default, at `127.0.0.1:8080`. API, chat, and PostgreSQL ports remain inside Docker networks. Chat connections obtain a short-lived ticket from the authenticated API; the browser never receives the shared signing secret.

Compose is the supported local stack. The root Dockerfile builds the frontend image; service Dockerfiles build API/chat images. Dependencies are installed while images are built, not whenever a service starts.

## Quick start

Requirements: Docker Engine with Docker Compose v2. For host checks/development, use Node 22.13+ on the 22.x line or Node 24+, npm, and Python 3.12.

From the repository root, set local configuration in your current shell. These commands generate **new local development values**; do not use them to replace an existing environment's credentials.

```sh
export POSTGRES_DB=cyferion
export POSTGRES_USER=cyferion
export POSTGRES_PASSWORD="$(openssl rand -hex 32)"
export JWT_SECRET="$(openssl rand -hex 32)"
export NODE_ENV=development
export COOKIE_SECURE=false
export FRONTEND_ORIGINS=http://localhost:8080,http://127.0.0.1:8080

docker compose config --quiet
docker compose build
docker compose up -d --wait
```

Open <http://localhost:8080>. Readiness is available at <http://localhost:8080/api/ready>. Register an account, sign in, and open chat. Use `docker compose logs api chat web` to investigate a failed startup and `docker compose down` to stop the stack. Do not add `--volumes` unless you intend to delete local database data.

Keep the generated values available when reusing the database volume. Changing `POSTGRES_PASSWORD` does not change the password of an already initialized PostgreSQL database. Store persistent configuration in an appropriate secret store or an ignored local environment file, with access restricted to its operator. No environment templates or real credentials belong in Git.

### Configuration

| Variable | Purpose |
| --- | --- |
| `POSTGRES_DB`, `POSTGRES_USER` | Database/schema owner connection values; Compose defaults to `cyferion` |
| `POSTGRES_PASSWORD` | Required database password |
| `JWT_SECRET` | Shared API/chat signing key; use at least 32 characters and keep it stable |
| `NODE_ENV` | `development` for local HTTP; `production` enables stricter validation |
| `COOKIE_SECURE` | `false` only for local HTTP; production requires secure cookies |
| `FRONTEND_ORIGINS` | Comma-separated exact browser origins, including ports where present |
| `TRUST_PROXY` | API proxy trust; Compose supplies its private Nginx address |
| `GRAFANA_ADMIN_USER`, `GRAFANA_ADMIN_PASSWORD` | Optional monitoring administrator credentials |
| `CLOUDFLARED_TOKEN` | Optional tunnel credential |

Production requires an explicit HTTPS origin list, a stable signing key, and secure cookies. The API rejects unsafe production configuration. The development defaults do not configure public TLS; see the [operations runbook](docs/operations.md) before any external deployment.

The optional billing/provisioning backend uses `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_STARTER`, `STRIPE_PRICE_INTERMEDIATE`, `STRIPE_PRICE_PRO`, `STRIPE_PRICE_PREMIUM`, and `PUBLIC_BASE_URL`. Compose starts the worker with `PROVISIONER_PROVIDER=mock`; selecting `digitalocean` also requires `DIGITALOCEAN_TOKEN`. These backend endpoints are not exposed as customer-facing hosting while the hosting page remains informational.

### Optional monitoring

Set a strong `GRAFANA_ADMIN_PASSWORD` before starting the profile:

```sh
docker compose --profile monitoring up -d prometheus grafana
```

Prometheus is local at <http://localhost:9090>; Grafana is local at <http://localhost:3001>. These services are not exposed by the default web route. Prometheus collects its own and Traefik metrics; application dashboards/exporters require further work. Changing Grafana bootstrap credentials does not automatically update an existing administrator account.

### Optional Cloudflare Tunnel

The `tunnel` profile requires an existing, operator-managed tunnel and `CLOUDFLARED_TOKEN`. Configure its origin as the internal Traefik HTTP service and its public hostname to match `FRONTEND_ORIGINS`. Enable production cookie/origin settings before exposing the application. Tunnel setup, DNS, external access policy, and credential provisioning are separate operational actions; Compose does not create them.

## Development and checks

Install JavaScript dependencies with lifecycle scripts disabled:

```sh
npm ci --ignore-scripts
npm --prefix Cyferion.tech/services/BACKEND-JS ci --ignore-scripts
npm --prefix Cyferion.tech/services/frontend-react ci --ignore-scripts
```

For host Vite development, explicitly enable the local override and its API/chat services:

```sh
docker compose -f compose.yaml -f compose.dev.yaml up -d --build postgres api chat
npm --prefix Cyferion.tech/services/frontend-react run dev
```

Open <http://localhost:3000>. The override permits the Vite origins and binds API/chat/database ports to loopback. It disables API proxy trust for direct host development. Keep this override out of external deployments. If running the API itself on the host, stop its container first and configure the host process to use the local database port.

Run `bash scripts/check.sh` after installing the JavaScript and pinned Python dependencies. It runs repository/API/frontend regression tests, lint, syntax checks, the frontend build, and local credential checks. See the [recovery roadmap](docs/recovery-roadmap.md) for database test setup and the [frontend README](Cyferion.tech/services/frontend-react/README.md) for development commands.

CI checks Node 22 and 24 against a disposable PostgreSQL service, builds all three application images without starting/publishing them, and scans tracked files plus Git history for credentials. Install the executable local hooks with `bash scripts/install-githooks.sh` to check staged commits and outgoing history before pushing; see the [hook documentation](.githooks/README.md). Required GitHub checks must be configured separately in repository settings.

The API applies numbered migrations before accepting requests. An existing installation must back up its database before upgrading; the first migration from JWT-only sessions intentionally invalidates existing login cookies and requires users to sign in again. Subsequent sessions use database-backed revocation. Do not run an older application against a migrated database without a compatibility review.

## Project documentation

- [Operations, backup, restore, and rollback](docs/operations.md)
- [Recovery milestones and acceptance checks](docs/recovery-roadmap.md)
- [Terra integration requirements](docs/terra-integration.md)
- [Security policy](SECURITY.md)

Tool/MCP directories contain planning documentation, not production provider integrations. Terra's external source has not been supplied to this repository.

## Code and security documentation

- [Code guide: what each component does and why](docs/architecture-guide.md)
- [December security fixes, validation and outstanding risks](docs/security-review-2026-12.md)
