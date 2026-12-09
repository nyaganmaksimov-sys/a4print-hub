#!/usr/bin/env bash
# Read-only logical snapshot. No restore, no cloud settings changes.
set -euo pipefail
umask 077
if [[ $# != 2 || "$1" != "--snapshot" ]]; then
  echo 'Usage: PGSERVICE=a4-source bash backup-db.sh --snapshot /secure/backup-directory' >&2
  exit 2
fi
: "${PGSERVICE:?Configure a PostgreSQL service locally (do not put credentials in Git)}"
[[ "$2" = /* ]] || { echo 'Absolute backup path required' >&2; exit 2; }
for cmd in pg_dump pg_restore psql sha256sum mktemp realpath; do command -v "$cmd" >/dev/null; done
root="$(realpath -m "$2")"
repo="$(realpath "$(dirname "$0")/../..")"
case "$root/" in "$repo/"*) echo 'Backup must be outside repository' >&2; exit 2;; esac
mkdir -p "$root"
[[ -d "$root" && ! -L "$2" && "$(stat -c '%a' "$root")" = 700 ]] || { echo 'Backup directory must have mode 700' >&2; exit 2; }
unset PGPASSWORD
export PGCONNECT_TIMEOUT=15
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
tmp="$(mktemp -d "$root/.partial-$stamp-XXXXXX")"
trap 'rm -rf -- "$tmp"' EXIT
# Explicitly select the service, rather than relying on ambient database defaults.
conn="service=$PGSERVICE"
psql "$conn" -X -w -v ON_ERROR_STOP=1 -Atc 'show server_version' > "$tmp/server-version.txt"
pg_dump --version > "$tmp/pg-dump-version.txt"
pg_dump --dbname="$conn" --no-password --format=custom --lock-wait-timeout=5s --file="$tmp/database.dump"
pg_restore --list "$tmp/database.dump" > "$tmp/archive-contents.txt"
test -s "$tmp/database.dump"
test -s "$tmp/archive-contents.txt"
(
 cd "$tmp"
 sha256sum database.dump server-version.txt pg-dump-version.txt archive-contents.txt > SHA256SUMS
 sha256sum --check SHA256SUMS
)
dest="$root/snapshot-$stamp-${tmp##*-}"
mv -T -- "$tmp" "$dest"
trap - EXIT
printf 'Snapshot created: %s\n' "$dest"
echo 'Database archive only. Roles, Storage object bytes, secrets and platform configuration require separate protected backup. Restore not tested.'
