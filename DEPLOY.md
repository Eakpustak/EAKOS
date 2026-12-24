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

## Sign-in security

- **Forgot password** sends a one-time link by email, so it needs the SMTP settings above and `APP_URL`. Without them the page tells people to ask an administrator for a temporary password.
- **Two-step sign-in** is optional; anyone can turn it on in Account settings. To require it, set `TWO_STEP_REQUIRED` in `.env` to `admins`, later to `heads` (administrators and department heads), then `docker compose up -d`. Whoever it covers can open only Account settings until they have set it up. Before switching it on, set it up for at least two administrators and check that each has saved their recovery codes, so one can help the other. Set it back to `off` to stop requiring it. The authenticator secret is encrypted with `GOOGLE_TOKEN_KEY` (or `NEXTAUTH_SECRET`). Do not change that key casually: everyone's codes stop working (recovery codes still work, and an administrator can turn two-step off for a person in Manage people).
- **Lockout:** 5 wrong passwords for one account in 15 minutes lock it for 15 minutes. The app reads the visitor's address from `X-Forwarded-For`, which Caddy sets.

## Meetings and Google Meet

One company Google account creates every meeting's calendar event and Meet link; Google emails the invitations. A free Gmail account is enough, no Workspace and no payment. Use a dedicated account such as `meetings.yourcompany@gmail.com`, not someone's personal one.

### Recommended: connect the account from inside the portal

1. Create the Gmail account. Go to https://console.cloud.google.com and create a project (e.g. `EAK-OS-Meetings`).
2. **APIs & Services, Library**: enable **Google Calendar API**.
3. **OAuth consent screen / Google Auth Platform**: user type **External**. Add the scope `https://www.googleapis.com/auth/calendar.events` (plus `openid` and `email`). Add the Gmail as a **Test user**.
4. **Publish the app** (to "In production"). Do not stay in Testing: in Testing mode Google expires the refresh token after 7 days. Publishing is not Google verification; for your own account you only see an "unverified app" warning once (Advanced, Go to app).
5. **Credentials, Create credentials, OAuth client ID, Web application**. Under *Authorized redirect URIs* add exactly these two: `https://YOUR-DOMAIN/api/google/callback` (company calendar connect) and `https://YOUR-DOMAIN/api/google/signin-callback` (employees' Sign in with Google). Under *Authorized JavaScript origins* add `https://YOUR-DOMAIN`. Copy the client id and secret.
6. In `.env` on the server set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and `APP_URL=https://YOUR-DOMAIN`, then `docker compose up -d`.
7. Sign in to the portal as an administrator, open **Admin, Google Calendar**, press **Connect Google account**, sign in with the dedicated Gmail and allow calendar access. The page shows "Connected".
8. Schedule a test meeting with your own and one outside address. Expect the Meet link on the meeting page within about a minute.

How it is protected: the client secret stays in the server environment; the refresh token is stored AES-256-GCM encrypted in the database (key from `GOOGLE_TOKEN_KEY`, or `NEXTAUTH_SECRET`) and never sent to a browser. The sign-in uses a one-time `state` and PKCE and only works for the administrator who started it. Connecting, failing and disconnecting are in the audit log.

If Google refuses the saved token (`invalid_grant`: revoked, or expired in Testing mode) the page shows "Needs reconnecting" and meetings wait; press **Reconnect**, then **Send waiting meetings to Google**. Meetings made while nothing is connected are saved in the portal and sent once you connect.

Free-account limits still apply: Google Meet's own limits for free accounts (for example meeting length and size) and Gmail's daily invitation quota.

### Fallbacks

- **Pasted refresh token** (no portal connect): get one from https://developers.google.com/oauthplayground using your own OAuth credentials and the calendar scope, then set `GOOGLE_REFRESH_TOKEN` and `GOOGLE_ACCOUNT_EMAIL`. A portal connection wins if both exist.
- **Google Workspace**: a service account with domain-wide delegation (scope `https://www.googleapis.com/auth/calendar.events`), with `GOOGLE_SERVICE_ACCOUNT_EMAIL`, `GOOGLE_PRIVATE_KEY` (one line, `\n` for newlines) and `GOOGLE_CALENDAR_USER`. Not possible with a personal Gmail.

If Google refuses a meeting for another reason, it stays in the portal, the organizer is notified and can press "Send to Google Calendar again".

## Releasing to production

Merging to `main` runs the tests and deploys nothing. To release:

1. GitHub, **Actions**, **Build and Deploy EAKOS**, **Run workflow**, branch `main`. From a terminal: `gh workflow run deploy.yml --ref main`.
2. It releases everything merged so far. It runs the checks, builds the image, deploys it and waits for the health check; an unhealthy image is rolled back.
3. Look for `Deployed <commit>` at the end of the log.

Anyone with write access to the repository can start it. To limit that, a repository admin can add an environment with required reviewers and set `environment:` on the deploy job.

## Discord account linking (optional)

People can link their Discord account in Account settings. It is off until all four settings below are filled in. Try it with a separate test server first.

1. At discord.com/developers/applications, create an application. Note its **Application ID**.
2. **OAuth2**: add the redirect `https://<your address>/api/discord/link/callback`, exactly. Create a **client secret**.
3. **Bot**: create a **token**. Leave all three privileged intents off.
4. Invite the bot with the scopes `bot` and `applications.commands`. Linking needs no bot permissions; never give it Administrator.
5. In Discord, turn on Developer Mode, right-click the server and copy its **server ID**.
6. Put them in the server's `.env` (never in chat, email or git), then restart the app:

   ```
   DISCORD_APPLICATION_ID=
   DISCORD_CLIENT_SECRET=
   DISCORD_BOT_TOKEN=
   DISCORD_GUILD_ID=
   DISCORD_JOB=off
   ```

7. Link your own account and check it works. Then set `DISCORD_JOB=on` and restart: people who linked get their notifications as direct messages. `DISCORD_JOB=off` stops the messages at once after a restart and keeps the links.

8. Commands and buttons: put the app's **Public Key** in `DISCORD_PUBLIC_KEY` and restart. Then, on the app's **General Information** page, set the **Interactions Endpoint URL** to `https://<your address>/api/discord/interactions`. Discord checks it at once and refuses to save if it does not answer correctly.

To switch it off, empty any of them and restart. Existing links stay and can still be removed. If a secret leaks, reset it on the Discord page and update `.env`.
