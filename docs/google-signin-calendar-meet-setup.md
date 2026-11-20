# Google Sign-In + company Google Calendar / Meet: setup

Two separate things share one Google OAuth client:

1. **Company calendar** (Admin, Google Calendar): one dedicated EAK PUSTAK Google account owns every meeting. Scope `calendar.events` (+ `openid email` to show which account).
2. **Sign in with Google** (employees): identity only, scope `openid email`. Never grants calendar access.

Replace `YOUR-DOMAIN` with the domain in `DOMAIN` in your `.env`.

## 1. Google Cloud project
Create a project (e.g. `EAK-OS`). Use the dedicated company Google account to own it.

## 2. Enable the API
APIs & Services, Library, **Google Calendar API**, Enable.

## 3. Consent screen (Google Auth Platform)
User type **External** (a free Gmail has no organization). App name EAK PUSTAK Workspace, support email, logo optional.
Branding: home page `https://YOUR-DOMAIN`, authorized domain `YOUR-DOMAIN`'s registrable domain.
Scopes: `openid`, `email`, `https://www.googleapis.com/auth/calendar.events`.

## 4. OAuth client
Credentials, Create credentials, OAuth client ID, **Web application**.
- Authorized JavaScript origins: `https://YOUR-DOMAIN`
- Authorized redirect URIs (both, exact):
  - `https://YOUR-DOMAIN/api/google/callback`
  - `https://YOUR-DOMAIN/api/google/signin-callback`

## 5. Scopes and why
| Scope | Why |
|---|---|
| `openid`, `email` | Show which Google account is connected; identify an employee on Sign in with Google |
| `calendar.events` | Create, change and cancel events (with Meet) on the company calendar. Narrowest scope that can do it; no read access to other calendars, no Gmail, no Drive |

## 6. Verification and the 7-day trap
- **Testing mode expires refresh tokens after 7 days.** Press **Publish app**. Publishing is not verification.
- `calendar.events` is a *sensitive* scope. An unverified published app works, shows an "unverified app" warning, and is capped at **100 users**. Here only the one company account grants calendar access, so the cap is not a problem for meetings. Sign in with Google uses non-sensitive scopes and shows no warning.
- If you later want to remove the warning: Google Auth Platform, Verification Center, submit the app with a privacy-policy page on your domain and a short screencast of the connect flow.

## 7. Environment (`.env`)
```
DOMAIN=YOUR-DOMAIN
APP_URL=https://YOUR-DOMAIN
NEXTAUTH_SECRET=<long random>
GOOGLE_CLIENT_ID=...
GOOGLE_CLIENT_SECRET=...
GOOGLE_TOKEN_KEY=<optional separate key for token encryption>
```
Never commit these. Then `docker compose up -d`. Migrations (`20261227...`, `20261228...`) are additive only (new tables and nullable columns).

## 8. Connect the company account
Sign in as administrator, Admin, Google Calendar, **Connect Google account**, sign in with the EAK PUSTAK Google account, allow.

## 9. Link employees to Google sign-in
Each person signs in with their password once, opens Account settings, **Link Google account**. From then on the sign-in page's **Continue with Google** works for them. Unlinking is in the same place. Nobody is linked or created automatically.

## 10. Production smoke test (real accounts: do this, mocks are not proof)
1. As employee A, schedule a meeting inviting employee B and an outside Gmail address.
2. Within about a minute the meeting page shows a Meet link. It says **Meeting owner: EAK PUSTAK** with the company Google email, and **Created by: A**.
3. Open the company account's Google Calendar: the event is there, organizer is the company account.
4. B and the outside address received a Google invitation email.
5. Change the time: the same Google event moves (no second event), guests get an update email.
6. Remove the outside guest, add another: Google updates attendees.
7. As an administrator who is not A, open `/meetings?all=1`, change and cancel the meeting: allowed. As a normal colleague, change is refused.
8. Cancel: guests get a cancellation, the event disappears from the company calendar.
9. Meeting History shows who did each step. Admin, Audit log shows the `meeting.*` rows.
10. Sign-in: link Google for yourself, sign out, **Continue with Google** signs you in. An unlinked Google account is refused with a clear message.

## 11. Revoke and reconnect
Admin, Google Calendar, **Disconnect** (revokes the token at Google) or revoke at myaccount.google.com/permissions. The page then shows "Needs reconnecting"; press Reconnect, then **Send waiting meetings to Google**.

## 12. Troubleshooting
| Symptom | Cause / fix |
|---|---|
| `redirect_uri_mismatch` | The redirect URI in Google Cloud differs from `APP_URL` + `/api/google/callback` or `/api/google/signin-callback`. Must match exactly, https |
| `invalid_grant` on the calendar | Token revoked, or app still in Testing (7 days). Publish, reconnect |
| "Google did not give a refresh token" | Remove EAK OS at myaccount.google.com/permissions, connect again |
| `access_denied` / app not allowed | Account not a test user while in Testing, or consent declined |
| Meeting stays "waiting for the Meet link" | Google makes the room asynchronously; retries run for several minutes, then "Send to Google Calendar again" |
| 403 `Calendar usage limits` / 429 | Google quota; the job backs off and retries automatically |
| Sign-in says "not linked" | The person has not linked Google in Account settings yet |
| Sign-in says "link expired" | The one-time ticket lives 60 seconds; try again |
