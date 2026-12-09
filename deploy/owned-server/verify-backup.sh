#!/usr/bin/env bash
# Verify file integrity only. No connection to database.
set -euo pipefail
[[ $# = 1 ]] || { echo 'Usage: bash verify-backup.sh /secure/snapshot-directory' >&2; exit 2; }
cd "$1"
for f in SHA256SUMS database.dump server-version.txt pg-dump-version.txt archive-contents.txt; do
 [[ -f "$f" && ! -L "$f" ]] || { echo "Missing or unsafe file: $f" >&2; exit 1; }
done
# Restrict manifest to expected filenames; never follow arbitrary paths in a manifest.
for f in database.dump server-version.txt pg-dump-version.txt archive-contents.txt; do
 expected="$(awk -v f="$f" '$2==f && NF==2 {print $1}' SHA256SUMS)"
 [[ "$expected" =~ ^[a-f0-9]{64}$ ]] || { echo "Invalid checksum: $f" >&2; exit 1; }
 actual="$(sha256sum -- "$f" | cut -d' ' -f1)"
 [[ "$actual" = "$expected" ]] || { echo "Checksum mismatch: $f" >&2; exit 1; }
done
pg_restore --list database.dump >/dev/null
echo 'Archive and checksums verified. This is not a restore test.'
