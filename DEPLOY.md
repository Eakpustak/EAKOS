# Deploying on an OCI VM (Docker)

## Before you start
1. VM: Ubuntu 22.04/24.04 (ARM Ampere A1 works; images are built natively).
2. DNS: create an **A record** for your domain pointing to the VM's public IP.
3. OCI Console: add **ingress rules for TCP 80 and 443** to the subnet's Security List (or NSG).

## Install
```bash
git clone <your-repo-url> eakos && cd eakos
./install.sh
```
It installs Docker if missing, writes `.env` with generated secrets, opens the VM firewall, builds, starts, and prints your admin login once.

## Update
```bash
./update.sh          # backup -> git pull -> rebuild -> migrate -> health check -> auto rollback
```
Database migrations run automatically on container start (`prisma migrate deploy`).

## Operations
| Task | Command |
|---|---|
| Logs | `docker compose logs -f app` |
| Status | `docker compose ps` |
| Manual backup | `docker compose exec -T db pg_dump -U eakos eakos \| gzip > backups/manual.sql.gz` |
| Restore | `./restore.sh backups/<db>.sql.gz [backups/documents-<stamp>.tar.gz]` |
| Restart | `docker compose restart app` |

Nightly backups land in `./backups` (newest 14 kept; `BACKUP_KEEP` in `.env` changes that). Each one is verified before it counts, and **Administration → Backups** shows whether last night's worked. Copy them off the VM (OCI Object Storage, rclone, etc.) — a backup on the same disk is not a disaster-recovery plan. Prove a dump loads with `./verify-restore.sh`. Full procedures, including losing the VM: `docs/RECOVERY.md`.

## Develop a new schema change
```bash
npx prisma migrate dev --name describe_change   # locally, commit prisma/migrations/*
git push   # then on the VM: ./update.sh
```

## Employee documents (private files)

Uploaded HR documents are stored in the `docdata` Docker volume (`/data/documents` in the app container), never in the web root. The nightly backup service also writes `backups/documents-*.tar.gz`. `./restore.sh backups/<db>.sql.gz backups/documents-<stamp>.tar.gz` restores the database and the documents together (use files from the same night). With only the database file it restores the database and warns that documents were not restored. It always saves the current database to `backups/pre-restore-<stamp>.sql.gz` first. See `docs/ROLLOUT.md` for the pre-launch checklist and rollback table.

## Email notifications (SMTP)

Every in-app notification is also emailed to the person it is for (one email per person when several arrive together). Turn it on by adding these to `.env` on the VM, then `docker compose up -d`:

```bash
SMTP_HOST=smtp.example.com
SMTP_PORT=587            # 587 = STARTTLS; use 465 together with SMTP_SECURE=true
SMTP_USER=postmaster@example.com
SMTP_PASS=app-password-here
SMTP_FROM="EAK PUSTAK <no-reply@example.com>"
```

Then sign in as an administrator, open **Administration → Email**, and press **Send test email**. The page also shows the queue, recent failures and a Retry button.

Notes
- Leave `SMTP_HOST` empty and nothing changes: notifications stay in the workspace.
- The password is only read from the environment; it is never stored in the database or shown in the UI.
- The password is refused over an unencrypted connection unless `SMTP_ALLOW_INSECURE_AUTH=true`.
- Emails carry a generic message and a link, never the task, leave request or document itself. A person can switch them off in **Account settings**.
- A failed send is retried 5 times (1, 2, 4, 8 minutes), then marked failed. Notifications older than a day are never emailed. Existing notifications at upgrade time are not emailed.
- Deliverability: send from a domain you control and add SPF and DKIM records for it at your DNS provider, or messages will land in spam.

## Meetings and Google Meet

1. In Google Cloud, create a project, enable the **Google Calendar API**, create a **service account** and download its JSON key.
2. In the Google Workspace Admin console: Security, API controls, **Domain-wide delegation**. Add the service account's client id with the scope `https://www.googleapis.com/auth/calendar.events`.
3. Pick (or create) a Workspace user such as `meetings@yourcompany.com`. Its calendar owns every event.
4. Put `GOOGLE_SERVICE_ACCOUNT_EMAIL` (`client_email`), `GOOGLE_PRIVATE_KEY` (`private_key`, on one line with `\n`) and `GOOGLE_CALENDAR_USER` in `.env`, then restart. The log shows `[meetings] Google Calendar on`.
5. Schedule a test meeting with your own and one outside address. Expect the Meet link on the meeting page within about a minute and an email from Google.

A personal @gmail.com account cannot do this. If Google refuses (permissions), the meeting stays in the portal, the organizer is notified and can press "Send to Google Calendar again" after the setup is fixed.
