# Cyferion (rebuild)

This repository is scaffolded to run as a Docker Compose stack with:

- Traefik (reverse proxy)
- Cloudflare Tunnel (public ingress)
- Postgres
- Prometheus + Grafana
- A placeholder `web` service (nginx)

## Quick start

1) Create your local env file:

- Copy `.env.example` to `.env`
- Fill in at least `POSTGRES_PASSWORD`, `GRAFANA_ADMIN_PASSWORD`
- (Optional) Set `CLOUDFLARED_TOKEN` if you want to run the Cloudflare Tunnel container

2) Start:

```bash
docker compose up -d
```

## Cloudflare Tunnel

The tunnel container is behind a Compose profile so it won't start unless you ask for it.

```bash
docker compose --profile tunnel up -d
```

## Notes on secrets

- `.env` and `.env.*` are gitignored by default.
- Only `.env.example` should be committed.

If secrets were exposed previously, rotate them in the upstream systems (DB, Cloudflare, API keys) and update your local `.env`.
