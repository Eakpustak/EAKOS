#!/usr/bin/env bash
# Usage: ./verify-restore.sh [backups/<db>.sql.gz]      (default: the newest backups/nightly-*.sql.gz)
# Proves a database backup can actually be loaded, WITHOUT touching the live database: it loads the dump into a
# scratch database ("eakos_verify_<pid>") inside the running db container, checks that the data looks real,
# prints PASS or FAIL, and always drops the scratch database again. Exit status 0 = PASS.
# It does not check the employee-documents archive (use `tar tzf` for that) and does not replace a real
# restore drill on another machine (docs/RECOVERY.md). Run it at least monthly and after upgrading PostgreSQL.
set -euo pipefail
cd "$(dirname "$0")"
DB="${1:-$(ls -1t backups/nightly-*.sql.gz 2>/dev/null | head -n 1 || true)}"
[ -n "$DB" ] && [ -f "$DB" ] || { echo "No database backup found. Usage: $0 backups/<db>.sql.gz"; exit 1; }
gzip -t "$DB" || { echo "FAIL: $DB is not a valid gzip file."; exit 1; }

DC="docker compose"; docker info >/dev/null 2>&1 || DC="sudo docker compose"
SCRATCH="eakos_verify_$$"
psql_admin() { $DC exec -T db psql -v ON_ERROR_STOP=1 -q -U eakos -d postgres "$@"; }
psql_scratch() { $DC exec -T db psql -v ON_ERROR_STOP=1 -q -tA -U eakos -d "$SCRATCH" "$@"; }
cleanup() { $DC exec -T db psql -q -U eakos -d postgres -c "DROP DATABASE IF EXISTS \"$SCRATCH\" WITH (FORCE);" >/dev/null 2>&1 || true; }
trap cleanup EXIT

echo "Loading $DB into scratch database $SCRATCH (the live database is not touched)..."
psql_admin -c "CREATE DATABASE \"$SCRATCH\";" >/dev/null
if ! gunzip -c "$DB" | $DC exec -T db psql -v ON_ERROR_STOP=1 -q -U eakos -d "$SCRATCH" >/dev/null; then
  echo "FAIL: the dump could not be loaded. This backup is NOT usable."; exit 1
fi

num() { psql_scratch -c "$1" | tr -d '[:space:]'; }
TABLES=$(num "SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE';")
MIGS=$(num "SELECT count(*) FROM \"_prisma_migrations\" WHERE finished_at IS NOT NULL;")
USERS=$(num "SELECT count(*) FROM \"User\";")
ADMINS=$(num "SELECT count(*) FROM \"User\" WHERE \"systemRole\"='ADMIN' AND status='ACTIVE';")
echo "Restored copy: $TABLES tables, $MIGS applied migrations, $USERS users ($ADMINS active administrators)."

fail=0
[ "${TABLES:-0}" -ge 10 ] || { echo "FAIL: too few tables."; fail=1; }
[ "${MIGS:-0}" -ge 1 ]   || { echo "FAIL: no applied migrations recorded."; fail=1; }
[ "${USERS:-0}" -ge 1 ]  || { echo "FAIL: no users."; fail=1; }
[ "${ADMINS:-0}" -ge 1 ] || { echo "FAIL: no active administrator, so nobody could sign in to fix things."; fail=1; }
if [ "$fail" -eq 0 ]; then echo "PASS: $DB loads cleanly and contains data."; else exit 1; fi
