# Google integration audit (slice 6.3)

Architecture decision (owner): **company-owned meetings.** One dedicated EAK PUSTAK Google account is the real Google Calendar organizer of every
meeting. Employees sign in to EAK OS as themselves. There is no per-employee Calendar OAuth. Google Sign-In is separate and identity-only.

## What already existed (slices 6.1 and 6.2)
| Requirement | Where | State |
|---|---|---|
| One company Google account creates every event and Meet link | `lib/google-calendar.ts`, `lib/meeting-sync-server.ts`, `app/api/google/connect|callback`, `app/admin/google` | Done. Refresh token encrypted (`lib/secret-box.ts`), OAuth state + PKCE |
| Invites, reschedule, attendee changes, cancel through the company account | `syncEvent` (`sendUpdates=all`, PATCH existing event, DELETE) | Done. Fixed event id from the meeting id: no duplicates |
| Meet link generated asynchronously | `syncEvent` reads the event again, then retries with back-off | Done |
| Retries, idempotency, failure visible | `MAX_SYNC_ATTEMPTS`, `syncStatus`, "Send to Google Calendar again" | Done |
| Creator recorded | `Meeting.organizerId` = the EAK OS person who created it (it is the *creator*, not the Google organizer). Column name kept: renaming a production column is risk with no benefit | Done, now labelled correctly |
| Audit history | `AuditEvent` (`meeting.schedule/update/cancel/...`) and `MeetingEvent` (per-meeting history) | Done |

## Gaps found, fixed in this slice
1. **Google organizer email was not stored** and the page called the creator "Organiser", which implied the employee owns the event.
   Now `Meeting.googleOrganizerEmail` stores what *Google itself* reports (`event.organizer.email`); the page shows **Meeting owner: EAK PUSTAK** and **Created by: <name>**.
2. **Administrators could not manage other people's meetings.** `canManageMeeting` is now creator **or** system ADMIN (server-side, every action). `/meetings?all=1` lists all company meetings for admins only.
3. **An admin edit would have replaced the creator** in the participant list with the admin. Edits are now built around the meeting's creator, never the editor.
4. **Audit detail.** Reschedules record from and to times; admin actions are marked `onBehalfOfCreator`; the history shows who acted; a `calendar_created` entry records the owning Google account.
5. **docker-compose did not pass any `GOOGLE_*` or `MEETING_*` variables** into the container. Fixed (slice 6.2).

## New: Sign in with Google
Authentication only (`openid email`). No calendar scope, no offline access. See `docs/google-signin-calendar-meet-setup.md`.
Decisions: matched by Google `sub`, never by email; no automatic linking; no self-registration (an administrator creates people); ID token verified (RS256 signature against Google keys, issuer, audience, expiry, nonce, verified email); callback hands over a 60-second single-use ticket (hash stored) that the existing NextAuth session machinery redeems, so password sign-in, session length, password-change invalidation and deactivation checks are unchanged.

## Not changed on purpose
- No `organizationId`: EAK OS is a single-company app.
- Meeting notifications, My Work and deal links are unchanged.

## Known limits
- Rate limiting is not implemented for the OAuth routes; they are gated by a signed state cookie and Google's own limits. Put a limit on `/api/google/*` at Caddy if exposed to the internet.
- Attendee RSVP is recorded in EAK OS by colleagues themselves; responses made in Google Calendar by outside guests are not read back.
