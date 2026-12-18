#!/usr/bin/env sh
# Logical backup of the game database into ../backups (private, not served). Keeps the last 14 files.
# usage: DATABASE_URL=postgres://... scripts/backup.sh
set -eu
: "${DATABASE_URL:?DATABASE_URL is required}"
dir="$(dirname "$0")/../../backups"
mkdir -p "$dir"
out="$dir/yankeeclaw-$(date -u +%Y%m%dT%H%M%SZ).sql.gz"
pg_dump --no-owner --no-privileges "$DATABASE_URL" | gzip -9 > "$out"
chmod 600 "$out"
ls -1t "$dir"/yankeeclaw-*.sql.gz | tail -n +15 | xargs -r rm --
echo "backup written: $out"
