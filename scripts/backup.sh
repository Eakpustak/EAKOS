#!/bin/sh
# One backup run: database dump + employee-document archive, each VERIFIED before it counts.
# Runs inside the `backup` compose service (postgres:16-alpine, busybox sh); can also be run by hand.
#
# Why this exists (MEMORY 58): the old loop ran `pg_dump | gzip > file`. When pg_dump failed the pipeline
# still succeeded (gzip's exit code), leaving a tiny valid .gz that counted toward the 14 kept files and
# pushed real backups out. Here a file only gets its final name after it passes the checks below, and
# old files are pruned only after a NEW verified file exists, so a failing night can never delete good ones.
#
# Env (all optional): BACKUP_DIR=/backups DOCS_DIR=/documents DB_HOST=db DB_USER=eakos DB_NAME=eakos
#   BACKUP_KEEP=14 MIN_DB_BYTES=200   PGPASSWORD must be set for pg_dump.
# Writes $BACKUP_DIR/status.json (read by Administration -> Backups). It holds fixed error codes and file
# names only: never a password, host, query output or error text.
# Exit status: 0 only when both parts verified.

BACKUP_DIR="${BACKUP_DIR:-/backups}"
DOCS_DIR="${DOCS_DIR:-/documents}"
DB_HOST="${DB_HOST:-db}"
DB_USER="${DB_USER:-eakos}"
DB_NAME="${DB_NAME:-eakos}"
KEEP="${BACKUP_KEEP:-14}"
MIN_DB_BYTES="${MIN_DB_BYTES:-200}"

case "$KEEP" in ''|*[!0-9]*) KEEP=14 ;; esac
[ "$KEEP" -ge 1 ] || KEEP=14

mkdir -p "$BACKUP_DIR" || { echo "backup: cannot create $BACKUP_DIR"; exit 1; }
STAMP=$(date -u +%Y%m%d-%H%M%S)
NOW=$(date -u +%Y-%m-%dT%H:%M:%SZ)

DB_FINAL="$BACKUP_DIR/nightly-$STAMP.sql.gz"
DOC_FINAL="$BACKUP_DIR/documents-$STAMP.tar.gz"
DB_TMP="$BACKUP_DIR/.tmp-nightly-$STAMP.sql"
DOC_TMP="$BACKUP_DIR/.tmp-documents-$STAMP.tar.gz"
rm -f "$BACKUP_DIR"/.tmp-nightly-* "$BACKUP_DIR"/.tmp-documents-* 2>/dev/null

DB_OK=false; DB_ERR=null; DB_FILE=null; DB_BYTES=0
DOC_OK=false; DOC_ERR=null; DOC_FILE=null; DOC_BYTES=0

size_of() { wc -c < "$1" | tr -d ' '; }

# ---- database ----
db_fail() { DB_ERR="\"$1\""; rm -f "$DB_TMP" "$DB_TMP.gz"; echo "backup: database FAILED ($1)"; }
if ! pg_dump -h "$DB_HOST" -U "$DB_USER" -f "$DB_TMP" "$DB_NAME" 2>/dev/null; then
  db_fail dump_failed
elif [ "$(size_of "$DB_TMP")" -lt "$MIN_DB_BYTES" ]; then
  db_fail too_small
elif ! tail -n 5 "$DB_TMP" | grep -q "PostgreSQL database dump complete"; then
  db_fail incomplete
elif ! gzip -f "$DB_TMP"; then
  db_fail gzip_failed
elif ! gzip -t "$DB_TMP.gz"; then
  db_fail gzip_failed
elif ! mv "$DB_TMP.gz" "$DB_FINAL"; then
  db_fail move_failed
else
  DB_OK=true; DB_FILE="\"nightly-$STAMP.sql.gz\""; DB_BYTES=$(size_of "$DB_FINAL")
  echo "backup ok: $DB_FINAL"
fi

# ---- documents ----
doc_fail() { DOC_ERR="\"$1\""; rm -f "$DOC_TMP"; echo "backup: documents FAILED ($1)"; }
if [ ! -d "$DOCS_DIR" ]; then
  doc_fail no_documents_dir
elif ! tar czf "$DOC_TMP" -C "$DOCS_DIR" . 2>/dev/null; then
  doc_fail tar_failed
elif ! tar tzf "$DOC_TMP" >/dev/null 2>&1; then
  doc_fail unreadable
elif ! mv "$DOC_TMP" "$DOC_FINAL"; then
  doc_fail move_failed
else
  DOC_OK=true; DOC_FILE="\"documents-$STAMP.tar.gz\""; DOC_BYTES=$(size_of "$DOC_FINAL")
  echo "documents backup ok: $DOC_FINAL"
fi

# ---- retention: only a verified new file may push an old one out ----
prune() { # $1 glob prefix, $2 suffix
  ls -1t "$BACKUP_DIR"/$1*$2 2>/dev/null | tail -n +"$((KEEP + 1))" | while IFS= read -r f; do rm -f "$f"; done
}
[ "$DB_OK" = true ] && prune nightly- .sql.gz
[ "$DOC_OK" = true ] && prune documents- .tar.gz

# ---- status for the admin page: newest verified file per part, by modification time ----
newest() { ls -1t "$BACKUP_DIR"/$1*$2 2>/dev/null | head -n 1; }
count_of() { ls -1 "$BACKUP_DIR"/$1*$2 2>/dev/null | wc -l | tr -d ' '; }
mtime_of() { stat -c %Y "$1" 2>/dev/null || echo 0; }

N_DB=$(newest nightly- .sql.gz); N_DOC=$(newest documents- .tar.gz)
LAST_DB=0; LAST_DB_FILE=null; LAST_DOC=0; LAST_DOC_FILE=null
if [ -n "$N_DB" ]; then LAST_DB=$(mtime_of "$N_DB"); LAST_DB_FILE="\"$(basename "$N_DB")\""; fi
if [ -n "$N_DOC" ]; then LAST_DOC=$(mtime_of "$N_DOC"); LAST_DOC_FILE="\"$(basename "$N_DOC")\""; fi

STATUS="$BACKUP_DIR/status.json"
cat > "$STATUS.tmp" <<JSON
{"version":1,"runAt":"$NOW","keep":$KEEP,
 "database":{"ok":$DB_OK,"error":$DB_ERR,"file":$DB_FILE,"bytes":$DB_BYTES,"lastGoodAt":$LAST_DB,"lastGoodFile":$LAST_DB_FILE,"kept":$(count_of nightly- .sql.gz)},
 "documents":{"ok":$DOC_OK,"error":$DOC_ERR,"file":$DOC_FILE,"bytes":$DOC_BYTES,"lastGoodAt":$LAST_DOC,"lastGoodFile":$LAST_DOC_FILE,"kept":$(count_of documents- .tar.gz)}}
JSON
chmod 644 "$STATUS.tmp" 2>/dev/null
mv "$STATUS.tmp" "$STATUS"

[ "$DB_OK" = true ] && [ "$DOC_OK" = true ]
