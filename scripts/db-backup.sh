#!/bin/sh
# Usage: scripts/db-backup.sh /secure/path/cyferion.dump
set -eu
if [ "$#" -ne 1 ]; then
  echo "Usage: $0 OUTPUT.dump" >&2
  exit 2
fi
destination=$1
if [ -e "$destination" ]; then
  echo "Refusing to overwrite an existing backup: $destination" >&2
  exit 1
fi
repository=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)
umask 077
temporary=$(mktemp "${destination}.tmp.XXXXXX")
trap 'rm -f -- "$temporary"' EXIT HUP INT TERM
docker compose --project-directory "$repository" exec -T postgres \
  sh -c 'exec pg_dump --format=custom --no-owner -U "$POSTGRES_USER" -d "$POSTGRES_DB"' > "$temporary"
# A hard link fails rather than overwriting if the destination appeared meanwhile.
ln -- "$temporary" "$destination"
echo "Backup written to $destination (contains private application data)."
