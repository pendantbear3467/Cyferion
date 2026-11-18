#!/bin/sh
# Restore is intentionally explicit and targets the configured Compose database.
set -eu
if [ "$#" -ne 2 ] || [ "$2" != "--confirm" ]; then
  echo "Usage: $0 INPUT.dump --confirm" >&2
  echo "This replaces data in the configured Cyferion PostgreSQL database." >&2
  exit 2
fi
if [ ! -r "$1" ]; then
  echo "Backup is not readable: $1" >&2
  exit 1
fi
repository=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)
docker compose --project-directory "$repository" exec -T postgres \
  sh -c 'exec pg_restore --clean --if-exists --no-owner --exit-on-error --single-transaction -U "$POSTGRES_USER" -d "$POSTGRES_DB"' < "$1"
docker compose --project-directory "$repository" exec -T postgres \
  sh -c 'exec psql --set=ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"' <<'SQL'
DO $$
BEGIN
  IF to_regclass('public.sessions') IS NOT NULL THEN
    EXECUTE 'DELETE FROM public.sessions';
  END IF;
END
$$;
SQL
echo "Restore completed. Restart API instances before accepting traffic."
