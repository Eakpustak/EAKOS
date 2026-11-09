# Backup and recovery runbook
## EAK PUSTAK Workspace

Written for the person on call at 2 a.m. Everything here is a command on the server (the OCI VM) unless it says "page".
Status: **written, not yet drilled.** Section 6 must be done once on a real machine before this document is trusted.

## 1. What is protected, and what is not

| Protected (nightly) | Where | Not protected |
|---|---|---|
| The whole PostgreSQL database (`nightly-<UTC stamp>.sql.gz`) | `./backups` on the VM | `.env` (passwords, `NEXTAUTH_SECRET`, SMTP, webhook secrets) |
| Employee-document files (`documents-<UTC stamp>.tar.gz`) | `./backups` on the VM | Caddy's certificates (re-issued automatically) |
| | | Anything outside the two items on the left |

The worst case data loss is about one day: whatever happened since the last good night. Nightly files on the same disk do not
survive losing the disk: see section 4.

## 2. How the nightly backup works (`scripts/backup.sh`)

1. Dumps the database to a temporary file. A failed dump leaves nothing behind (the old `pg_dump | gzip` loop could store an empty file and count it as a backup).
2. Accepts the dump only if it is at least 200 bytes, ends with PostgreSQL's "dump complete" line, and passes `gzip -t`. Then it is renamed into place.
3. Archives the document folder and reads the archive back (`tar tzf`) before accepting it.
4. Deletes older files only after a **new verified** file exists, keeping the newest `BACKUP_KEEP` of each kind (default 14; set in `.env`, then `docker compose up -d`). A failing night never deletes good backups.
5. Writes `backups/status.json` (fixed error codes and file names only).

**Check it every morning, or after any alert:** page **Administration, Backups** (`/admin/backups`). It says "verified and recent" or lists what is wrong.
It reports; it never starts, deletes or restores anything. Command line: `docker compose logs --tail 30 backup`.

If a backup fails: read the error on the page, run `docker compose logs backup`, fix the cause (disk full: `df -h`; database down: `docker compose ps`), then
run one backup by hand: `docker compose restart backup` (it runs immediately on start).

## 3. Health checks and errors

- `GET /api/health` checks that the application can reach the database. Docker uses it as the container health check; `./update.sh` rolls back when it fails. Point Uptime Kuma at it (an HTTP monitor) so a person is told.
- There is no separate error-tracking service. Errors are in `docker compose logs -f app`. Docker keeps these on the VM only; they are not backed up.
- A stale or failing backup is **shown on the Backups page, not pushed to anyone**. Nobody is emailed. Someone has to look (section 2), or add an Uptime Kuma push monitor.

## 4. Copies off the server (not automated)

Copy `backups/` somewhere that is not this VM (OCI Object Storage, another host, `rclone`). Example, once `rclone config` has a remote called `offsite`:

```bash
rclone copy ./backups offsite:eakos-backups --include "nightly-*" --include "documents-*" --max-age 3d
```

Run it from the VM's cron after the nightly job. Nothing in this repository does it for you.

## 5. Restoring

**Use a database file and a documents archive from the same night.** The database records which files should exist.

### A. Bad data or a bad release, VM still fine
```bash
ls -1t backups | head                       # pick the files
./restore.sh backups/nightly-<stamp>.sql.gz backups/documents-<stamp>.tar.gz
```
It checks both files first, saves the current database to `backups/pre-restore-<stamp>.sql.gz`, stops the app, replaces the database and the documents, starts the app.
Then: `docker compose ps` (app becomes healthy), sign in, open one employee document.

### B. The VM is lost
1. New VM, DNS, firewall: follow `DEPLOY.md` ("Before you start", "Install"). Use your saved copy of `.env` if you have one: put it in the repository folder **before** running `./install.sh` (it keeps an existing `.env`).
2. Copy your off-server `backups/` files into `./backups` on the new VM.
3. `./restore.sh backups/nightly-<stamp>.sql.gz backups/documents-<stamp>.tar.gz`.
4. If `.env` was lost: a new one was generated. People are signed out (new `NEXTAUTH_SECRET`), SMTP settings must be entered again, and the Uptime Kuma and GitHub webhook secrets must be copied from the new `.env` into those tools. Everything else comes back from the database.

### Recovery time
Not measured yet. After the drill in section 6, write the real figure here: **__ minutes from "VM lost" to "people can sign in"**.

## 6. Proving it works

| How often | What | Command |
|---|---|---|
| Monthly, and after upgrading PostgreSQL | Load the newest dump into a scratch database, check it holds data, drop it. Does not touch the live database. | `./verify-restore.sh` (or `./verify-restore.sh backups/<file>`) |
| Once before launch, then yearly | Full drill on a second machine: install, restore both files, sign in, open a document, note the time taken | section 5B |

`verify-restore.sh` prints PASS or FAIL and exits 0 or 1. It briefly uses extra database space on the VM. It does **not** check the documents archive beyond what the nightly job already did, and it cannot prove the VM-lost path: only the drill does.

## 7. Housekeeping

- `pre-update-*.sql.gz` (made by `./update.sh`) and `pre-restore-*.sql.gz` (made by `./restore.sh`) are **never deleted automatically**. Remove old ones by hand.
- `backups/status.json` is rewritten every night. Do not edit it; the page ignores a file that does not match its exact shape.

## 8. Known limits

- No alerting (sections 3 and 4). No encryption of backup files at rest: they contain HR documents and personal data, so protect the VM disk and any off-server copy.
- No point-in-time recovery: you can only go back to a night.
- Time is UTC in file names; the Backups page shows ages ("5 hours ago"), not clock times.
