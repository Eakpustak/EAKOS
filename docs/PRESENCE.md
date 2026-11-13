# Presence tracking (slice 7.2)

Added because the team works remotely and the company wants to see when people are online, when they last signed in, and whether they are active or away. Rules live in `lib/presence.ts`; this note is for people.

## What is recorded

While the portal is open in a browser tab, it sends one word every 30 seconds: `active` (tab visible and the mouse, keyboard, touch or scroll was used in the last 5 minutes) or `away`. The server credits the time between two beats to that state. From that the portal shows:

- **Status now**: Active, Away, or Offline (no beat in the last 90 seconds).
- **Last seen** and **last sign-in** (and how many sign-ins were recorded since this feature started).
- **Each day**: first seen, last seen, active time, away time, active share, and a 7-day average of active time.
- **On leave** is marked from approved leave, so an absence is not misread.

## What is NOT recorded, and cannot be

Keystrokes or what was typed, screen contents or screenshots, page text, window titles, other tabs or apps, location. The browser code sends the single word above and reads no content (a test pins this).

## What it cannot know

Anything outside this portal. Someone coding, on a call, or working in another tool shows as Away or Offline. Time with the laptop closed or the browser shut is never counted. Weekends and public holidays are not marked (only approved leave is). These figures are a reason to start a conversation, not proof of work or of its absence.

## Who can see what (UNCONFIRMED: decided by me, easy to change in `lib/presence.ts`)

| Person | Sees |
|---|---|
| Any employee | Their own page: exactly what is kept about them, plus a notice saying so |
| Head of any department | The people in the departments they lead |
| Head of Human Resources, head of Management | Everyone |
| Administrator role alone | Nothing of anyone else's (RULES 2.7); only their own page |

Opening someone else's page, or the team list, is written to the audit log (once per 10 minutes per person, so refreshing does not flood it). A forbidden attempt is logged as denied.

## How it works

- `PresenceBeat` (`lib/presence-client.tsx`) is mounted in the shell, so it runs on every signed-in page.
- `POST /api/presence`: signed-in people only, about themselves only (the person comes from the session), same-origin only, body capped at 200 bytes. A deactivated person, or a sign-in older than the last password change, records nothing.
- A beat sooner than 20 seconds after the last is ignored (two tabs); more than 90 seconds of silence credits nothing. Two tabs cannot double count: only one beat can advance `lastSeenAt` from a given value.
- Last sign-in is written after a successful, audited password sign-in; a failure there never blocks the sign-in.
- Tables `PresenceStatus` (one row per person) and `PresenceDay` (one row per person per day), migration `20261226000000_presence`, with CHECKs. Days are calendar days in `APP_TZ` (default Asia/Kolkata).
- Day rows older than 180 days are deleted when the person's first beat of a new day arrives.
- Pages: `/presence` (team, with day and department filters, refreshes every minute), `/presence/people/<id>` (14 days and last 10 sign-ins). Sidebar: People group, "Team activity" or "My activity".

## Tell your staff

Employees should be told in writing that this exists, what it records, and who can see it. The portal tells each person on their own activity page, but a written notice (and, depending on where you operate, legal advice on employee monitoring and data-protection duties) is your responsibility, not something the software can supply.

## Not built

Screenshots, keystroke or app tracking (deliberately never), idle detection outside the portal, per-department working hours or shifts, alerts for "offline too long", weekends and public holidays marked automatically, CSV export, a desktop agent. Say which you want; the first useful one is probably working hours per person, so "late" and "left early" mean something.
