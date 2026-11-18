# Operations runbook

Use this runbook with the exact target Compose project and its secure configuration. Backup and restore commands act on the configured database; inspect the target before running them.

## Local startup and readiness

Follow the root [Quick start](../README.md#quick-start), then inspect:

```sh
docker compose ps
docker compose logs --tail=100 api chat web
curl --fail http://localhost:8080/api/health
curl --fail http://localhost:8080/api/ready
```

`/api/health` is API liveness; `/api/ready` checks database availability. Compose health checks also cover service dependencies. A running container alone does not establish application readiness.

The API runs numbered SQL migrations transactionally under a PostgreSQL advisory lock before listening. To run migrations explicitly in an approved environment, use `npm run migrate` in the API directory with that environment's configuration. Migrations preserve existing account/application records; the recovery migration invalidates legacy JWT-only sessions. No automatic down-migrations are provided.

## Network and TLS boundaries

- The default published ingress is `127.0.0.1:8080`; application/database ports are private.
- `/api/` is forwarded by Nginx to Express without the `/api` prefix. `/chat/ws` upgrades to the Python chat service.
- API proxy trust is limited to the configured Nginx address. Reassess trust and forwarded-header handling if networks or proxy hops change.
- The optional monitoring profile binds Prometheus/Grafana to loopback ports 9090/3001. Do not add public monitoring routes without an access-control design.
- Local HTTP is for development. For production, terminate HTTPS at an approved ingress/tunnel, set `NODE_ENV=production`, `COOKIE_SECURE=true`, and explicit HTTPS `FRONTEND_ORIGINS`, and verify cookies and WebSockets through that ingress.

Default subnet assignments can conflict with an existing host network. If changed, keep Compose addresses, ingress boundaries, and `TRUST_PROXY` consistent; do not broaden trust to all proxies as a workaround.

Do not publish API/chat/database ports to solve a production connectivity problem. For host development, use only an explicit local override binding the necessary ports to `127.0.0.1` and exclude it from external deployments.

## Before an upgrade

1. Identify the exact application revision, image versions/digests, Compose configuration, database version, and active volumes. Preserve the previous revision and secure configuration outside the repository.
2. Read schema and session-compatibility changes. Confirm the migration succeeds against a restored copy of the current database.
3. Create a database backup, store it with restricted permissions, and verify it restores. Back up necessary operator-managed Grafana configuration separately.
4. Build and test candidate images in isolation. Run the CI checks and application acceptance scenarios from the [recovery roadmap](recovery-roadmap.md).
5. Plan an approved maintenance window and rollback. Do not rely on container restart policies to undo a schema change.

## Database backup

The helper writes a PostgreSQL custom-format dump from the Compose `postgres` service:

```sh
./scripts/db-backup.sh /secure/backups/cyferion-before-upgrade.dump
```

Use an absolute path in a protected location outside the checkout. Dumps contain account/contact data and must be encrypted, access-controlled, and covered by an appropriate retention policy. A successful `pg_dump` or readable archive is not enough: restoration must be rehearsed.

## Restore rehearsal

Use an isolated environment, a separate Compose project, and a fresh database volume with the same supported PostgreSQL major version. A separate host avoids conflicts with the fixed Compose subnets and published ports; parallel stacks on one host need deliberate network/port overrides. Do not attach the source environment's volume. Keep API/chat/web stopped until database restoration is complete.

1. Copy the backup into the isolated rehearsal environment with restricted permissions.
2. Validate the archive with `pg_restore --list`.
3. Restore using the helper only after checking the target project/database. It replaces database objects:

   ```sh
   ./scripts/db-restore.sh /secure/backups/cyferion-before-upgrade.dump --confirm
   ```

   After restoration, the helper invalidates restored session records so a backup cannot reactivate sessions revoked after it was taken. Every user must sign in again. Legacy backups without the session table are supported.

4. Run candidate migrations and application checks against the restored database. Verify account/profile/settings/contact/subscription records and session behavior before accepting traffic.
5. Record the revision, PostgreSQL version, backup timestamp, duration, and validation results. Remove the rehearsal environment only after retaining the required evidence.

The helpers use the current Compose project/configuration. To test another project, provide its standard `COMPOSE_PROJECT_NAME`/environment settings and inspect `docker compose ps` first. Never assume a filename identifies the intended database.

## Rollback

For an application-only change that is compatible with the current schema, restore the previous tested images and configuration. For an incompatible schema change, stop writers, restore the pre-upgrade backup into a clean target, and run the matching previous application revision. Database restoration loses writes made after that backup; decide how to handle those writes before proceeding.

The restore helper invalidates sessions before traffic resumes; any other restoration procedure must do the same. Recheck readiness, sign-in, profile/settings changes, contact submission, chat, and monitoring access. Users must sign in again after session invalidation. Keep failed-upgrade logs and the affected database available for investigation according to retention rules.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| API fails startup | Required configuration, database readiness, migration error/logs |
| Browser auth fails | Exact origin including port, secure-cookie/HTTPS consistency, `/api` ingress |
| Chat refuses connection | Valid session, ticket request, Origin, shared signing key, `/chat/ws` upgrade |
| Chat disconnects abusive input | Payload schema, message size/rate, connection limits |
| Empty site or missing assets | Rebuild frontend image; output is `out/`, not the former `dist/` mount |
| Monitoring unavailable | Explicit monitoring profile and loopback access; services are not on public app paths |

Do not include cookies, chat tickets, signing keys, database credentials, or unredacted contact data in shared logs.
