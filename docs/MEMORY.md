# Project Memory
## EAK PUSTAK Workspace

> This file is the compact handoff note for future development sessions. Keep it factual, current and concise.

- Last updated: 2026-11-11 (latest: section 81, V3 slice 4.4 reassignment; before that section 80, V3 slice 4.3 blockers; before that section 79, slice 4.2 escalation job; before that section 77, V3 slice 3.3 sidebar and deal search; before that section 76, slice 3.2 role-aware home; before that section 68, V3 slice 1.3 central workflow service; before that slices 1.1 and 1.2 in section 67; before that section 66, offboarding, Applications, Service status; before that 64, V2 4.1/4.2 server-side PDF for sales invoices and quotations)
- Status: Phase 3 (handovers) written and partially verified (see section 14); Phase 1 scaffolded, Phase 2 (tasks) written, UI redesigned per DESIGN.md, Phase 2 known gaps closed (admin silent failures, form-input preservation, creator-only edit); NOTHING build-verified against a real toolchain/database yet (see sections 10, 12, 13).
- Current milestone: Phase 9 start (restore of documents, rollout doc, section 35) on top of Phase 8 slice 4 (technical SOPs via the hub, section 34, completes Phase 8 as written) on top of slice 3 (releases, section 33) on top of slice 2 (incidents, section 32) on top of slice 1 (technical assets, section 31) on top of Phase 7 slice 6 (renewals, section 30; completes Phase 7 as written) on top of slice 5 (invoice/quotation register, section 29) on top of slice 4 (service requests, section 28) on top of slice 3 (purchase requests, section 27) on top of slice 2 (vendor register, section 26) on top of slice 1 (expenses, section 25) on top of Phase 6 (complete as written; slice 5 restricted document register, section 24) on top of slice 4 (HR checklist widget, section 23) on top of slice 3 (onboarding/offboarding checklists, section 22) written on top of Phase 5 (complete as written, section 21), account settings (section 21) and Phase 6 slices 1-2 (sections 19-20). NOTHING has run against a live Prisma engine or database; build, apply migrations and click through before adding more.

## 1. Product identity

- Product name: EAK PUSTAK Workspace.
- Purpose: internal company portal for department workspaces, employee operations, task coordination, cross-team handovers and a lightweight company CMS.
- Product model: one login, one application, multiple department-specific workspaces.
- Architecture direction: modular monolith, one PostgreSQL database where appropriate; validate against existing stack before committing.
- Initial departments: Management, Technology, Human Resources, Sales & Marketing, Operations, Finance & Administration.

## 2. Confirmed product direction from planning

- Departments need different tools and permissions, not merely different dashboard widgets.
- Employees may have a primary department and participate in cross-department projects.
- GitHub should be linked/integrated rather than recreated.
- HR documents and sensitive personal data must have restricted access.
- Management receives company-level operational visibility, not automatic access to all private HR records.
- Handover acknowledgement is a critical workflow: named receiver, deadline, explicit acceptance/clarification/rejection and activity history.
- V1 should prioritize identity, departments, dashboard, employee directory, tasks, handovers, notifications and company hub.
- CRM/projects and HR essentials follow; finance and advanced technical operations are later.
- Full accounting and GST filing are out of V1.

## 3. Key incident the product should prevent

A meeting was missed because an intern messaged the sales head instead of calling/ensuring acknowledgement. The product should make ownership, assignment, acknowledgement and escalation visible. Do not assume that sending a message equals acknowledgement or that a meeting invite was seen.

## 4. Current specification files

- `README.md`
- `docs/PRD.md`
- `docs/ARCHITECTURE.md`
- `docs/RULES.md`
- `docs/DESIGN.md`
- `docs/PHASES.md`
- `docs/WORKFLOWS.md`

## 5. Assumptions — not yet verified

- PostgreSQL is the intended database, but existing infrastructure may dictate otherwise.
- The frontend may use React/TypeScript, but the repository must be inspected first.
- Authentication, email provider, object storage and deployment are undecided.
- Exact role names, department membership and approval chains need stakeholder confirmation.
- Attendance is optional and should not be added without a clear requirement.
- V1 notifications may begin in-app; email delivery needs confirmation.

## 6. Open questions

1. What is the actual application repository and current stack?
2. Is this a new application or an existing app to extend?
3. How many employees and interns will use the first release?
4. Who is the company owner and who can administer users/permissions?
5. Which users are department heads for the initial launch?
6. Does the company require leave management in the first release?
7. Should notifications be in-app only or in-app plus email?
8. What file types and storage provider are required for HR documents?
9. Which workflows need formal approval versus simple acknowledgement?
10. What are the hosting, backup and deployment constraints?

## 7. Current next action

Inspect the actual repository before writing application code. Record:
- framework/runtime and package manager
- directory structure and coding conventions
- existing auth and authorization implementation
- database schema and migration approach
- current UI component system and styling
- tests, lint, typecheck and build commands
- deployment configuration and environment variables (never copy secret values into this file)

Then update the architecture proposal and begin Phase 1 only after Phase 0 decisions are validated.

## 8. Session handoff template

When ending a development session, update:

### Completed
- List verified changes, not intentions.

### Verification
- Commands run and actual pass/fail results.

### Current state
- Branch/commit if known, relevant files and migration status.

### Blockers
- Exact issue, error and what has been tried.

### Decisions
- New decisions and their rationale.

### Next action
- One concrete next implementation step.

## 9. Decisions (2026-11-06)

- Stack: Next.js 14 (App Router) + TypeScript + Prisma 5 + PostgreSQL 16, one app container.
- Auth: NextAuth v4 credentials + JWT; user status re-checked from DB on every request (`requireUser`). Bcrypt via `bcryptjs`.
- Authorization (Phase 1 minimal): `systemRole` ADMIN/MEMBER only. Full scoped RBAC from ARCHITECTURE.md still to do.
- Deployment: Docker Compose on OCI Ampere A1 (arm64) VM; Caddy auto-HTTPS; nightly pg_dump; `install.sh` / `update.sh` / `restore.sh`.
- Migrations run on container start via `prisma migrate deploy`. Initial migration was hand-written to match `schema.prisma`; verify with `prisma migrate diff`.

## 10. Verification status

- NOT yet run: `docker compose build`, `tsc --noEmit`, `next build`. The authoring sandbox had no network access.
- Next action: run `./install.sh` on the VM (or locally), fix any build errors, then confirm login, directory, and admin user creation work.

## 11. Phase 2 — tasks (written 2026-11-07, UNVERIFIED)

Added: models Task/TaskComment/TaskEvent/Notification + migration `20261107000000_tasks` (hand-written; verify with `prisma migrate diff`).
Pages: `/` (My work), `/tasks` (filters, pagination), `/tasks/new`, `/tasks/[id]`, `/notifications`. Logic: `lib/tasks.ts` (access policy, date helpers), `app/tasks/actions.ts`.

Decisions:
- Task access = creator, assignee, or head of the task's department. Admin role and plain membership grant nothing (RULES 2.3/2.7).
- Create is retry-safe via unique `clientToken`; status/reassign use an optimistic guard (`updateMany` on the previously-read value) and report STALE instead of overwriting.
- Errors/success are server-side redirects with `?error=` / `?ok=` (no optimistic UI). Form input is NOT preserved on validation error yet.
- Due dates are date-only (midnight UTC), "today" computed in `APP_TZ` (default Asia/Kolkata).
- Notifications are generic text (no task title) per RULES 3; opening a task marks its notifications read.

Not done / known gaps: @mentions, authorization tests (none exist for any phase), preserving form input on error, creator-only edit of title/description/due date, admin user-actions still fail silently, Next 14.2.15 needs a security bump (CVE-2025-29927), no package-lock.json.
Next action: install deps, run `npm run lint`, `npm run build`, `prisma migrate diff`, fix errors; then add tests for task access (cross-user and cross-department ID tampering).

## 12. UI redesign per DESIGN.md (2026-11-07)

- Design tokens (light + dark via `prefers-color-scheme`) and components live in `app/globals.css`; brand accent stays the original teal `#0f5c5c`. No Tailwind/shadcn added (RULES 1.11); only `lucide-react@0.460.0` for icons.
- New shell: persistent sidebar (workspace/department chip, nav with active state, unread badge, separate Administration group, user + sign out), mobile drawer, skip link. `lib/shell.tsx` (server) + `lib/shell-client.tsx` (client).
- Shared primitives in `lib/ui.tsx` (PageHeader+breadcrumbs, Avatar/Person, Status/Priority badges with shape cues, Field, Alert, EmptyState); `lib/confirm.tsx` is a dialog confirm used for "Deactivate".
- BUG FIXED: `app/page.tsx` ("My work") was a copy of the Directory page. It is now a real dashboard: open / overdue / due in 7 days / blocked / unread, each a real count linking to filtered `/tasks` (new `due=week` filter).
- Task list: scope segmented control, filter bar, "Showing x–y of z" pager. Task detail: two-column with details panel, comments, activity timeline. Tables stack into cards under 640px.
- Verified: `tsc --noEmit` clean, `next build` compiles, light/dark/mobile screenshots checked on a mock-data harness. NOT verified against a real database (Prisma engines could not be downloaded in the sandbox).
- Still open (addressed below): Next security bump, auth tests.

## 13. Phase 2 gap closure (2026-11-07, UNVERIFIED — no npm registry access in this sandbox)

Closed, on top of the Section 12 redesign:
- **Admin actions no longer fail silently.** `app/admin/users/actions.ts` now redirects with `?error=`/`?ok=` (same `back()` pattern as task actions) for `createUser` and `setUserStatus`: bad input, duplicate email, missing department, self-deactivation attempt, and a vanished target user are all reported; `admin/users/page.tsx` renders the `Flash`/`Alert` and preserves `displayName`/`email`/`departmentId` (never the temporary password) on a validation error.
- **Create-task form no longer loses input on error.** `createTask`'s `back()` now carries the submitted field values as query params; `tasks/new/page.tsx` reads them back into `defaultValue`. The `clientToken` is preserved too, so retrying a fixed submission still only ever creates one task.
- **Creator-only edit of title/description/due date.** New `editTask` server action (`app/tasks/actions.ts`): only `task.creatorId === user.id` may call it (same "redirect to /tasks, don't reveal why" pattern as other task actions for a non-creator or inaccessible task); validates with the same rules as create; no-op update short-circuits to an "ok" message instead of writing/eventing; logs a `TaskEvent` (`type: "edited"`), notifies the assignee (unless they are the editor), and writes an `AuditEvent` (`task.edit`). Rendered as a new "Edit" card in `tasks/[id]/page.tsx`'s right-hand column, visible only to the creator, directly above "Update".
- A redirect-inside-try/catch bug was avoided in both new admin-action paths (existing-user lookups happen before the `try`, so Next's `redirect()` throw is never swallowed by a `catch` block) — same discipline the original `tasks/actions.ts` already documented.

Deliberately not done this slice (see Still open below): Next.js version bump, automated authorization tests.

**Next.js security bump (CVE-2025-29927) NOT applied.** The repo now has a committed `package-lock.json` and the `Dockerfile` runs `npm ci`, which fails on any mismatch between `package.json` and the lock file. Bumping `"next"` in `package.json` without regenerating the matching lock entries (which needs real npm registry access, unavailable in this sandbox) would break the Docker build. **Action needed on a machine with network access:** `npm install next@14.2.25` (or later current 14.x patch), commit the updated `package.json` + `package-lock.json` together, then re-run the verification below.

**Verification status: NOT EXECUTABLE in this sandbox** (no `node_modules`, no network to install). None of `npm run lint` (tsc), `npm run build`, or `prisma migrate diff` were run against this slice's changes.
**Next action:** on a machine with npm registry + Postgres access: `npm install`, `npm run lint`, `npm run build`, exercise create/edit-task and create-user/deactivate-user error paths in the browser, then do the Next.js bump above; after that, add authorization tests for task access (cross-user and cross-department ID tampering) and for `editTask` (non-creator must be rejected).

## 14. Phase 3 — handovers (2026-11-08)

**Added**
- Models `Handover`, `HandoverEvent`, enum `HandoverStatus`, `Notification.handoverId`; migration `20261108000000_handovers` (hand-written). The migration also adds two DB `CHECK`s Prisma cannot express: `fromDepartmentId <> toDepartmentId` and `senderId <> receiverId`.
- `lib/handovers.ts`: pure state machine (`RULES`, `decide()`, `availableActions()`), access policy (`canAccessHandover`, `visibleHandoverWhere`), ack-window helpers. `app/handovers/actions.ts`: `createHandover`, `actOnHandover` (single entry point for accept / request_clarification / reject / respond / complete / cancel).
- Pages: `/handovers` (4 summary counts, scope + status filters, pagination), `/handovers/new`, `/handovers/[id]` (context, deliverable, reasons, timeline, role-specific action forms). Nav item with "awaiting your response" badge; notifications link to handovers; task detail has a "Hand over to another department" shortcut (`/handovers/new?taskId=`).
- **`app/page.tsx` was still a byte-for-byte copy of the Directory page in the uploaded snapshot** (section 12 said it had been replaced). Rebuilt as the real "My work" dashboard (tasks + handovers counts, each linking to its filtered list).
- Tests: `npm test` (node:test via `tsx`, `tests/handovers.test.ts`, 25 tests).

**Rules implemented**
- State machine: PENDING -> ACCEPTED | CLARIFICATION_REQUESTED | REJECTED (receiver) or CANCELLED (sender); CLARIFICATION_REQUESTED -> PENDING (sender answers; resets the ack clock) or CANCELLED; ACCEPTED -> COMPLETED (receiver, summary required). Terminal: REJECTED, COMPLETED, CANCELLED. Completion of a linked task does NOT complete a handover.
- Role is derived only from stored `senderId`/`receiverId`; a sender (or anyone else) cannot accept/reject/clarify. Reasons are required for reject, clarification, the sender's answer and completion.
- Create is retry-safe (`clientToken`, unique). Transitions use a status-guarded `updateMany`; a repeated submit is reported as "already X" and writes nothing.
- Receiver must be an active member of the chosen receiving department and the sender must belong to the from-department (verified server-side, never trusted from the form). Linked task must be accessible to the sender.
- Access: sender, receiver, and heads of the sending or receiving department (read-only). Admin role and plain membership grant nothing. Missing and forbidden IDs get the same redirect.
- Notifications use generic titles only (no handover title or reason in previews). Opening a handover marks its notifications read; this is not acknowledgement.
- "Not acknowledged" = PENDING for longer than `HANDOVER_ACK_HOURS` (default 24, passed through `docker-compose.yml`). It is computed at read time and shown in lists, the dashboard and the detail page. There is no background job, so nobody is pushed a reminder or escalated automatically yet.

**Verification (actual results)**
- Sandbox now has npm access (previous sessions did not). `npm ci`, `tsc --noEmit`: clean. `next build`: compiled, all routes built incl. `/handovers`, `/handovers/[id]`, `/handovers/new`.
- `npm test`: 25/25 pass. Three deliberate mutations (sender may accept; reject without reason; any head may read) each made tests fail, so the tests do guard those rules. This also found and fixed a real bug: an action like `toString` from a sender threw instead of being rejected (prototype lookup in `RULES`); regression test added.
- All three migrations applied in order to a real PostgreSQL 16 with `psql`; Prisma model columns vs. real table columns (names + nullability) matched exactly. Verified on real Postgres: both CHECKs reject bad rows, duplicate `clientToken` rejected, bad enum value rejected, deleting a user/department that a handover references is blocked, events/notifications cascade.
- UI: `HandoverTable` + status badges rendered from sample rows and checked in light, dark and 390px mobile (found and fixed a clipped "Not acknowledged" note on mobile and a colour-specificity bug).

**NOT verified**
- `binaries.prisma.sh` is blocked by the sandbox proxy, so the Prisma query engine and `prisma migrate diff` could not run. Types were generated with `prisma generate --no-engine` (types only). Therefore the **server actions and pages have never run against a database**: `createHandover`, `actOnHandover`, list queries and the dashboard are type-checked and built but not executed. Migration/schema equivalence was checked by the column comparison above, not by `migrate diff`.
- No end-to-end browser run of the new pages (no session/DB).

**Not done / known gaps**
- Handover reassignment to a different receiver (WORKFLOWS 2 "Reassignment must preserve history") and sender edit of a pending handover.
- Automatic escalation/reminders (needs a scheduler) and notifying department heads of unacknowledged handovers.
- Management summary is the per-user "Everything I can see" scope (heads see their departments); there is no separate management-role view yet.
- DB-backed authorization tests (access rules are unit-tested as pure functions only). Next.js CVE-2025-29927 bump still pending (see section 13); the sandbox can now reach npm, so this is a single `npm install -E next@14.2.25` plus re-verification.

**Next action:** on a machine that can fetch Prisma engines: `npm ci && npx prisma migrate deploy && npx prisma migrate diff --from-migrations prisma/migrations --to-schema-datamodel prisma/schema.prisma --shadow-database-url <url> --exit-code`, then click through: create handover as user A to user B (different department), accept as B, try the action as A (must be refused), request clarification -> answer -> accept -> complete.

## 15. Phase 4 — Company Hub / CMS (2026-11-09, WRITTEN, NOT BUILT)

**Added**
- Models `ContentItem`, `ContentAudience`, `ContentVersion`, enums `ContentType` (ANNOUNCEMENT/POLICY/RESOURCE), `ContentStatus` (DRAFT/PUBLISHED/ARCHIVED), `AudienceScope` (ALL/DEPARTMENTS), `Notification.contentId`; migration `20261109000000_company_hub` (hand-written). DB CHECKs: a RESOURCE needs a URL; a PUBLISHED row needs publisher + publishedAt.
- `lib/hub.ts` (pure rules: roles, audience, read/edit/publish policy, `visibleContentWhere`, lifecycle `decideContentAction`, `safeHttpUrl`, `parseAudience`), `app/hub/actions.ts` (`saveContent`, `actOnContent`), `lib/hub-form.tsx` (client editor), `lib/hub-ui.tsx`.
- Pages: `/hub` (type + status filters, search, pagination), `/hub/new`, `/hub/[id]` (content, publishing actions, details, version history for managers), `/hub/[id]/edit`; "Company hub" nav item; notifications link to hub items.
- Tests: `tests/hub.test.ts`, 25 tests (`npm test` total 50).

**Decisions (not yet confirmed by stakeholders; open questions 4 and 5 still apply)**
- Authors: department heads, ADMIN, head of the `management` department (slug). Plain members only read.
- Company-wide (audience ALL): ADMIN or management head. Department-restricted: only the head(s) of EVERY audience department. ADMIN alone grants nothing over department-restricted content (RULES 2.7). Authors can only choose audiences they could publish to.
- Lifecycle: publish (DRAFT->PUBLISHED), unpublish (PUBLISHED->DRAFT), archive (DRAFT/PUBLISHED->ARCHIVED), restore (ARCHIVED->DRAFT). No hard delete. An author can self-publish if they hold publish rights (no separate reviewer yet).
- Editing live content publishes a new version immediately (old version kept). Version bumps only when title/body/link changes, not on audience-only changes. Concurrent edits are refused via a posted `version` guard.
- Body is PLAIN TEXT, rendered escaped as paragraphs (no HTML/markdown), so there is no XSS surface; rich text is deliberately deferred. Resource links must be http(s) without credentials, re-validated at render, opened with `rel="noopener noreferrer nofollow"`.
- Reads, list and search all use the same audience rule (`visibleContentWhere` mirrors `canReadItem`); missing/forbidden/draft IDs get the same redirect. Notifications on publish go only to active audience members (not the publisher) with generic titles.
- Editor is a client form that receives `{error}` from the server action so long bodies are not lost (bodies can exceed URL limits). Success is always a server redirect.

**Verification (actual results)**
- `tsx --test tests/*.test.ts`: 50/50 pass (25 handover + 25 hub). Hub module and tests type-check with `tsc --strict` against a stubbed `@prisma/client`.
- Syntax-only parse of every new/changed `.ts`/`.tsx` file: no syntax errors.
- NOT run: `npm ci`, `prisma generate`, `tsc --noEmit` (whole project), `next build`, `prisma migrate diff`/`deploy`, any browser/DB run. This session had no npm registry access. Treat the pages, actions, migration and the client form as unbuilt and unexecuted.

**Known risks to check first when a toolchain is available**
- Calling a server action from `onSubmit` and relying on its `redirect()` (hub-form.tsx catch block may show a false error if Next rejects the promise on redirect).
- Prisma `orderBy publishedAt {sort, nulls}` and the `audiences: { some: {}, every: {...} }` filter shape in `visibleContentWhere` (unit-tested as a plain object only, never executed).
- Migration SQL vs schema (`prisma migrate diff`).

**Not done / gaps**
- Rich text, attachments, scheduled publish, separate reviewer/approval step, audience by individual user or role, view of an old version's diff, DB-backed authorization tests, hub widget on the My work dashboard.

**Next action:** on a machine with npm + Postgres: `npm ci && npm run lint && npm run build && npx prisma migrate deploy`, then click through: head of Sales drafts a Sales-only announcement; a Tech member must not see or open it (list, search, direct URL); publish; Sales intern sees it and gets a notification; edit creates v2 and history; unpublish hides it again; try a `javascript:` resource link (must be rejected).

## 16. Phase 5 slice 1 — Sales leads (2026-11-10, WRITTEN, NOT BUILT)

Scope: leads, ownership, pipeline, interaction timeline, follow-ups. NOT in this slice: projects and milestones, the Sales -> Technology delivery handover linked to a lead, management pipeline summaries.

**Added**
- Models `Lead`, `LeadInteraction`, enums `LeadStage`, `InteractionType`; `Task.leadId`, `Notification.leadId`; migration `20261110000000_leads` (hand-written). DB CHECKs: LOST needs a non-empty reason; `closedAt` is set exactly when stage is WON or LOST.
- `lib/leads.ts` (pure rules), `app/leads/actions.ts` (`createLead`, `logInteraction`, `changeStage`, `setFollowUp`, `createFollowUpTask`, `reassignLead`), `lib/lead-ui.tsx`, pages `/leads`, `/leads/new`, `/leads/[id]`, "Leads" nav item (Sales members only), notification links.
- Tests: `tests/leads.test.ts`, 19 tests (`npm test` total 69). A test found and fixed a prototype-key lookup in the stage label helper.

**Decisions (not confirmed by stakeholders)**
- Leads belong to department slug `sales-and-marketing`. Any Sales member creates leads; owner must be an active Sales member.
- Visible to owner, creator and Sales head(s) only. Plain Sales membership and ADMIN grant nothing (RULES 1.3, 2.7). Leaving Sales removes access at once. Only owner or Sales head may change a lead; a creator who is no longer owner is read-only.
- Pipeline: NEW -> CONTACTED -> QUALIFIED -> PROPOSAL -> WON; PROPOSAL may fall back to QUALIFIED; any open stage -> LOST with a required reason. WON is final. Only the Sales head can reopen LOST (to NEW). Stages cannot be skipped. Closing clears the follow-up date.
- Email or phone is required; both validated. Source is one of a fixed list.
- Follow-up: a date on the lead plus optional assigned task (`Task.leadId`, department = Sales, assignee must be an active Sales member). Creating a task moves the lead's date to the soonest. The list flags "overdue" and "no follow-up planned".
- Every interaction, stage change, owner change and follow-up task is a timeline entry. Notifications are generic ("A lead was assigned to you").
- Lead tasks follow normal task access (creator, assignee, Sales head); the lead page lists only tasks the viewer can already see.

**Verification (actual results)**
- `tsx --test tests/*.test.ts`: 69/69 pass (25 handover, 25 hub, 19 leads). `lib/leads.ts` and its tests type-check under `tsc --strict` against a stubbed `@prisma/client`. Syntax parse of all new files: clean.
- NOT run: `npm ci`, `prisma generate`, project `tsc`, `next build`, `prisma migrate diff/deploy`, browser or database. No npm access this session.

**Risks to check first with a toolchain**
- `orderBy nextFollowUpAt {sort, nulls}`; `visibleLeadWhere` returning `{}` for the Sales head and `{ id: { in: [] } }` for non-Sales; migration vs schema (`migrate diff`); action behaviour when `back()` is reached inside `loadManageable`.

**Not done / gaps**
- Projects, milestones, Sales -> Technology handover from a lead (handover has no lead link yet), pipeline aggregates for management, lead import/export, duplicate-organisation detection, automatic reminders for overdue follow-ups (no scheduler), reassigning a lead's open follow-up tasks, DB-backed access tests.

**Next action:** build and run phases 3-5 on a machine with npm + Postgres (`npm ci && npm run lint && npm run build && npx prisma migrate deploy`). Click through: Sales intern creates a lead; another intern must not see it (list, search, direct URL); Sales head sees it; Tech head must not; move through stages; LOST without reason must be refused; create a follow-up task; reassign; check timeline and notifications.


## 17. Phase 5 slice 2 — Lead-linked delivery handover (2026-11-11, WRITTEN, BUILT, NOT RUN AGAINST A DB)

Scope: WORKFLOWS 3 step 6 ("Sales creates a delivery handover") and step 10 (Sales sees the outcome). NOT in this slice: projects, milestones, auto-creating a project/tasks when Technology accepts (step 8), management pipeline summaries.

**Added**
- `Handover.leadId` (nullable, FK to `Lead`, ON DELETE SET NULL, indexed); migration `20261111000000_lead_handovers` (additive, hand-written).
- `lib/leads.ts`: `HANDOVER_STAGES`, `canHandOverLead`, `buildLeadHandoverContext`, `handoverTimelineNote`, `handoverSentNote`, `HANDOVER_TIMELINE_EVENTS`.
- `createHandover`: optional `leadId`. Server checks the lead is accessible and hand-over-able by the sender, the from-department is Sales (by slug), then writes the handover plus a lead timeline note in one transaction. `actOnHandover`: accepted / clarification / rejected / completed / cancelled are copied to the lead timeline in the same transaction.
- UI: "Delivery handover" card on `/leads/[id]` (button + the handovers the viewer may already see); `/handovers/new?leadId=` prefills title and an editable context snapshot; handover page shows "Source lead" (link only if the viewer can open the lead).
- Tests: `tests/lead-handovers.test.ts` (7). `npm test` total 76. Three mutations (any Sales member may hand over; all stages allowed; prototype-key lookup) each fail a test.

**Decisions (not confirmed by stakeholders)**
- Only the lead owner or Sales head can hand over, from QUALIFIED, PROPOSAL or WON. Multiple handovers per lead are allowed (no duplicate guard yet).
- The receiver normally cannot open the lead (RULES 2.7), so lead facts are COPIED into the handover context (editable by the sender before sending). The lead link is shown only to people who may open the lead. A Tech receiver's reject reason / completion summary is copied into the Sales timeline by design.
- Handover access rules are unchanged (sender, receiver, heads of both departments).

**Verification (actual results)**
- `npm ci`; `prisma generate --no-engine` (needs `PRISMA_SCHEMA_ENGINE_BINARY=/bin/true PRISMA_QUERY_ENGINE_LIBRARY=/bin/true` in this sandbox); `tsc --noEmit` clean; `next build` succeeds; `npm test` 76/76.
- All six migrations applied in order to a real PostgreSQL 16; `Handover.leadId` nullable, FK is SET NULL.

**NOT verified**
- Server actions and pages have still never run against a Prisma query engine / database (engine download is blocked here). No browser run. `migrate diff` not run.

**Not done / gaps**
- Projects, milestones, project/task creation on accept, duplicate-handover warning, lead timeline entry for handover reassignment (reassignment itself is still not built), DB-backed authorization tests.

**Next action:** on a machine with Prisma engines: `npx prisma migrate deploy`, then click through: Sales owner opens a WON lead -> Hand over for delivery -> Tech receiver accepts; confirm the lead timeline shows sent and accepted, a Tech member cannot open `/leads/<id>`, another Sales intern cannot hand the lead over, and a NEW lead redirects with an error.


## 18. Phase 5 slice 3 — Projects, members, milestones (2026-11-12, WRITTEN, BUILT, NOT RUN AGAINST A DB)

Scope: WORKFLOWS 3 steps 8-11 (project and delivery tasks, progress, confirmed completion) plus PHASES 5 "project creation, membership and milestones".

**Added**
- Models `Project`, `ProjectMember`, `Milestone`; enums `ProjectStatus`, `MilestoneStatus`; `Task.projectId`, `Notification.projectId`; migration `20261112000000_projects`. DB: unique `handoverId` (one project per handover), unique `clientToken`, unique (project, user), CHECK completed status <=> `completedAt`, CHECK milestone DONE <=> `doneAt`.
- `lib/projects.ts` (pure rules), `lib/project-ui.tsx`, `app/projects/actions.ts` (`createProject`, `addMilestone`, `setMilestone` done/reopen/remove, `changeProjectStatus`, `addMember`, `removeMember`, `createProjectTask`), pages `/projects`, `/projects/new`, `/projects/[id]`, "Projects" nav item, notification links, handover page "Create project" card and "Delivery project" detail row.
- Tests: `tests/projects.test.ts` (9). `npm test` total 85. Five mutations (anyone may start from a handover; any handover status; complete with open milestones; creator can manage; completed reopenable) each fail a test.

**Decisions (not confirmed by stakeholders)**
- One delivery owner, one delivering department. Visible to owner, creator, listed members and the department head(s); plain department membership and ADMIN grant nothing. Managed by owner and department head only.
- A project from a handover can only be created by the named RECEIVER, once the handover is ACCEPTED, once per handover. The sender is notified; if the handover came from a lead, a note is added to the lead timeline (Sales keeps customer ownership, sees delivery start).
- Status: ACTIVE -> ON_HOLD/COMPLETED/CANCELLED; ON_HOLD -> ACTIVE/CANCELLED; COMPLETED and CANCELLED are final. Completing requires every milestone done. Closed projects are read-only (milestones, members, tasks).
- Completing a project does NOT auto-complete the handover (WORKFLOWS 2: no auto-completion without an approved rule). The receiver still closes it with a summary.
- Tasks created from a project belong to the project's department and may be assigned only to the owner or a listed member; normal task access still applies, so the project page lists only tasks the viewer can already see.
- Milestones are capped at 50 per project. Removing a milestone is a hard delete (audit event kept).

**Verification (actual results)**
- `tsc --noEmit` clean; `next build` succeeds incl. `/projects`, `/projects/[id]`, `/projects/new`; `npm test` 85/85.
- All seven migrations applied in order to real PostgreSQL 16; both CHECKs rejected bad rows, the duplicate-member unique rejected, deleting a project cascaded its milestones.

**NOT verified**
- Server actions and pages have still never run against a Prisma query engine or database; no browser run; `prisma migrate diff` not run.

**Not done / gaps**
- Reassigning a project owner, editing name/description/dates, milestone ordering/editing, project comments/activity feed (only audit events), project dashboard on My work, management summaries, DB-backed authorization tests, notifications when milestones become overdue (no scheduler).

**Next action:** with Prisma engines available: `npx prisma migrate deploy`, then click through: Tech receiver accepts a Sales handover -> Create project -> add milestone, add member, create task -> a non-member Tech colleague gets redirected from `/projects/<id>`; Sales owner sees "Delivery project ... started" on the lead timeline; completing is refused with an open milestone.


## 19. Security bump + Phase 6 slice 1 — Leave requests (2026-11-13, WRITTEN, BUILT, NOT RUN AGAINST A DB)

**Security**: `next` 14.2.15 -> 14.2.35 (exact pin). Closes the pending CVE-2025-29927 item from section 13. `tsc`, `next build` and all tests pass on it. Every page and action still re-checks the session itself (`requireUser`), so authorization never depended on middleware alone.

**Scope**: leave request, approve/reject with reason, requester cancel. NOT in this slice: leave balances, onboarding/offboarding checklists, restricted document register, holiday calendar, HR dashboard.

**Added**
- Model `LeaveRequest`, enum `LeaveStatus`, `Notification.leaveId`; migration `20261113000000_leave`. DB CHECKs: end >= start; approver never the requester; APPROVED/REJECTED carry decidedAt+decidedById (CANCELLED may keep an earlier decision); REJECTED needs a non-empty note.
- `lib/leave.ts` (pure rules), `lib/leave-ui.tsx`, `app/leave/actions.ts` (`submitLeave`, `actOnLeave`), pages `/leave`, `/leave/new`, `/leave/[id]`, "Leave" nav item, notification links.
- Tests: `tests/leave.test.ts` (8). `npm test` total 93. Five mutations (head approves own leave; reject without reason; reject then approve; cancel started leave; colleagues can view) each fail a test.

**ASSUMPTIONS THAT NEED STAKEHOLDER CONFIRMATION (WORKFLOWS 6 says these must be confirmed first)**
- Leave types are placeholders: Casual, Sick, Earned, Unpaid, Other. They are a string list in `lib/leave.ts`, so changing them needs no migration.
- NO balances: nothing is deducted or limited. Days are calendar days, inclusive (no weekends/holidays logic).
- Approver: a head of one of the requester's departments (never the requester). If the requester is a head or has no other head, the Management head decides; if nobody qualifies the submit is refused. The approver department is fixed at submit.
- Visibility: requester, heads of the approver department, and the HR head (read-only). The reason is shown only to those people. Notifications are generic and never carry type or reason.
- A decision is final. Requester can cancel while pending, or after approval only before the first day. Overlapping pending/approved requests by the same person are refused. A request may start at most 14 days in the past and last at most 60 days.

**Verification (actual results)**
- `tsc --noEmit` clean; `next build` succeeds (Next 14.2.35) incl. `/leave`, `/leave/[id]`, `/leave/new`; `npm test` 93/93.
- All eight migrations applied in order to real PostgreSQL 16; each of the four CHECKs rejected a bad row on real data.

**NOT verified**
- Server actions and pages have still never run against a Prisma query engine or database; no browser run; `prisma migrate diff` not run.

**Not done / gaps**
- Balances/accrual, weekend and holiday awareness, half days, team leave calendar, delegation when an approver is away, reminders for undecided requests (no scheduler), HR-specific dashboard, DB-backed authorization tests.

**Next action:** answer the open questions above, then with Prisma engines run `npx prisma migrate deploy` and click through: employee requests leave -> own department head sees it under "To decide" and approves; a Tech colleague cannot open `/leave/<id>`; a head cannot decide their own request (Management head does); cancelling approved leave that already started is refused.


## 20. Phase 6 slice 2 — Holiday calendar and HR overview (2026-11-14, WRITTEN, BUILT, NOT RUN AGAINST A DB)

**Added**
- Model `Holiday` (unique date); migration `20261114000000_holidays`. DB CHECKs: non-empty name; date is exactly midnight.
- `lib/holidays.ts` (pure), `app/holidays/actions.ts` (`addHoliday`, `removeHoliday`), pages `/holidays` (everyone reads; year switch) and `/hr` (HR head only), "Holidays" nav for all, "HR overview" nav for the HR head. Leave form and leave detail now mention company holidays inside the dates.
- HR overview: pending leave count, who is out today, approved leave starting in the next 14 days, next holiday. Read-only; links to the leave list.
- Tests: `tests/holidays.test.ts` (5). `npm test` total 98. Four mutations (any head manages; today excluded; range end exclusive; no year limit) each fail a test.

**Decisions (not confirmed by stakeholders)**
- Only the HR head edits the calendar (Admin role and HR members grant nothing). Everyone signed in can read it.
- Holidays are INFORMATIONAL: they do not change leave day counts, because weekend/holiday counting is unconfirmed (section 19).
- Removing a holiday is a hard delete (reference data); an audit event keeps the date and name.
- The HR overview shows names, dates and leave type only, no reasons. The HR head already has read access to leave (section 19).

**Verification (actual results)**
- `tsc --noEmit` clean; `next build` succeeds incl. `/holidays` and `/hr`; `npm test` 98/98.
- All nine migrations applied in order to real PostgreSQL 16; duplicate date, blank name and non-midnight date each rejected by the database.

**NOT verified**: server actions/pages never run against a Prisma query engine or database; no browser run (same as sections 14-19).

**Not done / gaps**: weekend/holiday-aware day counts, bulk import of a holiday list, optional/restricted holidays, team leave calendar view, onboarding/offboarding checklists, restricted document register (needs private file storage).

**Next action:** after `prisma migrate deploy`, click through: HR head adds a holiday and a duplicate date is refused; an ordinary employee sees the calendar but no add/remove forms and `/hr` redirects them; the HR overview lists someone with approved leave today.


## 21. Phase 5 completion (management pipeline summary) + account settings (2026-11-15, WRITTEN, NOT BUILT, NOT RUN AGAINST A DB)

**Phase 5 last deliverable: permission-aware management summary.** `/pipeline`, nav item "Pipeline summary".
- `lib/pipeline.ts` (pure): `canViewPipelineSummary` (a Sales head or the Management head only; ADMIN, plain members and other heads grant nothing), `stageBreakdown`, `openLeadTotal`, `winRatePercent` (null, not 0%, when nothing closed), `sharePercent`.
- COUNTS ONLY (RULES 1.9, 2.7): open leads, follow-ups overdue, no follow-up planned, won/lost last 30 days, leads by stage, delivery handovers from leads by status (+ unacknowledged past `HANDOVER_ACK_HOURS`), delivery projects by status. No organisation, contact, owner, title or reason is selected. Only the Sales head also gets a link to `/leads`; the Management head cannot open leads and gets none.
- Decisions to confirm: who counts as "management" (here: Management head + Sales head); no deal values exist in the schema so there is no revenue figure; the last-30-days window is a constant.

**Account settings.** `/settings`, nav item "Account settings" for everyone.
- `User.passwordChangedAt`, `User.mustChangePassword` (migration `20261115000000_account_settings`, additive; existing rows default to false, so nobody is forced retroactively).
- Change own name (`updateProfile`) and own password (`changePassword`). Password change requires the current password, matching confirmation and a different new one; strength rules in `lib/account.ts` (min 10 chars, max 72 BYTES because bcrypt ignores the rest, no single repeated character, small common list, not your email name or your name). Wrong current password is audited as `denied`; 5 denials in 15 minutes lock the form for that account. The write is guarded on the hash that was read (`updateMany`), so a change made elsewhere is reported, not overwritten. Passwords never go in a URL or audit row.
- Changing a password ends every sign-in, including the current one: the session carries `authAt` (stamped at sign-in) and `requireUser` rejects any session older than `passwordChangedAt`; a session with no stamp is treated as stale once a change exists (fail closed). After the change the person is sent to `/login?notice=password-changed` (the notice text comes from a fixed list, never from the URL).
- Temporary passwords: `createUser`, the new admin `resetUserPassword`, and the bootstrap admin all set `mustChangePassword`. `requireUser()` sends such a user to `/settings?required=1`; only the settings page/actions pass `allowPasswordChange`, so a temporary password opens nothing else. `Shell` takes `allowPasswordChange` for the same reason (otherwise settings would redirect to itself).
- Admin reset (`/admin/users` > "Reset password"): there is no email, so this is the forgot-password path. It sets a temporary password, ends the person's sign-ins, forces a change, audits `user.password_reset`. An admin changes their own password in settings, not here. An admin who resets a password knows a working password until the person changes it; this is inherent in admin-set passwords and is why the reset is audited.
- `createUser` and reset now also apply the strength rules (before, a 200-character temporary password was accepted and silently truncated by bcrypt at 72 bytes).
- Tests: `tests/account.test.ts` (7), `tests/pipeline.test.ts` (7). `npm test` total 112. Mutations that each fail a test: unstamped session treated as fresh, byte limit measured as characters, any Sales member sees the summary, no lockout.

**Verification (actual results)**
- All 112 unit tests pass (run with Node's native TypeScript stripping on a copy, because this sandbox has no `node_modules` and no registry access; `tsx` itself was not run).
- Parse check (Node's TS parser, strip-only) clean for every changed `.ts` file. The `.tsx` files (`app/settings/page.tsx`, `app/pipeline/page.tsx`, `app/login/page.tsx`, `app/admin/users/page.tsx`, `lib/shell.tsx`, `lib/shell-client.tsx`) could NOT be parsed or type-checked here.
- NOT run: `npm ci`, `prisma generate`, `tsc --noEmit`, `next build`, `prisma migrate diff/deploy`, any browser or database.

**Risks to check first with a toolchain**
- `db.project.groupBy` with `where: { handover: { is: { leadId: { not: null } } } }` and the other `groupBy` result types on `/pipeline`.
- The `<details>` "Reset password" markup on `/admin/users` has no dedicated CSS; check it on mobile cards.
- `/login` reads `?notice=` in `useEffect` (no Suspense needed); confirm it shows after a password change.
- The stale-session redirect lands on `/login` with the old cookie still present; confirm signing in again replaces it and nothing loops.

**Not done / gaps**
- Login throttling (the throttle exists only on the password-change form; a login lockout needs a decision on lock-out denial of service), "forgot password" by email (no email provider), two-factor sign-in, a list of active sessions, notification preferences, timezone preference, avatar. Pipeline: trends over time, per-owner breakdown (would name people, needs a decision), export.

**Next action:** on a machine with npm + Postgres: `npm ci && npm run lint && npm run build && npx prisma migrate deploy && npm test`, then click through: new person signs in with a temporary password and is held on `/settings` until they change it; after the change they must sign in again; an old tab from before the change is bounced to login; five wrong current passwords lock the form; the Management head sees `/pipeline` but gets redirected from `/leads/<id>`; a Tech head and an intern are redirected from `/pipeline`.


## 22. Phase 6 slice 3 — Onboarding / offboarding checklists (2026-11-16, WRITTEN, NOT BUILT, NOT RUN AGAINST A DB)

Scope: PHASES 6 "Onboarding/offboarding checklists" and WORKFLOWS 6 (assign items to HR, manager, Technology or Operations; record completion and the responsible person). NOT in this slice: the restricted document register (needs private file storage), an HR dashboard widget for checklists, reminders for overdue steps (no scheduler), checklist templates editable in the UI.

**Added**
- Models `PeopleCase`, `CaseItem`; enums `CaseType`, `CaseStatus`, `CaseItemStatus`; `Notification.caseId`; migration `20261115010000_checklists`. DB CHECKs: creator <> subject; closed states carry closedAt+closedById; `openKey` set exactly while OPEN (a unique index on it gives one open case per person and type); CANCELLED carries a note; item DONE carries doneAt+doneById; non-empty title.
- `lib/checklists.ts` (pure rules + templates), `app/checklists/actions.ts` (`createCase`, `markItem`, `reassignItem`, `addItem`, `closeCase`), pages `/checklists`, `/checklists/new`, `/checklists/[id]`, nav item "Checklists" (HR head, or anyone with an open step; badge = steps assigned to you), notification links.
- Tests: `tests/checklists.test.ts` (11). `npm test` total 123. Five mutations (subject may view; owner may reopen; complete ignores open steps; any HR member manages; owner sees every step) each fail a test.

**Decisions (NOT confirmed by stakeholders)**
- Only the HR head (head of `human-resources`) opens, reassigns, adds steps, reopens, completes or cancels. Admin role and plain HR membership grant nothing (RULES 2.3, 2.7).
- Template steps are placeholders in `lib/checklists.ts` (6 onboarding, 7 offboarding). Default owner per step: HR -> the HR head who opened it; MANAGER -> head of one of the person's own departments; TECHNOLOGY / OPERATIONS -> the head of those departments (slugs `technology`, `operations`). If nobody qualifies, the HR head owns it, so no step is ever unowned. Owners come from stored memberships, never the form.
- Visibility: HR head sees everything. A step owner can open the case but sees ONLY their own steps. The person the case is about never owns a step and cannot open their own case (an offboarding is confidential until HR says otherwise). Missing and forbidden IDs get the same redirect.
- A step is marked done by its owner or the HR head; reopened by the HR head only. A case is completed only by the HR head and only when every step is done; cancelling needs a reason and can happen with open steps. Closed cases are frozen. Nothing completes automatically.
- The Workspace account is NEVER deactivated by a checklist. The last offboarding step only asks an administrator to do it (Admin has no checklist power, so this is a manual hand-off; a notification to administrators is not built).
- Date: start date (onboarding) or last working day (offboarding), from 30 days back to one year ahead; every template step is due on that date. Notifications are generic ("A checklist item was assigned to you"): no name, type or step title. Every create, step change and close is an audit event.
- One open case per person and type; the person must be active and not the HR head opening it.

**Verification (actual results)**
- All 123 unit tests pass (run with Node native TypeScript stripping on a copy; `tsx` itself not run). `lib/checklists.ts`, `app/checklists/actions.ts` and the test file parse cleanly with Node's TypeScript parser.
- NOT run: `npm ci`, `prisma generate`, `tsc --noEmit`, `next build`, `prisma migrate diff/deploy`, any browser or database. This sandbox had no PostgreSQL, so the new migration SQL has not even been applied to a scratch database. The `.tsx` pages could not be parsed or type-checked.

**Risks to check first with a toolchain**
- Migration SQL syntax and the four CHECKs (apply all ten migrations in order to a scratch PostgreSQL 16; then `prisma migrate diff`).
- `visibleCaseWhere` / the `items: { some }` filter and the `createCase` heads query with `OR` of a relation filter and `departmentId in`.
- Cancel form: `ConfirmSubmit`'s dialog button submits a form whose textarea is `required`; check the browser's validation message is reachable while the dialog is open (the server validates anyway).
- Typing of `fail()` arrow helpers (copied from leave actions) with the `!` assertions I added in `createCase`.

**Not done / gaps**
- Restricted employee document register, overdue reminders, editing templates in the UI, a checklist widget on `/hr`, step due-date edits, step removal, notifying administrators when the "deactivate account" step is reached, DB-backed authorization tests.

**Next action:** build and apply migrations, then click through: HR head opens an onboarding checklist for a Sales intern; the Technology head sees only the two Technology steps; the intern cannot open `/checklists/<id>`; a second open onboarding for the same person is refused; completing with an open step is refused; cancel without a reason is refused; a completed case cannot be changed.

## 23. Phase 6 slice 4 — HR dashboard checklist widget (2026-11-17, WRITTEN, NOT BUILT, NOT RUN AGAINST A DB)

Scope: the "HR dashboard checklist widget" listed as not done in section 22. Counts only.

**Added**
- `checklistSummary()` in `lib/checklists.ts` (pure): open cases, open steps, overdue steps, cases with overdue steps, onboarding/offboarding split. Closed cases are never passed in.
- `/hr` gets a "Checklists" stat tile (open checklists; open steps and overdue steps) linking to `/checklists`. The page is HR-head only, as before. Cases about the viewing HR head are excluded, matching `/checklists`. Query is capped at 200 open cases. No names, types per person or step titles are shown.
- Test: `tests/checklists.test.ts` (+1). `npm test` total 124.

**Verification (actual results)**
- 124/124 unit tests pass with global `tsx`.
- NOT run: `npm ci`, `prisma generate`, `tsc --noEmit`, `next build`, any database or browser (no node_modules, no registry access, no PostgreSQL). `app/hr/page.tsx` is unchecked by a type checker.

**Still not done:** restricted employee document register (needs private file storage), overdue reminders, template editing in the UI, DB-backed authorization tests.

**Next action:** unchanged from section 22. Build, apply all migrations, click through before adding more.

## 24. Phase 6 slice 5 — Restricted employee document register (2026-11-18, WRITTEN, NOT BUILT, NOT RUN AGAINST A DB)

Scope: the last open Phase 6 deliverable. Private storage plus authorized download. NOT in this slice: version history, retention timers, malware scanning, replacing a file, a document register for the HR head's own records, per-document access policies, e-signature.

**Added**
- Model `EmployeeDocument` (metadata only), enum `DocumentKind`, migration `20261116000000_employee_documents`. DB CHECKs: size 1..5 MB, mime in (pdf, png, jpeg), non-empty name, uploader <> subject. Bytes live on disk, not in Postgres.
- `lib/documents.ts` (pure rules), `lib/document-storage.ts` (disk), `app/documents/actions.ts` (`uploadDocument`, `deleteDocument`), `app/api/documents/[id]/route.ts` (download), pages `/documents` and `/documents/new`, nav item ("Employee documents" for the HR head, "Your documents" for anyone with one).
- Infra: named volume `docdata` mounted at `/data/documents` in `app`; `DOCUMENTS_DIR` env; Dockerfile creates `/data/documents` owned by `node`; the nightly `backup` service now also tars the volume (`backups/documents-*.tar.gz`, 14 kept); `next.config.mjs` raises the server-action body limit to 6 MB (default is 1 MB).
- Tests: `tests/documents.test.ts` (8). `npm test` total 132. Two mutations (employee read check dropped; HR head may manage own record) each fail a test.

**Decisions (NOT confirmed by stakeholders)**
- Read: the employee reads their own documents; the HR head reads everyone's. Admin role, Management heads, other department heads and plain HR members get nothing (RULES 2.3, 2.7; ARCHITECTURE 6).
- Add/remove: HR head only, never for themselves. The employee cannot add or delete their own.
- Allowlist PDF, PNG, JPEG, 5 MB. Type is taken from the first bytes; the stored extension and mime come from that, not from the browser. Name is sanitised (no path, control or bidi characters). Storage keys are generated UUIDs checked against a strict pattern before any disk access; files are created `wx` mode 0600.
- Downloads are always `attachment`, with `nosniff`, a sandbox CSP and `no-store`. A missing document and a forbidden one both return 404. Every download (success, denied, file missing), upload and delete is an audit event; metadata is kind and size only, never the file name or note.
- Upload order: file written first, row + audit in one transaction; if the transaction fails the file is removed. Delete: row + audit in a transaction, then the file is removed; if that unlink fails the file is orphaned (logged), the record is gone.
- Sha-256 of each file is stored; nothing verifies it on download yet.

**Verification (actual results)**
- All 132 unit tests pass (`tsx`). Disk store checked directly: mode 0600, round trip, overwrite refused, `../../etc/passwd` refused, double remove is safe.
- NOT run: `npm ci`, `prisma generate`, `tsc --noEmit` (only the two lib files were type-checked in isolation, with only "no @types/node" errors), `next build`, `prisma migrate`, any database, browser, Docker or compose. The `.tsx` pages, the server actions and the route handler have never been compiled.

**Risks to check first with a toolchain**
- The multipart server action: `File` handling, the 6 MB `bodySizeLimit`, and that Caddy does not cap request bodies below 5 MB.
- `docdata` volume ownership (image directory is `node`-owned; verify a fresh volume is writable by the app and readable by the backup container).
- `requireUser()` redirecting (not 401) inside the route handler for an expired session.
- Migration SQL, especially the four CHECKs; `prisma migrate diff` against the schema.
- Backup `tar` line in compose; and that restore.sh does not yet restore documents (manual: untar into the volume).

**Not done / gaps:** restore of documents, version history, retention, malware scanning, hash check on download, viewing a document inline, an HR-head self-record process, DB-backed authorization tests.

**Next action:** unchanged. Build, apply all eleven migrations, then click through: HR head adds a PDF for an intern; the intern downloads it; a second intern gets 404 and an audit `denied` row; the Administrator gets 404; an HTML file renamed `.pdf` is refused; a 6 MB file is refused; delete removes the file from the volume; the HR head cannot add a document for themselves.

## 25. Phase 7 slice 1 — Expense submission, approval and payment status (2026-11-19, WRITTEN, NOT BUILT, NOT RUN AGAINST A DB)

Scope: PHASES 7 "Expense submissions and approval" and WORKFLOWS 8. Administrative tracking only: no accounting, tax, GST or payroll, and nothing moves money. NOT in this slice (rest of Phase 7): internal service requests, purchase requests and approvals, vendor register, invoice/quotation register, renewal reminders, receipt file upload, reimbursement batches, currency conversion, spending limits, reporting.

**Added**
- Models `Expense`, `ExpenseEvent` (append-only approval history), enum `ExpenseStatus`, `Notification.expenseId`, migration `20261117000000_expenses`. DB CHECKs: amount 1..100,000,000 minor units; currency in INR/USD/EUR/GBP; non-empty description, receipt reference 3+ chars; APPROVED/REJECTED/PAID carry decidedAt+decidedById; decider and payer never the submitter; REJECTED carries a note; PAID carries paidAt+paidById.
- `lib/expenses.ts` (pure rules), `lib/expense-ui.tsx`, `app/expenses/actions.ts` (`submitExpense`, `actOnExpense`), pages `/expenses`, `/expenses/new`, `/expenses/[id]`, nav item "Expenses" (everyone), notification links, status badges.
- Tests: `tests/expenses.test.ts` (10). `npm test` total 142. Five mutations (payer may be submitter; approver may be submitter; any head may view; status guard removed; zero amount allowed) each fail a test.

**Decisions (NOT confirmed by stakeholders)**
- Amounts are integer minor units plus a currency code, parsed from text by a strict pattern (no floats, signs, commas or exponents), at most two decimals, up to 1,000,000.00. Display uses integer arithmetic. No totals across currencies.
- Chain: SUBMITTED -> APPROVED or REJECTED (a head of the submitter's department, else a Management head, chosen at submission as for leave; never the submitter; rejecting needs a reason) -> PAID (Finance & Administration head only, never for their own expense). The submitter may cancel only while SUBMITTED. Approved, rejected, cancelled and paid are final.
- Submission is refused if no approver exists, or if there is no Finance head other than the submitter, so nothing can be stuck.
- Visible to: the submitter, the approving department's heads, and the Finance head. Management heads as such, plain Finance members and the Administrator role see nothing. A `?view=` the person is not entitled to falls back to their own expenses.
- Date: not in the future, at most 90 days back. Evidence is a typed receipt reference only (file upload is a gap).
- Notifications are generic (no amount, category or description). Every submit and decision writes an ExpenseEvent and an AuditEvent (amount in audit metadata, no description).
- Writes are status-guarded (`updateMany where status = what was read`); a stale click changes nothing. Retry-safe via `clientToken`.

**Verification (actual results)**
- All 142 unit tests pass (`tsx`).
- NOT run: `npm ci`, `prisma generate`, `tsc --noEmit`, `next build`, `prisma migrate`, any database or browser. The `.tsx` pages and server actions have never been compiled, so type errors are possible (the `data` object in `actOnExpense` is typed `Prisma.ExpenseUncheckedUpdateManyInput`; check it first).

**Next action:** build, apply all twelve migrations to a scratch PostgreSQL 16, then click through: a Technology member submits; the Technology head approves; the Finance head records payment; the submitter sees every step in the history; the submitter cannot approve; a second user opening `/expenses/<id>` is redirected; a Finance head with no other Finance head cannot submit; double-clicking approve does not double-notify.

## 26. Phase 7 slice 2 — Vendor register (2026-11-20, WRITTEN, NOT BUILT, NOT RUN AGAINST A DB)

Scope: PHASES 7 "Vendor register"; WORKFLOWS 7 "vendor records visible only to authorized roles". NOT in this slice: purchase requests (next, will reference vendors), assets, contracts, ratings, bank or tax details, documents, import/export.

**Added**
- Model `Vendor`, enum `VendorStatus`, migration `20261118000000_vendors`. `nameKey` is unique (NFKC, lower-case, collapsed spacing). DB CHECKs: name 2..120 chars; category in the allowlist.
- `lib/vendors.ts` (pure rules), `app/vendors/actions.ts` (`createVendor`, `updateVendor`, `setVendorStatus`), pages `/vendors`, `/vendors/new`, `/vendors/[id]`, nav item "Vendors" (only for people who may read).
- Tests: `tests/vendors.test.ts` (5). `npm test` total 147. Two mutations (Finance may manage; name key not normalised) each fail a test.

**Decisions (NOT confirmed by stakeholders)**
- Read: head of Operations and head of Finance & Administration. Manage (add, edit, deactivate, reactivate): head of Operations only. Plain members, Management heads and the Administrator role: nothing. A refused write is audited as `vendor.write` / `denied`.
- Never deleted, only deactivated. Edits are guarded by the `updatedAt` the form was loaded with, so a stale save writes nothing. Create is retry-safe via `clientToken`; a duplicate name is refused politely (checked first, then by the unique index).
- Contact details are personal data: audit events record which fields changed, never their values.
- Categories (Software, Hosting and domains, Hardware, Services, Facilities, Other) are placeholders, also fixed in a DB CHECK, so changing them needs a migration.

**Verification (actual results)**
- All 147 unit tests pass (`tsx`).
- NOT run: `npm ci`, `prisma generate`, `tsc --noEmit`, `next build`, `prisma migrate`, any database or browser. Pages and actions have never been compiled.

**Risks to check first with a toolchain**
- `isUnique()` reads Prisma's `meta.target`; confirm it contains `nameKey` for a duplicate on PostgreSQL.
- `VendorFields` receives either a stored row or query-string values; check the types compile.

**Next action:** build, apply all thirteen migrations, then click through: Operations head adds "Acme Hosting"; adding "  acme   hosting " is refused; Finance head sees it read-only (no form, no write); a Technology member opening `/vendors` is redirected; saving from a stale tab is refused; deactivate then reactivate; audit rows contain field names only.

## 27. Phase 7 slice 3 — Purchase requests (2026-11-21, WRITTEN, NOT BUILT, NOT RUN AGAINST A DB)

Scope: PHASES 7 "Purchase requests and approvals"; references the vendor register (section 26). Administrative tracking only: nothing is bought or paid by this app. NOT in this slice (rest of Phase 7): internal service requests, invoice/quotation register, renewal reminders, spending limits or budgets, quotes/attachments, link to the expense register, partial receipt, editing a submitted request.

**Added**
- Models `PurchaseRequest`, `PurchaseEvent` (append-only history), enum `PurchaseStatus`, `Notification.purchaseId`, migration `20261119000000_purchase_requests`. DB CHECKs: estimate 1..100,000,000 minor units; quantity 1..10,000; currency allowlist; title 3+ chars and non-empty justification; APPROVED/REJECTED/ORDERED/RECEIVED carry decidedAt+decidedById; decider and orderer never the requester; REJECTED carries a note; ORDERED/RECEIVED carry orderedAt, orderedById, vendorId and an order reference of 3+ chars; `receivedAt` set exactly when RECEIVED. Vendor FK is RESTRICT (vendors are never deleted).
- `lib/purchases.ts` (pure rules), `lib/purchase-ui.tsx`, `app/purchases/actions.ts` (`submitPurchase`, `actOnPurchase`), pages `/purchases`, `/purchases/new`, `/purchases/[id]`, nav item "Purchases" (everyone), notification links, `ordered`/`received` badge colours.
- Tests: `tests/purchases.test.ts` (11). `npm test` total 158. Mutations that each fail a test: Operations sees unapproved requests; Operations head may order their own; cancel allowed after ordering; requester may approve; inactive vendor accepted.

**Decisions (NOT confirmed by stakeholders)**
- Chain: SUBMITTED -> APPROVED or REJECTED (head of the requester's department, else a Management head, fixed at submission as for leave and expenses; never the requester; rejecting needs a reason) -> ORDERED (Operations head only, never for their own request; must pick an ACTIVE vendor from the register and give an order reference) -> RECEIVED (the requester confirms). The requester may cancel while SUBMITTED or APPROVED, not once ordered.
- Submission is refused if no approver exists or if there is no Operations head other than the requester, so nothing can be stuck.
- Amount is the ESTIMATED TOTAL for the whole quantity (integer minor units + currency). No limits, budgets or cross-currency totals.
- Visible to: the requester; the approving department's heads; and the Operations head only once the request is APPROVED/ORDERED/RECEIVED. Management heads as such, the Finance head, plain members (including Operations members) and the Administrator role see nothing (RULES 2.3, 2.7). Whether Finance should see approved purchases is an open question.
- The requester sees only the vendor NAME; contact details stay in the restricted register (the detail page selects `vendor.name` only). The vendor list for the order form is fetched only for someone who can currently order.
- Vendor is validated server-side (exists, ACTIVE) and the write is status-guarded (`updateMany where status = what was read`); a stale click changes nothing. Create is retry-safe via `clientToken`. Notifications are generic (no item, amount, vendor or reason). Every submit and transition writes a `PurchaseEvent` and an `AuditEvent`.
- Cancelling an APPROVED request does not notify Operations (they lose access to it once cancelled, so a link would dead-end). They simply stop seeing it in "To order".

**Verification (actual results)**
- `tsx --test tests/*.test.ts`: 158/158 pass (147 existing + 11 new). `lib/purchases.ts` type-checks under `tsc --strict` against a stubbed `@prisma/client`. Syntax-only parse of every new/changed `.ts`/`.tsx` file: clean. Model columns vs migration columns cross-checked by script (22 + 8, nullability matches).
- NOT run: `npm ci`, `prisma generate`, project `tsc --noEmit`, `next build`, `prisma migrate` (no PostgreSQL here, so the migration SQL and its CHECKs have not been executed), any browser or database. No npm registry access this session.

**Risks to check first with a toolchain**
- Migration SQL syntax and the CHECKs (apply all fourteen migrations in order to a scratch PostgreSQL 16, then `prisma migrate diff`).
- `data` in `actOnPurchase` is typed `Prisma.PurchaseRequestUncheckedUpdateManyInput` (same pattern as expenses); `vendorId` is assigned from a value narrowed only by a `!`.
- `/purchases/[id]` includes `vendor: { select: { name: true } }`; confirm no other vendor column is ever selected there.

**Next action:** build, apply all fourteen migrations, then click through: a Technology member requests an item; the Technology head approves; the Operations head sees it only after approval, picks a vendor, records an order reference; the requester confirms receipt and sees only the vendor name; the requester cannot approve or order; a second user opening `/purchases/<id>` is redirected; an inactive vendor is refused; an Operations head with no other Operations head cannot submit.

## 28. Phase 7 slice 4 — Internal service requests (2026-11-22, WRITTEN, NOT BUILT, NOT RUN AGAINST A DB)

Scope: PHASES 7 "Internal service requests": a small help desk to Technology or Operations. NOT in this slice: SLA timers or escalation (no scheduler), comments/threads on a request, attachments, categories editable in the UI, request templates, reporting. Remaining in Phase 7: invoice/quotation register, renewal reminders.

**Added**
- Models `ServiceRequest`, `ServiceEvent` (append-only history), enums `ServiceStatus` (OPEN, IN_PROGRESS, RESOLVED, CLOSED, DECLINED, CANCELLED) and `ServicePriority`, `Notification.serviceId`, migration `20261120000000_service_requests`. DB CHECKs: title 3+ chars and non-empty description; assignee never the requester; IN_PROGRESS needs an assignee; RESOLVED/CLOSED carry resolvedAt and a non-empty resolution note; `closedAt` set exactly when CLOSED; DECLINED carries a reason.
- `lib/service-requests.ts` (pure rules), `lib/service-ui.tsx`, `app/service-requests/actions.ts` (`submitService`, `actOnService`, `assignService`), pages `/service-requests`, `/service-requests/new`, `/service-requests/[id]`, nav item "Service requests" (everyone; badge = open items assigned to you), notification links, status badge colours.
- Tests: `tests/service-requests.test.ts` (10). `npm test` total 168. Seven mutations (assignee may be the requester; plain members can read; head handles own request; start without assignee; handler closes for requester; cancel after work started; resolve without note) each fail a test.

**Decisions (NOT confirmed by stakeholders)**
- The CATEGORY decides the handling department (IT support and Access or accounts -> `technology`; Facilities, Office supplies, Other -> `operations`), resolved by slug on the server. Submission is refused if that team has no active head other than the requester.
- Flow: OPEN -> (head assigns) -> IN_PROGRESS (assignee or head starts; needs an assignee) -> RESOLVED (note required) -> CLOSED by the requester, or reopened to OPEN by the requester with a reason. A head may DECLINE an OPEN request with a reason. The requester may cancel only while OPEN.
- Assign/reassign: head of the handling team only, while OPEN or IN_PROGRESS. The assignee is looked up server-side and must be an ACTIVE member of that team and not the requester. Guarded on both status and the previously read assignee.
- Visible to: the requester, the handling team's heads (never on their own request), and the current assignee. Plain team membership, other heads, Management heads as such and the Administrator role see nothing (RULES 2.3, 2.7).
- Only the requester closes; the handler cannot close on their behalf. Writes are status-guarded and create is retry-safe (`clientToken`). Notifications are generic (no title or description); the actor is never notified of their own action. "Handlers" notifications go to the assignee if there is one, otherwise the team's heads.
- The description hint warns against pasting secrets; nothing technical enforces it.

**Verification (actual results)**
- `tsx --test tests/*.test.ts`: 168/168 pass. `lib/service-requests.ts` type-checks under `tsc --strict` with a stubbed `@prisma/client`. Syntax-only parse of every new/changed `.ts`/`.tsx` file: clean. Model columns vs migration columns cross-checked by script.
- NOT run: `npm ci`, `prisma generate`, project `tsc --noEmit`, `next build`, `prisma migrate` (no PostgreSQL), any browser or database. Migration SQL and its CHECKs have never been executed. The shell nav count now makes one more query per page load.

**Risks to check first with a toolchain**
- Migration SQL (apply all fifteen in order, then `prisma migrate diff`).
- `memberships: { some: { departmentId } }` filter on the member list; `user.findUnique` select with nested `memberships`.
- Reopen clears `resolutionNote`/`resolvedAt` to satisfy the CHECK; the earlier note survives only in the event history.

**Next action:** build, apply all fifteen migrations, then click through: a Sales member files "IT support"; the Technology head sees it in the queue, assigns a Technology member; that member starts and resolves with a note; the requester reopens with a reason, then closes after a second resolve; a second Technology member who is not assigned gets redirected from the URL; the Technology head cannot assign themselves their own request; assigning an inactive user or the requester is refused.

## 29. Phase 7 slice 5 — Invoice and quotation register (2026-11-23, WRITTEN, NOT BUILT, MIGRATION RUN ON REAL POSTGRES)

Scope: PHASES 7 "Invoice/quotation and payment-status register". Administrative tracking only: not accounting, not GST, no money moves. NOT in this slice: attachments/scans, tax split, links to purchase requests or expenses, payment-due reminders (no scheduler), editing a record (wrong entries are voided and re-entered), totals across currencies. Remaining in Phase 7: nothing (renewals are section 30).

**Added**
- Models `FinanceRecord`, `FinanceRecordEvent` (append-only history), enums `RecordKind` (INVOICE, QUOTATION) and `RecordStatus` (OPEN, PAID, ACCEPTED, DECLINED, VOID), migration `20261121000000_finance_records`. Unique `(vendorId, kind, referenceKey)`. DB CHECKs: amount 1..100,000,000 minor units; currency allowlist; status fits kind; invoice has a due date and no range runs backwards; OPEN carries no settler, every other status carries settledAt+settledById; payment reference (3+ chars) and paidAt exist exactly when PAID; DECLINED/VOID carry a note.
- `lib/finance-records.ts` (pure rules), `lib/finance-record-ui.tsx`, `app/invoices/actions.ts` (`createRecord`, `actOnRecord`), pages `/invoices` (Open / Overdue / Settled / All, type filter, pagination, outstanding total per currency), `/invoices/new`, `/invoices/[id]`, nav item "Invoices & quotes", badge colours `lv-accepted`, `lv-void`.
- Tests: `tests/finance-records.test.ts` (10). `npm test` total 178. A mutation (Operations head may manage) fails 3 tests.

**Decisions (NOT confirmed by stakeholders)**
- Manage: head of Finance & Administration only. Read: that head and the head of Operations (same readers as the vendor register). Plain members, Management heads as such and the Administrator role see nothing (RULES 2.3, 2.7). A refused write is audited as `record.write` / `denied`. No notifications are sent.
- Invoice: OPEN -> PAID (payment reference required) or VOID (reason). Quotation: OPEN -> ACCEPTED, DECLINED (reason) or VOID (reason). All other states are final. Writes are status-guarded (`updateMany where status = what was read`).
- Records only for an ACTIVE vendor, looked up server-side. The detail page selects the vendor name only (contact details stay in the vendor register). Create is retry-safe via `clientToken`; a duplicate number per vendor+type is refused (checked first, then by the unique index).
- "Overdue" (open invoice past due) and "Expired" (open quotation past valid-until) are computed at read time in `APP_TZ`, never stored.

**Verification (actual results)**
- `npm test`: 178/178 pass.
- All 16 migrations applied in order to a real PostgreSQL 16 (scratch cluster, since stopped). New table accepted valid rows; 9 deliberately bad statements were rejected (duplicate vendor+kind+reference, invoice without due date, zero amount, unknown currency, due before issue, accept on an invoice, short payment reference, void without note, deleting a vendor that has records).
- `tsc --noEmit`: the only errors in new files come from the Prisma client not being generated (`Prisma.PrismaClientKnownRequestError`, `Prisma.FinanceRecord*Input`, implicit-any callbacks), the same class as in every earlier slice.
- NOT run: `prisma generate` (the Prisma engine host returned 403 in this sandbox, also with `--no-engine`), `next build`, `prisma migrate diff`, any browser or database-backed page.

**Risks to check first with a toolchain**
- `orderBy dueDate {sort, nulls}` and `groupBy` with `_sum`/`_count` in `/invoices`.
- `where: { vendorId_kind_referenceKey: {...} }` compound-unique name generated by Prisma.
- `@db.Date` columns round-trip as UTC-midnight `Date`s; `fmtDate` and the overdue badge assume that.
- `ConfirmSubmit` inside a form with a required textarea (void): check the browser validates before the dialog submits.

**Next action:** on a machine that can fetch Prisma engines: `npm ci && npm run lint && npm run build && npx prisma migrate deploy && npx prisma migrate diff ...`. Click through: Finance head adds an invoice for an active vendor; the same number again is refused; an inactive vendor is refused; mark paid needs a reference; a past due date shows Overdue; void needs a reason and then freezes the record; the Operations head sees the pages read-only; a Technology member is redirected from `/invoices`.

## 30. Phase 7 slice 6 — Renewal register (2026-11-24, WRITTEN, NOT BUILT, MIGRATION RUN ON REAL POSTGRES)

Scope: PHASES 7 "Subscription/domain/hosting renewal reminders". Completes Phase 7 as written. NOT in this slice: a scheduler (reminders are not pushed), email/notifications, editing a renewal (cancel and re-add), attachments, links to expenses or invoices. Never store logins or licence keys.

**Added**
- Model `Renewal`, enums `RenewalCycle` (MONTHLY, QUARTERLY, YEARLY), `RenewalStatus` (ACTIVE, CANCELLED), migration `20261122000000_renewals`. DB CHECKs: name 2..120; category allowlist; amount 1..100,000,000; currency allowlist; reminderDays 1..180; `cancelledAt` set exactly when CANCELLED. Vendor optional, FK RESTRICT.
- `lib/renewals.ts` (pure rules), `app/renewals/actions.ts` (`createRenewal`, `markRenewed`, `cancelRenewal`), pages `/renewals`, `/renewals/new`, `/renewals/[id]`, nav item "Renewals" with a count of renewals that are due soon or overdue.
- Tests: `tests/renewals.test.ts` (5). `npm test` total 183.

**Decisions (NOT confirmed by stakeholders)**
- Manage: head of Operations. Read: heads of Operations and Finance & Administration (same as the vendor register). Everyone else, including admins, is redirected. Refused writes are audited as `renewal.write` / `denied`.
- Reminders are computed at read time in `APP_TZ`: "due soon" from `renewalDate - reminderDays`, "overdue" after the date. The sidebar count is computed in `lib/shell.tsx` for permitted readers only (one extra query for them).
- Mark renewed advances one cycle from the CURRENT date (month-end clamped, e.g. 31 Jan + 1 month = 28/29 Feb), so a late renewal does not drift. Guarded on the date the page showed, so a double click advances once. Cancel is final.

**Verification (actual results)**
- `npm test`: 183/183 pass.
- All 17 migrations applied in order to a real PostgreSQL 16; a valid row was accepted and 6 bad ones rejected (1-character name, unknown category, zero amount, reminder of 181 days, CANCELLED without date, date without CANCELLED).
- `tsc --noEmit`: only errors caused by the ungenerated Prisma client, as before.
- NOT run: `prisma generate` (engine host 403), `next build`, `prisma migrate diff`, any browser or database-backed page.

**Risks to check first with a toolchain:** `where: { renewalDate: x.renewalDate }` on a `@db.Date` column in `markRenewed`; the sidebar query on every page load for Operations/Finance heads.

**Next action:** on a machine with npm + Prisma engines: `npm ci && npm run lint && npm run build && npx prisma migrate deploy && npx prisma migrate diff ...`, then click through Phase 7 end to end. After that, Phase 8 (technology operations) or the Phase 9 hardening pass.

## 31. Phase 8 slice 1 — Technical asset inventory (2026-11-25, WRITTEN, NOT BUILT, MIGRATION RUN ON REAL POSTGRES)

Scope: PHASES 8 "Technical asset inventory". NOT in this slice (rest of Phase 8): deployment/release records, incident records, technical SOPs, GitHub integration beyond a link (GitHub stays the source of truth for code), asset relationships/dependencies, renewals link, history view.

**Added**
- Model `TechAsset`, enum `AssetStatus` (ACTIVE, RETIRED), migration `20261123000000_tech_assets`. `nameKey` unique. DB CHECKs: name 2..120; type and environment allowlists; `url` must start with http(s)://.
- `lib/assets.ts` (pure rules + `findSecret`), `app/assets/actions.ts` (`createAsset`, `updateAsset`, `setAssetStatus`), `app/assets/asset-form.tsx`, pages `/assets`, `/assets/new`, `/assets/[id]`, nav item "Technical assets" (Technology members only).
- Tests: `tests/assets.test.ts` (5). `npm test` total 188.

**Decisions (NOT confirmed by stakeholders)**
- Read: any member of Technology. Manage: the Technology head. Everyone else, including Management heads and the Administrator role, is redirected (RULES 2.3, 2.7). Refused writes are audited as `asset.write` / `denied`.
- SECRETS ARE NEVER STORED (PHASES 8 acceptance). `findSecret` refuses private keys, cloud/GitHub/Slack/API keys, signed tokens, URLs with credentials and "password/secret/token: value" phrasing in name, link and notes. It is a heuristic, not a guarantee: ordinary notes such as "Credentials are in the team vault" pass on purpose. On a refused create the notes and link are not echoed back into the query string.
- Never deleted, only retired. Owner is optional and must be an ACTIVE Technology member (checked server-side). Edits are guarded by the `updatedAt` the form was loaded with. Audit events record changed field names only.
- Links are re-validated with `safeHttpUrl` at render and opened with `rel="noopener noreferrer nofollow"`.

**Verification (actual results)**
- `npm test`: 188/188 pass.
- All 18 migrations applied in order to a real PostgreSQL 16; a valid asset was accepted and 5 bad ones rejected (duplicate name key, 1-character name, unknown type, unknown environment, `javascript:` link).
- `tsc --noEmit`: only errors caused by the ungenerated Prisma client.
- NOT run: `prisma generate` (engine host 403), `next build`, `prisma migrate diff`, any browser or database-backed page.

**Risks to check first with a toolchain:** `memberships: { some: { department: { slug } } }` owner filter; `AssetFields` receives either a stored row or query-string values; the secret heuristic may flag legitimate notes (tune from real use).

**Next action:** build and click through: Technology head adds "Prod API" (Server, Production); a note with `password: hunter2` is refused; a Technology member sees it read-only; a Sales member is redirected from `/assets`; stale save is refused; retire and reactivate. Then Phase 8 slice 2 (deployment/release records) or incident records.

## 32. Phase 8 slice 2 — Incident records (2026-11-26, WRITTEN, NOT BUILT, MIGRATION RUN ON REAL POSTGRES)

Scope: PHASES 8 "Incident records"; acceptance "incident history is traceable". NOT in this slice (rest of Phase 8): deployment/release records, technical SOPs, GitHub integration. Also not done: severity change after reporting (add a note), SLA timers, notifications or escalation (no scheduler), post-incident review template, linking an incident to a release.

**Added**
- Models `Incident`, `IncidentEvent` (append-only), enums `IncidentSeverity` (LOW..CRITICAL), `IncidentStatus` (OPEN, INVESTIGATING, MITIGATED, RESOLVED), migration `20261124000000_incidents`. DB CHECKs: title 3..120 and non-empty description; INVESTIGATING/MITIGATED need an assignee; RESOLVED carries resolvedAt and a non-empty resolution note, every other status carries no resolvedAt. Asset FK RESTRICT.
- `lib/incidents.ts` (pure rules), `lib/incident-ui.tsx`, `app/incidents/actions.ts` (`reportIncident`, `actOnIncident`, `assignIncident`), pages `/incidents` (Open / Assigned to me / Resolved / All, pagination), `/incidents/new`, `/incidents/[id]`, nav item "Incidents" with a count of unresolved incidents assigned to you (plus unassigned ones for the head).
- Tests: `tests/incidents.test.ts` (6). `npm test` total 194.

**Decisions (NOT confirmed by stakeholders)**
- Read, report and add notes: any Technology member. Assign and reopen: the Technology head. Start, mitigate, resolve: the head or the current assignee. Everyone else (Management heads, Administrator role, other departments) is redirected.
- Flow: OPEN -> INVESTIGATING (needs an assignee) -> MITIGATED (note) -> RESOLVED (note, kept as the resolution); INVESTIGATING may resolve directly; RESOLVED -> INVESTIGATING only by the head with a reason. Nothing is deleted. Every report, assignment, transition and note is an `IncidentEvent` plus an `AuditEvent`. Status writes are guarded on the status read; a stale click changes nothing. Create is retry-safe via `clientToken`.
- Secrets: title, description and every note go through the asset inventory's `findSecret`. On a refused report the description is not echoed into the query string.
- The affected asset must be ACTIVE at report time.

**Verification (actual results)**
- `npm test`: 194/194 pass.
- All 20 migrations applied in order to a real PostgreSQL 16; a valid report -> investigate -> resolve sequence and an event row were accepted, and 6 bad statements were rejected (2-character title, blank description, unknown severity, MITIGATED without assignee, blank resolution note, OPEN carrying resolvedAt).
- `tsc --noEmit`: only errors caused by the ungenerated Prisma client.
- NOT run: `prisma generate` (engine host 403), `next build`, `prisma migrate diff`, any browser or database-backed page.

**Risks to check first with a toolchain:** the sidebar count's `OR` with a conditional spread; `Prisma.IncidentUncheckedUpdateManyInput` typing with nullable resolution fields; `textForm` renders several forms with distinct textarea ids on one page.

**Next action:** build and click through: a Technology member reports an incident; a note containing `password: x` is refused; the head assigns Alice; Alice starts, mitigates, resolves with a note and sees the duration; Bob (not assigned) can only add notes; the head reopens; a Sales member and the Administrator are redirected from `/incidents`. Then Phase 8 slice 3 (deployment/release records) or SOPs.

## 33. Phase 8 slice 3 — Deployment/release records (2026-11-27, WRITTEN, NOT BUILT, NOT RUN AGAINST A DB)

Scope: PHASES 8 "Deployment/release records". GitHub stays the source of truth for code (only a commit id and a link are kept). This app deploys nothing; it records what people say they did. NOT in this slice (rest of Phase 8): technical SOPs, GitHub integration beyond a link. Also not done: linking a release to an incident, a "releases" tab on the asset page, a four-eyes rule for Production, editing a record (add a note, or plan a new one), scheduled/notified releases (no scheduler).

**Added**
- Models `Release`, `ReleaseEvent` (append-only), enum `ReleaseStatus` (PLANNED, DEPLOYED, FAILED, ROLLED_BACK, CANCELLED), migration `20261125000000_releases`. DB CHECKs: version 1..60 chars and non-empty summary; environment allowlist; commit id `^[0-9a-f]{7,40}$`; link starts http(s)://; DEPLOYED/ROLLED_BACK carry deployedAt+deployerId and PLANNED/FAILED/CANCELLED carry neither; FAILED/CANCELLED/ROLLED_BACK carry a non-empty note. Asset FK RESTRICT (assets are never deleted).
- `lib/releases.ts` (pure rules), `lib/release-ui.tsx`, `app/releases/actions.ts` (`createRelease`, `actOnRelease`), pages `/releases` (Planned / Deployed / Failed or rolled back / All, pagination), `/releases/new`, `/releases/[id]`, nav item "Releases" (Technology members only).
- Tests: `tests/releases.test.ts` (6). `npm test` total 200.

**Decisions (NOT confirmed by stakeholders)**
- Read, plan and add notes: any Technology member. Record an outcome (deploy, fail, cancel, roll back): the Technology head or the person who created the record. Everyone else, including Management heads and the Administrator role, is redirected (RULES 2.3, 2.7).
- Flow: PLANNED -> DEPLOYED | FAILED | CANCELLED; DEPLOYED -> ROLLED_BACK. FAILED, CANCELLED and ROLLED_BACK are final; a fix is a new record. Fail, cancel and roll back need a note; deploy may have one.
- Environment is looked up from the asset on the server and copied into the record (not taken from the form), so history survives asset edits. Only ACTIVE assets can be released.
- Secrets: version, summary, link and every note go through `findSecret`. On a refused create the summary is not echoed back into the query string. Link re-validated with `safeHttpUrl` at render, opened with `rel="noopener noreferrer nofollow"`.
- Status writes are guarded on the status read (`updateMany`), so a stale click changes nothing. Create is retry-safe via `clientToken`. Missing and forbidden IDs get the same redirect. Every plan and transition writes a `ReleaseEvent` and an `AuditEvent`.

**Verification (actual results)**
- `tsx --test tests/*.test.ts`: 200/200 pass (194 existing + 6 new). Five mutations (any member may record outcomes; rollback allowed from PLANNED; fail without a note; no secret check on version/summary; deploy allowed from FAILED) each fail a test.
- `lib/releases.ts` type-checks under `tsc --strict`; the only errors are the missing `@prisma/client` in OTHER files it imports. Syntax-only parse of every new/changed `.ts`/`.tsx` file: clean. Model columns vs migration columns cross-checked by script (15 + 8, nullability matches).
- NOT run: `npm ci`, `prisma generate`, project `tsc --noEmit`, `next build`, `prisma migrate` (no PostgreSQL in this sandbox, so the migration SQL and its CHECKs have never been executed), any browser or database. The `.tsx` pages and server actions have never been compiled.

**Risks to check first with a toolchain**
- Migration SQL syntax and the CHECKs (apply all 21 migrations in order to a scratch PostgreSQL 16, then `prisma migrate diff`).
- `Prisma.ReleaseUncheckedUpdateManyInput` typing (same pattern as incidents); `asset!.environment` after a `fail()` that returns `never`.

**Next action:** build and apply migrations, then click through: a Technology member plans "v1.4.2" for an active asset and the environment matches the asset; a second Technology member can only add notes; the creator records it as deployed and the history shows who and when; roll back needs a note; a failed record is frozen; a note containing `password: x` is refused; a Sales member and the Administrator are redirected from `/releases`. Then Phase 8 slice 4 (technical SOPs) or the Phase 9 hardening pass.

## 34. Phase 8 slice 4 — Technical SOPs (2026-11-28, WRITTEN, NOT BUILT, NOT RUN AGAINST A DB)

Scope: PHASES 8 "Technical SOPs". Completes Phase 8 as written. **No new module and no migration.** The Company Hub already has a "Policy / SOP" type with department audiences, draft/publish/archive, versions and search (section 15), so a separate SOP system would duplicate it (RULES 1.11, 1.12). Technical SOPs are hub items of type POLICY addressed to the Technology department.

**Added**
- `techContentSecretProblem()` in `lib/assets.ts` (pure): content whose audience is DEPARTMENTS and includes the `technology` slug has its title and body run through `findSecret`. `saveContent` (`app/hub/actions.ts`) calls it on create and edit; department slugs come from the database, not the form. Other audiences are not checked (a stricter check on HR or Sales policies would produce false positives such as "password is required").
- Hub list: optional `?dept=<slug>` filter (slug pattern-validated, ANDed with `visibleContentWhere`, so it can never reveal anything extra); the search form and pager keep it.
- Nav: "Technical SOPs" for Technology members, linking to `/hub?type=POLICY&dept=technology`.
- Tests: `tests/sops.test.ts` (2). `npm test` total 202.

**Decisions (NOT confirmed by stakeholders)**
- Who may write or publish a Technology SOP is unchanged hub policy: only the head of Technology (department-restricted content needs the head of EVERY audience department); Administrator alone grants nothing. Technology members read published SOPs; the Management head and other departments do not.
- The secret check is a heuristic safety net, not a guarantee (it needs `api_key`, not "api key"). Existing hub items saved before this change are not rescanned. Body text is plain text, rendered escaped.

**Verification (actual results)**
- `tsx --test tests/*.test.ts`: 202/202 pass. Mutations: checking every department, and checking the title only, each fail a test. Checking scope ALL as well did NOT fail one: it is an equivalent change, because an ALL audience has no department slugs.
- Syntax-only parse of every changed `.ts`/`.tsx` file: clean.
- NOT run: `npm ci`, `prisma generate`, project `tsc --noEmit`, `next build`, any database or browser.

**Risks to check first with a toolchain:** the `audiences: { some: { department: { slug } } }` filter inside `AND`; the `Technical SOPs` nav link is never marked active because the nav compares paths without the query string.

**Next action:** build, then click through: the Technology head drafts a POLICY addressed to Technology; a body containing `password: x` is refused on create and on edit; publish; a Technology member finds it under "Technical SOPs"; a Sales member sees neither the item nor a nav link and gets nothing from `/hub?dept=technology`. After that, Phase 9 hardening (DB-backed authorization tests, restore exercise, monitoring) is the next phase and needs a machine with Postgres.

## 35. Phase 9 start — document restore and rollout plan (2026-11-29, WRITTEN, SCRIPT TESTED ONLY WITH A FAKE DOCKER)

Scope: the parts of PHASES 9 that need no database: closing the "restore.sh does not restore documents" gap (sections 24) and writing the rollout, rollback and known-limitations document. NOT done: DB-backed authorization tests, a restore exercise, monitoring and error reporting, performance and accessibility review, UAT. All of those need a machine with Docker, Postgres and the Prisma engines.

**Changed**
- `restore.sh [db.sql.gz] [documents.tar.gz]`: validates both files before touching anything (`gzip -t`, `tar tzf`); saves the current database to `backups/pre-restore-<stamp>.sql.gz` first (a failed dump is a warning, not a stop); loads the dump with `ON_ERROR_STOP=1` and, on any failure, leaves the app stopped with a message; when an archive is given, empties the document volume and extracts it in a throwaway container from the app image (same volume, same user); warns when no archive is given.
- `DEPLOY.md` operations table and documents section updated. New `docs/ROLLOUT.md`: pre-launch checks, stakeholder decisions to confirm (table pointing at the sections above), rollout order, rollback table, known limitations.

**Verification (actual results)**
- `bash -n restore.sh`: clean. Run against a FAKE `docker` that records its arguments: with a dump and an archive the sequence is info, safety dump, stop app, drop/create, load, document restore, start app; a bad archive exits before any docker call that changes state; answering anything but "yes" exits before stopping the app.
- NOT verified: real Docker. In particular `docker compose run --rm --no-deps -T --entrypoint sh -v <abs path>:... app -c ...`, that the `node` user can delete and write in a fresh `docdata` volume, and that `find ... -delete` followed by `tar` leaves files readable by the app. No shellcheck here.

**Next action:** on the VM or a laptop with Docker: run Part 1 of `docs/ROLLOUT.md` end to end, including a real restore of a dump and a documents archive, then fix whatever the first build reports. That is the single most valuable next step; adding more features before it only adds more unverified code.

## 36. Email notifications, multi-department people, UI refresh (2026-11-08, WRITTEN, NOT BUILT, NOT RUN AGAINST A DB)

Scope: SMTP email copies of in-app notifications; admin screens that put one person in several departments; a visual refresh; and the home page ("My work") rebuilt, because `app/page.tsx` in the uploaded snapshot was a byte-for-byte copy of the Documents page.

**Decisions**
- Email: the `Notification` table is the outbox (`emailStatus` PENDING/SENDING/SENT/FAILED/SKIPPED, default PENDING), so none of the ~40 notification call sites changed. `instrumentation.ts` starts a worker (every 15 s) that groups pending rows per person into ONE email, retries 5 times (1, 2, 4, 8 min), never mails anything older than 24 h, skips rows already read in-app or for people who opted out, and releases rows stuck in SENDING after 5 min. The migration marks every existing notification SKIPPED so nothing is mailed in a burst on first deploy.
- No `nodemailer`: the sandbox had no network, so `lib/mail.ts` is a small dependency-free SMTP client (implicit TLS, STARTTLS, AUTH PLAIN/LOGIN, RFC 2047 subjects, multipart text+HTML). It refuses to send the password unencrypted unless `SMTP_ALLOW_INSECURE_AUTH=true`. Config is environment-only (never in the DB). Swapping in nodemailer later only means replacing `sendMail`.
- Email content follows RULES 3: generic title plus a link, never the item; the text says an email is not an acknowledgement.
- Departments: the schema already allowed many memberships, and permission code already handled them. The gap was admin UI. Added the member / head / primary editor (`lib/membership-editor.tsx`), `normalizeMemberships` (pure, tested), `/admin/users/[id]`, audit event `user.departments`, and a warning when a change leaves a department with no active head. Plain membership still grants no access to other people's work.
- Per-person switch in Account settings (`User.emailNotifications`); admin page `/admin/email` shows status (no password), sends a test to the admin's own address (rate limited), queue counts, failures, Retry.
- UI: tokens rewritten (slate neutrals plus the brand teal `#0f766e`, all text pairs checked WCAG AA in light and dark), sidebar grouped into sections, top bar with department tags, bell and light/dark/system toggle, redesigned dashboard, department tags in people lists.

**Verification (actual results)**
- `tsx --test tests/*.test.ts`: 240 pass, 0 fail (includes 17 SMTP tests against a local fake server with real STARTTLS and implicit TLS handshakes, plus membership and email-policy tests).
- All 205 TS/TSX files parse with the TypeScript compiler (syntax only); every import and named export in the touched files resolves.
- CSS checked in a static harness (Chromium) in light, dark and 390 px mobile: no horizontal overflow.
- NOT verified: `npm install`, `tsc`, `next build`, the Prisma migration, any page against a real database, or a send to a real SMTP provider. `experimental.instrumentationHook` is required by Next 14.2 and is set in `next.config.mjs`.

**Next action:** on a machine with Docker: build, run the migration, sign in as admin, open Administration → Email and send a test, add a person to two departments, then fix whatever the first build reports.

## 37. V2 start — Phase 1.2 slice 1: button-level loading and duplicate-submit prevention (2026-11-08)

Scope: first slice of the V2 roadmap (`docs/PHASES.md`, "EAKOS V2", Phase 1 → 1.2). NOT in this slice: global page-progress bar, toast notifications, file-upload progress, dashboard revamp (1.3), and all of V2 Phases 2-10.

**Added / changed**
- `lib/submit-button.tsx`: `SubmitButton` (client) built on `useFormStatus`. While its form is submitting it is disabled, shows the `.spin` spinner, sets `aria-busy`, and may show a `pendingLabel`. The caller cannot override `type`.
- All 98 submit buttons in 47 files (`app/**/page.tsx`, `lib/*.tsx`) now use it (mechanical conversion; one multi-line case in `app/hub/[id]/page.tsx` by hand).
- `lib/confirm.tsx` rewritten: the confirm button shows pending state, Cancel and Escape are blocked while the action runs, and the dialog closes itself when the action ends without leaving the page (previously it could stay open over the refreshed page).
- Left as they were (own pending state via `onSubmit`): `app/login/page.tsx`, `lib/hub-form.tsx`.
- `tests/submit-button.test.ts` (+2): fails if a raw `<button type="submit">` or untyped `<button>` appears outside the allow-list, and source-checks `SubmitButton`. `npm test` total 242.

**Finding:** `useFormStatus` is NOT in react-dom 18.3.1; it exists only inside Next's App Router React build. `tsc` passes (types include it) but the component cannot be rendered in bare Node, so it has no unit render test. Do not "fix" this by upgrading React without testing.

**Verification (actual results)**
- First run in this project where the whole thing was executed together: `npm ci`, `prisma generate --no-engine`, `tsc --noEmit` clean, `next build` succeeds (47 pages), `npm test` 242/242 (baseline before changes: 240/240, tsc clean, build OK).
- Real Chromium against `next start` using a throwaway static probe page (deleted afterwards): button disabled + spinner + "Saving…" while pending; a second click during pending produced exactly ONE POST; button restored afterwards; confirm dialog button and Cancel disabled while pending, Escape ignored while pending, dialog closed on completion, one POST.
- NOT verified: any real page or server action against a database (Prisma engines still unavailable here, so everything from sections 14-36 remains database-unverified); the 98 converted buttons were verified by type-check, build and the source-scan test, not clicked one by one.

**Next action:** create the `v2` branch before merging this (V2 plan: V1 stays stable), run the DB click-throughs from sections 14-36 on a machine with Docker/Postgres, then V2 Phase 1.2 slice 2 (success/error toasts replacing `?ok=`/`?error=` banners, navigation progress bar), then 1.3 dashboard.

## 38. V2 Phase 1.2 slice 2 — success toasts and navigation progress bar (2026-11-08)

Scope: V2 roadmap Phase 1.2 ("success notifications", "global page loading indicators"). NOT in this slice: file-upload progress, table loading states beyond existing `loading.tsx` skeletons, dashboard revamp (1.3).

**Added / changed**
- `lib/toast.tsx` `SuccessToast` (client): shown for `?ok=`. Role `status`, close button, auto-hides after 6 s, and removes only the `ok` parameter from the URL (`history.replaceState`) so a refresh does not replay it and other parameters survive. `Flash` (`lib/task-ui.tsx`, used by 54 pages) now renders it for success.
- DECISION: errors (`?error=`) stay as the inline `Alert` next to the form (persistent, `role=alert`, form values preserved in the query string). Only successes became toasts.
- `lib/nav-progress.tsx` + `lib/nav-progress-logic.ts` (pure, unit tested): thin top bar mounted once in `app/layout.tsx`. Starts on clicks that begin an in-app navigation (internal link, different path or query; ignores modified clicks, new tab, download, hash-only, other origins, `mailto:`/`javascript:`), stops when path or query changes, on `popstate`, or after 15 s.
- CSS: `.nav-progress`, `.toasts`, `.toast` (reduced-motion respected).
- Tests: `tests/nav-progress.test.ts` (4). `npm test` total 246.

**Lessons**
- The click listener must use the CAPTURE phase: Next's `<Link>` calls `preventDefault()` before the event reaches `document`, so a bubbling listener that honours `defaultPrevented` never fires. (Found by browser test, not by unit test.)
- A GET `<form>` is a full document load and Next streams the shell at once, so no progress bar can live across it; a first attempt to handle GET submits was removed as dead code. POST server-action forms are covered by `SubmitButton`.
- Playwright `click()` waits for the navigation it causes; use `no_wait_after=True` when observing in-flight state.

**Verification (actual results)**
- `tsc --noEmit` clean, `next build` succeeds (47 pages), `npm test` 246/246.
- Real Chromium against `next start` with a throwaway probe page (deleted, middleware restored): toast text and `role=status`, `ok` removed from the URL while other params stayed, no toast after refresh, dismiss works, auto-hide at 6 s, `?error=` renders inline and produces no toast; progress bar idle, ON during a slow link navigation, OFF on arrival, OFF for Ctrl-click and for a POST action form; Back during a load clears it.
- NOT verified: behaviour on real pages with a database (same limitation as sections 14-37); screen-reader announcement of the toast was not tested with an actual screen reader; the bar was not checked in dark mode or on a phone viewport.

**Next action:** V2 Phase 1.3 dashboard revamp (role-aware widgets: employees, active projects, open leads, pending tasks, upcoming holidays, pending approvals, outstanding invoices, active incidents), keeping every widget behind the existing access rules; or first run the database click-throughs from sections 14-36.

## 39. Fix: "My work" opened a different page (2026-11-08)

Symptom: the home page (`/`, nav "My work") showed another module's page. In the uploaded snapshot `app/page.tsx` was a copy of the Vendors page and `app/page.tsx.broken-backup` a copy of Documents (it imported `./actions`, which does not exist beside `app/page.tsx`). This is the same defect MEMORY 12 and 14 describe as fixed, so the file was overwritten again outside this history.
Fix: `app/page.tsx` rebuilt as the real dashboard: six tiles (open, overdue, due in 7 days, blocked, handovers awaiting your response, unread notifications) plus a "Next up" list of 5 tasks. Counts use `visibleTaskWhere` and the same filters as `/tasks`, so a tile and its list agree; each tile links to the filtered list.
Tests: `tests/home-page.test.ts` (2): home must say "My work", must not import `./actions`, must not equal any other `app/*/page.tsx`, and its links must point to existing pages. `npm test` total 248.
Verified: `tsc --noEmit` clean, `next build` OK, tests pass. NOT verified: the page against a database or in a browser (no DB here).
Do NOT "fix" it by changing the import to `./documents/actions`: that only makes a Documents copy compile.

## 40. V2 Phase 1.3 — dashboard revamp (2026-11-08)

Scope: V2 roadmap 1.3. "My work" (`/`) keeps its six personal task/handover/notification tiles and gains role-aware sections. NOT in this slice: service availability (there is no monitoring to read; do not fake it), a company-wide activity feed, charts.

**Added / changed**
- `lib/dashboard.ts` (pure): `visibleWidgets(user)`, `approvalQueues(user)`, `leaveReviewWhere(user)`, `outstandingLabel`, `severeNote`. No new permissions: each widget is gated by the module's own helper (`isSalesMember`, `canViewRecords`, `canViewAssets`) and counted with the module's own `where` (`visibleProjectWhere`, `visibleLeadWhere`, `expenseWhere(..,"review"|"pay")`, `purchaseWhere(..,"review"|"order")`, the /leave "To decide" filter).
- `app/page.tsx`: new sections "Waiting on your decision" (heads only; leave, expenses, purchases, plus "to pay" for the Finance head and "to order" for the Operations head), "Company" tiles (People and Active projects for everyone; Open leads for Sales; Outstanding invoices for Finance/Operations heads, per currency, never summed across currencies; Active incidents for Technology), "Upcoming holidays" (next 3) and "Recent activity" (the person's OWN last 5 notifications, generic titles, linked via `notificationPath`). A restricted widget is neither rendered nor queried.
- `app/globals.css`: `.dash-cols` two-column layout, stacked under 52rem.
- `tests/dashboard.test.ts` (14). `npm test` total 262.

**Decisions**
- "Recent activities" is the person's own notification feed, not an audit feed: audit events include other people's actions and have no per-viewer access rule yet.
- "Pending tasks" is the existing Open tasks tile; "Pending approvals" is the decision list above.
- People count = active users, same audience as the Directory page (every signed-in user).

**Verification (actual results)**
- `prisma generate --no-engine` types only (engine download blocked by the sandbox proxy, so a placeholder engine path was used for generation). `tsc --noEmit` clean, `next build` succeeds, `npm test` 262/262 (baseline before changes 248/248). Mutation check: showing incidents to everyone made 3 dashboard tests fail.
- NOT verified: the page against a database or in a browser (no Postgres or Prisma engine here), so the queries (`groupBy`, `notification` select, `holiday` range) have only been type-checked. Same limitation as sections 14-39.

**Housekeeping found, not changed:** the zip contains stray files at the repo root (`o docker compose ps`, `tore docker-compose.yml`, two `docker-compose.yml.*backup` files) and `app/page.tsx.broken-backup`. They look like shell typos and old copies; delete after checking.

**Next action:** run the DB click-throughs from sections 14-36 on a machine with Docker, and open `/` as an ordinary member, a Sales intern, the Sales head, the Finance head and a Technology member to confirm each sees only their widgets. Then V2 Phase 2.1 (employee management) or 1.2's remaining file-upload progress.

## 41. V2 Phase 2.1 slice 1 — employee directory and profiles (2026-11-08)

Scope: searchable directory, profile page, designation and joining date. NOT in this slice: employee activity overview, per-person access management beyond the existing admin screens, role definitions, HR-head editing of profiles, bulk import.

**Added / changed**
- Schema: `User.designation` (optional, 1-80 chars, DB CHECK) and `User.joinedOn` (optional date); migration `20261202000000_employee_profile`.
- `lib/employees.ts` (pure): `parseFilters`, `directoryWhere`, `canSeeInactive`, `canViewProfile`, `validateProfile`, `tenureLabel`.
- `/directory`: search (name, email, designation, case-insensitive), department filter, status filter, joining date column, 25 per page. `/directory/[id]`: profile (designation, departments, joined + tenure, status).
- `/admin/users/[id]`: Profile card; `updateProfile` action (admin only, no-op saves write nothing, audited as `user.profile` with before/after).

**Decisions**
- Audience unchanged: every signed-in user sees active people's name, email, designation, departments, joining date. Deactivated people are listed only for Administrators and the HR head; a status filter anyone else sends falls back to Active, and their profile URL redirects.
- Only Administrators edit profiles for now (same screen as departments). Whether the HR head should is an open question.
- Joining date may be up to 90 days ahead (people added before they start) and not before 1980-01-01.

**Verification (actual results)**
- `tsc --noEmit` clean, `next build` succeeds, `npm test` 273/273 (262 before).
- First real-database check in this project's recent sessions: Postgres 16 was available. All migrations applied in order with `ON_ERROR_STOP` and no error; the new columns and CHECK exist; an empty designation is rejected and a valid one accepted.
- NOT verified: the pages and `updateProfile` against Prisma (engine download blocked), and in a browser. Search `contains/insensitive` and the `AND` filters are type-checked and unit-tested as plain objects only.

**Next action:** click through as a member (search "sales", filter by department, `?status=ALL` must still show active only, open a deactivated person's URL: redirected), then as admin set a designation and joining date and confirm the audit row. Then Phase 2.2 (project ownership and member roles).

## 42. V2 Phase 2.2 — project owners and member roles (2026-11-08)

Scope: PHASES 2.2. NOT in this slice: changing a project's owner after creation, per-role permissions (a role is a label; access still comes from owner / member / department head), an "administrator may modify any project" override (RULES 2.7: the Administrator role alone grants nothing; owner and department head manage).

**Root cause of the confusing labels:** `ProjectMember` had no role at all. The page printed a hard-coded "Member" for everyone and "Delivery owner" for the owner, so no real role could ever be shown.

**Added / changed**
- Models `ProjectRole` (name, unique `nameKey`, active, sortOrder) and `ProjectMember.roleId` (required, FK RESTRICT); migration `20261203000000_project_roles`. It seeds Project Manager, Developer, Designer, Tester, Reviewer, Stakeholder, Member and backfills every existing member to "Member".
- `lib/project-roles.ts` (pure): `validateRoleName`, `roleNameKey`, `canAssignRole`, `peopleRows`, `OWNER_LABEL`.
- Project page People list: owner first, always "Project owner" (it is `Project.ownerId`, never a member row); each member shows the role stored on their membership record; owner/head get a role selector per member and a role field when adding. New action `changeMemberRole` (owner or department head, project open, active role only, no-op writes nothing, audited `project.member_role`). `addMember` now requires an active role. Duplicates stay impossible (unique `[projectId, userId]`, plus the owner cannot be added).
- `/admin/project-roles` (Administrators): add, rename, retire/restore. Roles are never deleted (FK blocks it and no delete action exists), so retired roles still display on existing members and show as "(retired)" in the selector. The name "Project owner" is reserved.
- Nav: Administration → Project roles. `tests/project-roles.test.ts` (9). `npm test` total 282.

**Verification (actual results)**
- `tsc --noEmit` clean, `next build` succeeds, `npm test` 282/282.
- Real Postgres 16: all migrations up to 2.1 applied, a project with one member inserted, then the new migration applied: member became "Member", 7 roles seeded, a duplicate name key (`developer ` vs `Developer`) rejected, deleting an in-use role rejected by the FK.
- NOT verified: the pages and actions through Prisma (engine download blocked) or in a browser.

**Next action:** click through: owner adds a person as Developer, changes them to Reviewer (page shows Reviewer, audit row written); a plain member sees no selectors; admin retires Reviewer (existing member still shows it, add form no longer offers it); try a posted role id of a retired role (refused). Then Phase 2.3/2.4 (lead owner = creator, search and filters).

## 43. V2 Phase 2.3 and 2.4 — lead owner = creator, lead search and filters (2026-11-08)

**2.3 Lead ownership**
- The creator is always the owner. The owner picker is gone from `/leads/new` (page says "You will be the owner"); `createLead` ignores any posted `ownerId` and uses `eligibleSalesUser(user.id)`. The audit event records `metadata.ownerId`; the timeline says "Lead created".
- Reassignment is unchanged and already tracked: `reassignLead` (owner or Sales head, open leads only) writes a timeline `OWNER` entry, notifies the new and previous owner and audits `lead.reassign`.
- DECISION (differs from the spec text): the spec says "Admins can reassign"; the code lets the lead's owner and the SALES HEAD reassign, because the Administrator role alone grants nothing over department data (RULES 2.7). Say if the Administrator should be able to as well.

**2.4 Search and filters**
- `lib/lead-search.ts` (pure): `parseLeadFilters`, `leadFilterWhere`, `searchWhere`, `dayStartUtc`, `isFiltered`. The page always ANDs `visibleLeadWhere(user)` first, so no filter widens access.
- Search: company, contact name, email (case-insensitive contains) and phone (digits only: `+91 98765-43210` is found by `9876543210`). Filters: stage (existing tabs), assigned employee, source, created-from/to (inclusive, in the company timezone `APP_TZ`), follow-up state. Choosing an assigned employee replaces the "My leads" scope.
- Schema: `Lead.contactPhoneDigits` (set at creation) and indexes on `createdAt`, `source`; migration `20261204000000_lead_search` backfills existing rows.

**Known gap:** a lead's contact details cannot be edited after creation yet, so `contactPhoneDigits` is only written by `createLead`. When lead editing is added it must update that column too (a test pins that createLead sets it).

**Verification (actual results)**
- `tsc --noEmit` clean, `next build` succeeds, `npm test` 292/292 (282 before).
- Real Postgres 16: migrations up to 2.2 applied, three leads inserted (formatted phone, no phone, "n/a"), new migration applied: digits backfilled as `919876543210`, empty and non-numeric left NULL.
- NOT verified: the list page and `createLead` through Prisma (engine blocked) or in a browser; `contains/insensitive` and date-range filters are type-checked and unit-tested as plain objects.

**Next action:** click through: Sales intern creates a lead (owner shown as them, no picker; a forged POST with another ownerId still makes them owner); search by phone with a different format, by email fragment, by company; Sales head filters by employee and date range. Then V2 Phase 3 (holidays, HR, employee documents).

## 44. Fix: "My work" was a Documents copy again + V2 Phase 3.1 — holiday calendar (2026-11-08)

**Regression found first.** In this upload `app/page.tsx` was again a byte copy of another module's page (Documents; it imported `./actions`, which does not exist beside it, so `next build` would have failed), and `app/page.tsx.broken-backup` was a stale copy. This is the third time (MEMORY 12, 14/39). `app/page.tsx` was rebuilt from `lib/dashboard.ts` exactly as section 40 describes (six personal tiles, Next up, Waiting on your decision, Company tiles, Upcoming holidays, Recent activity) and the backup file was deleted. `tests/home-page.test.ts` and the source guards in `tests/dashboard.test.ts` pass against it. The overwrite happens outside this history: check `git diff` on `app/page.tsx` before every merge.

**3.1 Holiday management (PHASES V2 3.1)**
- Schema: `Holiday.type` (`HolidayType`: PUBLIC / COMPANY / OPTIONAL, default COMPANY) and `Holiday.recurring`; migration `20261205000000_holiday_types` (existing rows become COMPANY, not recurring; DB CHECK refuses a recurring 29 Feb).
- `lib/holiday-calendar.ts` (pure): `occurrencesForYear`, `filterOccurrences`, `upcomingOccurrences`, `occurrencesInRange`, `monthGrid` (Monday first), `shiftMonth`, `parseCalendarParams`, `calendarHref`. Month view, year view, dashboard, HR overview, leave form and leave detail all expand the SAME rows through these.
- `/holidays`: Month (grid on wide screens, list below, grid hidden under 40rem) and Year (12 month panels) modes replace the year toggle; month/year navigation, Today, name search and type filter that carry across both views. HR head sees Add (date, name, type, "repeat every year") and Edit on each row.
- `/holidays/[id]` (HR head only, redirects others): edit date/name/type/recurrence, and Remove behind the confirm dialog (says a recurring holiday disappears from every year). Actions `addHoliday`, `updateHoliday`, `removeHoliday` each check `canManageHolidays` first, return to a URL built from validated parameters (never a client URL), and write audit events `holiday.add|update|remove` (update stores before/after).

**Decisions**
- Recurring = same month and day in every LATER year, never earlier. A stored row on the same date in a later year overrides the repeat for that year only; that is how "configure holidays for specific years" works (documented in the add form).
- 29 Feb cannot recur (the message tells HR to add each leap year).
- Editing or removing a repeated occurrence edits/removes the stored row it repeats (the list says "Repeats every year from <year>").
- Still informational: holidays do not change leave day counts.
- Removal is a hard delete with an audit event (as before); no archive state was added.

**Verification (actual results)**
- `tsx --test tests/*.test.ts`: 309 pass, 0 fail (292 before; +17 in `tests/holiday-calendar.test.ts`). Mutation check: letting repeats leak into the same/earlier year made 2 tests fail; restored.
- All touched files parse with the TypeScript compiler (syntax only).
- NOT verified: `tsc --noEmit` and `next build` (this sandbox has no `node_modules`, so React/Next/Prisma types are missing and tsc output is only module-not-found noise, also present in untouched files); the migration against Postgres (no `psql` here); any page or action against a database; the calendar in a browser (grid, dark mode, 390 px). The dashboard queries (`groupBy`, `notification`, `holiday` OR filter) are type-unchecked here.

**Not done in 3.1:** dashboard "upcoming holidays" is built, but nothing else from Phase 3 (3.2 employee document library redesign, 3.3 document visibility Private / Employee / Organization) is started.

**Next action:** on a machine with Docker: `npm ci`, `npx prisma migrate deploy`, `tsc --noEmit`, `next build`, then as the HR head add a recurring holiday, view it in a later year, override it for one year, edit and remove; as a member confirm there is no Edit/Add and `/holidays/<id>` redirects. Then V2 Phase 3.2/3.3 (employee documents and visibility).

## 45. V2 Phase 3.2 + 3.3 — employee document library and visibility (2026-11-08)

**Added / changed**
- Schema: `EmployeeDocument.visibility` (`DocumentVisibility`: PRIVATE / EMPLOYEE / ORGANIZATION, DB default EMPLOYEE) and `expiresOn` (optional date), indexes on both; migration `20261206000000_document_visibility` (existing documents become EMPLOYEE, which is exactly who could read them before).
- `lib/documents.ts` (pure): `canReadDocument(user, {subjectId, visibility})` (signature changed from a bare subject id), `documentReadWhere` (Prisma twin), `documentStatus` (derived, never stored), `validateDocMeta`, `parseDocFilters`, `documentFilterWhere`, `inlineHeader`.
- `/documents`: searchable library (file name, note, person), category and status filters, HR-only visibility and person filters, 25 per page, columns for person, category, status, visibility, size, added. `/documents/[id]`: metadata (category, visibility, status, file type and size, uploaded date and by, note), Download, Preview, and for the HR head an edit form (category, expiry, note, visibility) and Remove.
- Upload form: expiry date and a required visibility choice (Employee preselected). New action `updateDocument`; `uploadDocument` stores both fields.
- `/api/documents/[id]?inline=1` serves a preview (inline disposition, audited as `document.preview`); without it, behaviour is unchanged (attachment, audited `document.download`).
- Sidebar: "Documents" for non-HR (count uses `documentReadWhere`), "Employee documents" for the HR head.

**Decisions (NOT confirmed by stakeholders)**
- Private = HR head only, even the employee it is about cannot open it. "Authorized administrators" is read as the HR head because the Administrator role alone grants nothing (RULES 2.7).
- Employee = HR head + the employee it is about (the previous behaviour).
- Organization = every signed-in active employee. This is the widest setting; the form says so. Whether it should be narrower (for example department heads only) is an open question.
- Management of documents is unchanged: HR head only, never about themselves. The file cannot be replaced; add a new one and remove the old.
- Status is derived: valid through the expiry date itself, "expires soon" = today to 30 days ahead, otherwise valid; no expiry date = "No expiry". There is no reminder or notification for expiring documents yet.
- Categories are the existing five kinds; no new categories were added.
- A missing document and a forbidden one both show not-found (page) or 404 (route). Filters are ANDed after the read filter, and HR-only filters are dropped from the URL for everyone else.
- Audit: `document.update` records which fields changed and before/after for category, visibility and expiry, never the note text; visibility and "has expiry" are added to `document.upload`.
- PDF preview opens in a new tab: Caddy sends `X-Frame-Options: DENY`, so no iframe, and the PDF response drops `sandbox` from its CSP (a sandboxed response cannot use the browser's PDF viewer) but keeps `default-src 'none'`, `nosniff` and the exact mime type. Images preview inline through an `<img>` tag.

**Verification (actual results)**
- `tsx --test tests/*.test.ts`: 315 pass, 0 fail (309 before; documents tests 8 to 14). Two mutations (EMPLOYEE readable by anyone; PRIVATE readable by the subject) each fail the read test. All touched files parse (syntax only).
- NOT verified: `tsc`, `next build`, the migration, any page or action against a database, uploads, previews or downloads in a browser, and above all that Chrome shows the PDF preview under the new CSP. This sandbox has no `node_modules`, Postgres or browser session against the app. As before, none of the earlier document risks (multipart body size, volume ownership, redirect inside the route handler) are re-checked.

**Not done in 3.2/3.3:** expiry reminders, replacing a file, version history, a library view for the HR head's own records, per-category permissions, document restore in `restore.sh`.

**Next action:** with Docker: build, apply the migration, then as HR head add a PDF and a PNG with each visibility; as the employee confirm Employee and Organization open and Private is 404 (and an audit `denied`); as another employee confirm only Organization opens; check the PDF preview tab renders; filter by status and search by name. Then the next V2 phase (see PHASES).


## 46. Fix: dashboard overwritten again + V2 Phase 3.4 — Technical SOP opening (2026-11-08)

**Regression (4th time).** `app/page.tsx` in `EAKOS-dev.zip` was again a byte copy of `app/documents/page.tsx`. Rebuilt as the My work dashboard from `lib/dashboard.ts` per section 40 (six personal tiles, Waiting on your decision, Company tiles, Next up, Upcoming holidays, Recent activity); restricted queries sit behind `has(...)`. `app/page.tsx.broken-backup` deleted. Check `app/page.tsx` before every merge. The overwrite happens outside this history.

**3.4 findings.** Technical SOPs are hub items (type POLICY, audience Technology) holding plain text; there are NO files, so storage paths, MIME types, preview and download do not apply. Links checked: hub list -> `/hub/<id>`, nav -> `/hub?type=POLICY&dept=technology`, notification -> `/hub/<id>` (contentId). Defect fixed: `/hub/[id]` redirected to `/hub` with no message when the item was missing, unpublished, archived or for another department, which looks like "the SOP will not open". It now redirects to `/hub?error=` with `HUB_UNAVAILABLE` (same text for missing and forbidden). Test added in `tests/sops.test.ts`.

**Verified:** `tsx --test tests/*.test.ts` 316/316. NOT verified: `tsc`, `next build` (no node_modules here), any DB or browser. Not changed: the nav item is never marked active (path compare ignores the query); stray root files `o docker compose ps`, `tore docker-compose.yml`, `docker-compose.yml.*backup`.

**Next action:** build and click through as a Technology member and a Sales member (above), then V2 Phase 4 (finance invoices and quotations).

## 47. V2 Phase 4.1 slice 1 — clients and draft sales invoices (2026-11-08, WRITTEN, NOT BUILT, NOT RUN AGAINST A DB)

Scope: PHASES 4.1 minus PDF/print. Invoices WE send, as a NEW module beside the vendor register (`/invoices` is invoices we RECEIVE and is untouched; the user left this choice to me). Not in this slice: PDF, download/print, quotations (4.2), templates (4.3), client notification, tax-inclusive pricing, credit notes.

**Added**
- Schema + migration `20261207000000_sales_invoices`: `Client`, `SalesInvoice`, `SalesInvoiceLine`, `SalesInvoiceEvent`, `DocCounter`; enums `ClientStatus`, `SalesInvoiceStatus` (DRAFT, SENT, PARTIALLY_PAID, PAID, CANCELLED; Overdue is derived). DB CHECKs: paid <= total, total > 0, due >= issue, discount/tax 0..10000 bps, line qty and price > 0. Money = integer minor units, quantity = thousandths, rates = basis points.
- `lib/sales-invoices.ts` (pure): `computeTotals`, `parseQuantity`, `parsePercent`, `validateInvoice`, `displayStatus`, `availableInvoiceActions`, `decideInvoice`, numbering (`INV-<year>-0001` from `DocCounter`, one row per year). `lib/clients.ts`: `validateClient`.
- Pages: `/clients` (list + add + deactivate), `/sales-invoices` (view tabs, paging), `/sales-invoices/new`, `/sales-invoices/[id]` (lines, totals, history, send / record payment / cancel), `/sales-invoices/[id]/edit` (drafts only). Nav items "Sales invoices" and "Clients".
- Actions (`app/sales-invoices/actions.ts`): every one starts with `requireManager()`; writes are guarded on status (and on `paidMinor` for payments) inside a transaction; idempotency by `clientToken`; audit `client.create|status`, `sales-invoice.create|edit|send|pay|cancel` (amounts, never notes text).
- Also this session: `app/page.tsx` rebuilt (4th overwrite, section 46).

**Decisions (NOT confirmed)**
- Manage = Finance head; read = Finance + Operations heads (same as vendor register). Admin role grants nothing.
- Maths: line net = qty x price; the invoice discount % applies to every line; tax % is per line, on the discounted amount; each step rounds half up PER LINE and totals are the sum of lines. 100% discount (zero total) is refused. Limits: 10 lines, line <= 1,000,000.00, total <= 10,000,000.00, due within 365 days of issue, qty <= 10000.
- Only a DRAFT is editable; a sent invoice with no payment can be cancelled with a reason; a part-paid one cannot be cancelled. Payments need an amount (<= outstanding) and a reference; no payment deletion or refund yet.
- The form has 10 fixed line slots (no client script); a rejected save returns every typed value in the query string.
- Number is assigned at draft creation, so a cancelled draft leaves a gap.

**Verification (actual):** `tsx --test tests/*.test.ts` 330/330 (315 before; `tests/sales-invoices.test.ts` 15 incl. source guards). NOT verified: `prisma validate`/`generate` (the new schema text has never been parsed by Prisma), the migration on Postgres, `tsc` proper, `next build`, any page or action against a DB or browser. Raw `tsc` here only reports missing-module noise, identical in untouched files.

**Risks to check first:** Prisma accepts the new back-relations on `User`; `docCounter.upsert` with `increment`; `status: i.status as "DRAFT"` typing in `actOnInvoice`; a `required` input beside `ConfirmSubmit` in the cancel form; Finance head sees a form with 10 rows on a phone.

**Next action:** build, apply the migration, as the Finance head add a client, create a draft with 2 lines + 10% discount + 18% tax, edit it, mark sent, record a part then full payment, try to overpay, cancel a second invoice; as the Operations head confirm read-only; as Sales head confirm redirect. Then slice 2: PDF + print, then quotations (4.2).

## 48. V2 Phase 4.1 slice 2 — print / save as PDF for sales invoices (2026-11-08, WRITTEN, NOT BUILT)

- `/sales-invoices/[id]/print`: standalone A4 page (no app shell), same readers as the invoice (`canViewSales`), audit `sales-invoice.print` on every open, same maths as the detail page (`computeTotals`). DRAFT and CANCELLED carry a visible mark. Company name from `COMPANY_NAME` (default "EAK PUSTAK"; added to `.env.example`). "Print or save as PDF" button (`lib/print-button.tsx`) calls `window.print()`; print CSS in `app/globals.css` hides the buttons.
- DECISION: no PDF library. A real server-side PDF needs a new dependency (and lockfile change) that could not be installed here; the browser's Save as PDF gives a PDF from the same page. Consequence: no file is generated or stored by the server, and the layout is the browser's. A true PDF route (e.g. pdf-lib) is a later option; the company logo, colours, header/footer, payment details and terms wait for 4.3 templates.
- Also: `scripts/check-home.mjs` runs before `next build` (section 46 guard).
- Verified: `npm test` 331/331. NOT verified: the page in a browser, print preview, A4 pagination of long invoices, `next build`.
- **Next action:** build, open an invoice, Print / PDF, check preview on A4 and in Chrome and Firefox; a 10-line invoice must not clip. Then 4.2 quotations (reuse `computeTotals`, `Client`, `DocCounter` key `QUO-<year>`; conversion to invoice creates a DRAFT).

## 49. V2 Phase 4.2 — sales quotations (2026-11-08, WRITTEN, NOT BUILT, NOT RUN AGAINST A DB)

Scope: PHASES 4.2 (create, edit, line items, pricing, terms and conditions, expiry, print/PDF, convert accepted to invoice, track status). Not in this slice: a server-side PDF (same decision as section 48: browser "Save as PDF" from `/quotations/[id]/print`), templates (4.3), emailing a quotation to the client, editing a sent quotation, withdrawing a quotation.

**Checked first:** `app/page.tsx` is the real dashboard in this upload (not a copy of another page); a stale `app/page.tsx.broken-backup` is back in the zip (not compiled, left alone; delete it).

**Added / changed**
- Schema + migration `20261208000000_quotations`: `Quotation`, `QuotationLine`, `QuotationEvent`, enum `QuotationStatus` (DRAFT, SENT, ACCEPTED, REJECTED, CONVERTED; Expired is derived), `SalesInvoice.quotationId` (nullable, UNIQUE, FK SET NULL, so one invoice per quotation). DB CHECKs: total > 0, amounts >= 0, discount 0..10000 bps, validUntil >= issueDate, `sentAt` set exactly when status <> DRAFT, `decidedAt` set exactly when ACCEPTED/REJECTED/CONVERTED, line values positive.
- `lib/quotations.ts` (pure): `validateQuotation`, `displayQuoteStatus`, `availableQuoteActions`, `decideQuotation`, `validateConversion`, `canConvert`, numbering `QUO-<year>-0001` from `DocCounter` key `QUO-<year>`.
- REFACTOR in `lib/sales-invoices.ts`: the line-item loop of `validateInvoice` moved to an exported `validateLines(rows, currency, discountBps, noun)`; `validateInvoice` calls it (messages unchanged for invoices). `lib/sales-invoice-ui.tsx`: the line grid became the shared `LineFields`. So invoices and quotations cannot drift apart on money rules.
- `app/quotations/actions.ts`: `saveQuotation`, `actOnQuotation` (send / accept / reject), `convertQuotation`. Pages `/quotations` (tabs: All, Drafts, Awaiting reply, Accepted, Rejected, Expired, Converted), `/new`, `/[id]`, `/[id]/edit`, `/[id]/print`. Nav item "Sales quotations". Invoice detail shows "From quotation <number>".
- Tests: `tests/quotations.test.ts` (17). `npm test` total 348.

**Decisions (NOT confirmed by stakeholders)**
- Same people as sales invoices: Finance head manages, Finance + Operations heads read; Admin role and everyone else get nothing. A refused write is audited as `quotation.write` / `denied`.
- Flow: DRAFT -> SENT -> ACCEPTED | REJECTED; ACCEPTED -> CONVERTED. Only a DRAFT is edited. Rejecting needs a reason (3+ chars); accepting takes an optional note. Writes are status-guarded (`updateMany where status = what was read`); a stale click changes nothing.
- Expired = SENT and past `validUntil` (valid through that day). An expired quotation can be neither accepted nor rejected; issue a new one. Acceptance is not time-limited: a quotation accepted in time converts later.
- Conversion creates a DRAFT sales invoice (same client, currency, discount, lines; issue date = today in `APP_TZ`; due date chosen on the convert form, default today + 30, between today and +365 days). The Finance head then reviews and sends it. It is one transaction: guard ACCEPTED -> CONVERTED, take the next `INV-` number, create invoice, lines and both histories, audit `quotation.convert`. The unique `quotationId` is the second lock against a double conversion. The invoice total is recomputed from the stored lines and compared with the quotation's stored total; if they differ the conversion is refused. Conversion needs an ACTIVE client.
- Terms and conditions (plain text, 2000 chars) are shown on the quotation and its print view and are NOT copied to the invoice (invoices have no terms field yet). Internal notes are never printed and never copied to the invoice.
- Money maths is the invoice maths (`computeTotals`, round half up per line); validity window at most 365 days; same line/total limits.

**Verification (actual results)**
- `tsx --test tests/*.test.ts`: 348/348 pass (331 baseline + 17). Mutation checks, each made at least one test fail: Operations head may manage; expired quotation still actionable; convert offered on SENT; reject without a reason; inactive client convertible; expiry off by one; valid-until before issue allowed; convert guard dropped; internal notes copied to the invoice; a write action without the manager check. (One first attempt at "convert from SENT" was an equivalent mutation, a duplicate `case` label, and was redone properly.)
- Migration CHECK logic exercised on real rows in SQLite (enum replaced by TEXT, since there is no PostgreSQL here): 11 allowed/refused cases behave as specified. Columns and nullability of all three models cross-checked against the SQL by script: match.
- `tsc --noEmit` on the whole project was run, but this sandbox has no registry access (the `npm ci` stopped half way: no `@types/node`, no Prisma client, JSX types unresolved), so the output is 7,500 lines of environment noise. The new files produce the same error classes in the same proportions as the existing `sales-invoices` files and no others (missing JSX types, untyped Prisma callbacks, missing node types, the same `back()` `TS2534`). `lib/quotations.ts` itself type-checks clean in isolation under `--strict`. Prisma field and model names were checked by hand against the schema.
- NOT run: `prisma generate` / `validate` (the new schema text has never been parsed by Prisma), the migration on PostgreSQL, `next build`, any page or action against a database or browser, print preview.

**Risks to check first with a toolchain**
- Prisma accepts the one-to-one relation `Quotation.invoice` / `SalesInvoice.quotation` (named relation `QuotationInvoice`) and the new back-relations on `User` and `Client`.
- `isUnique(e, "quotationId")` relies on `meta.target` containing the column name for the UNIQUE index on `SalesInvoice`.
- `data: { status, ...(send ? { sentAt } : { decidedAt }) }` typing in `actOnQuotation`; `status: cur.status` in the guard.
- The convert form's `min={today}` date input and the reject form's `required` input on mobile.

**Not done / gaps:** server-side PDF; template customisation (4.3); emailing; a "withdrawn" status; copying terms onto the invoice; per-client quotation history on `/clients`; dashboard widget for open quotations; DB-backed authorization tests.

**Next action:** on a machine with Docker: `npm ci && npx prisma generate && npx tsc --noEmit && npm run build && npx prisma migrate deploy && npm test`, then click through as the Finance head: add a quotation with 2 lines, 10% discount, 18% tax and terms; edit it; mark sent; try to accept after changing the valid-until date into the past (must be refused as expired); accept, convert (invoice is DRAFT, same total, linked both ways, a second convert is refused); reject path with and without a reason; as the Operations head confirm read-only; as Sales head confirm redirect. Then V2 Phase 4.3 (template management: company details, payment information, footer, default terms, numbering format, applied to both print views).

## 50. V2 Phase 4.3 — document templates, and a restored invoice detail page (2026-11-08, WRITTEN, NOT BUILT; MIGRATION RUN ON REAL POSTGRES 16)

**Found first, and fixed:** `app/sales-invoices/[id]/page.tsx` in this upload was a byte-for-byte copy of `.../print/page.tsx` (the third time a page was overwritten by a copy of another; see 39, 44, 46). The invoice detail page therefore had no send / record-payment / cancel forms, no history and no "From quotation" link, and one existing test (`the nav item and the invoice back-link ...`) was failing (347/348 at the start). Rebuilt from the quotation detail page and `actOnInvoice`; the print page is unchanged by this. Check for this again after every upload: `md5sum app/**/page.tsx | sort | uniq -d -w32` must print nothing. A stale `app/page.tsx.broken-backup` is still in the zip (not compiled; delete it).

Scope of 4.3: company details, accent colour, footer, payment information, default quotation terms and numbering format, applied to both print views, with a preview. NOT in this slice: logo (needs file storage and an SVG/size/MIME review), layout and typography choices, per-document snapshot, per-department templates.

**Added / changed**
- Schema + migration `20261209000000_doc_template`: `DocTemplate`, one row (`id = 'default'`, CHECK), `version` for stale-save detection, `updatedBy`. DB CHECKs mirror the app rules: company name 1-120, field lengths, accent `#RRGGBB` upper-case, prefixes `[A-Z]{2,10}` and different, digits 3-8. No row is inserted by the migration: a missing row means built-in defaults.
- `lib/doc-template.ts` (pure): `validateTemplate`, `contrastOnWhite` (accent must reach 4.5:1 on white), `formatDocNumber`, `docCounterKey`, `changedFields`, `templateFrom`, `canManageTemplate`. `lib/doc-template-store.ts`: `loadTemplate(db | tx)`. `lib/doc-template-ui.tsx`: `Letterhead`, `DocFooter` (shared by both print views and the preview).
- `/document-templates` (form), `/document-templates/preview` (sample invoice or quotation, made-up data), `app/document-templates/actions.ts` (`saveTemplate`). Nav item "Document templates" (Finance head only).
- Both print views use the template (company block, accent, footer; invoices also print payment information; quotations never do). New quotations are pre-filled with the default terms (typed text after an error is not overwritten). The three numbering sites (new invoice, new quotation, conversion) read the template inside their transaction. `.invoice-foot` CSS added.
- Tests: `tests/doc-template.test.ts` (14). `npm test`: 362 pass, 0 fail.

**Decisions (NOT confirmed by stakeholders)**
- Only the head of Finance & Administration sees and edits the template (Operations head and Admin role: nothing). A refused write is audited `doc-template.write` / `denied`; a save is audited `doc-template.update` with the NAMES of changed fields only, never the values (payment details stay out of the log).
- One company-wide template; changes apply to NEW numbers and to ALL printing immediately. A reprint of an old invoice shows today's address and payment details (there is no snapshot). The settings page says so.
- Numbering: prefix + optional year + zero-padded count. Defaults give exactly today's numbers (`INV-2026-0001`, `QUO-2026-0001`) and use today's counter rows (`INV-2026`, `QUO-2026`), so nothing restarts. Without the year the counter key is the bare prefix, so a number can never repeat across years; the prefix is part of the key, so switching away and back continues the old count. Prefixes are letters only so a prefix can never imitate "PREFIX-YEAR". Existing documents are never renumbered.
- Concurrency: the form carries the `version` it was opened on; the write is `updateMany where version = seen`; a concurrent first save collides on the primary key (`P2002`). Both give "changed by someone else, reload".
- Accent colour is refused if lighter than 4.5:1 on white (it is printed as text and rules). Only `#RRGGBB` is accepted and is validated again by the database, so it is safe in an inline style.

**Verification (actual results)**
- `npm test`: 362/362 (348 baseline, of which one was failing because of the overwritten detail page, plus 14 new).
- Mutation checks, each made at least one test fail: same prefixes allowed; year-less count restarting yearly; light colours allowed; non-hex colour allowed; 2-digit numbers allowed; payment info copied into the audit log; stale-save guard dropped; quotation numbered with the invoice prefix; anyone may edit.
- All 31 migrations (including the new one) applied in order on a real PostgreSQL 16 (`ON_ERROR_STOP`). On real rows: valid minimal row accepted; second row, blank name, lower-case hex, named colour, prefix with a digit, equal prefixes, digits 2 and 9, 601-char payment info and a missing editor are all refused; a 600-char payment info is accepted. The counter upsert used by the actions yields 1, 2 for `INV-2026` and 1, 2 for `INV`.
- `tsc --noEmit`: `prisma generate` cannot run in this sandbox (the engine download from binaries.prisma.sh answers 403, also with `PRISMA_ENGINES_CHECKSUM_IGNORE_MISSING`), so the project-wide output (359 lines) is Prisma-typing noise. In the new and changed files the only classes are TS7006 (untyped callback or `tx`, the same as every untouched sibling page) and the pre-existing `isUnique` helper (`Prisma.PrismaClientKnownRequestError`). No error of any other class in them.
- NOT run: `prisma generate` / `validate` (the new model text has never been parsed by Prisma), `next build`, any page or server action against a database or browser, the print preview and the colour input on mobile.

**Risks to check first with a toolchain**
- Prisma accepts the new `DocTemplate` model with `@default("default")` on a String id and the `DocTemplateEditor` relation; `tx.docTemplate.create({ data: { ...next, id: "default", ... } })` typing (a scalar `updatedById` next to a relation field: Prisma wants the unchecked input, which it infers here because no relation object is given).
- `loadTemplate(tx)`: the transaction client must satisfy `Pick<typeof db, "docTemplate">`.
- `(e as {code}).code === "P2002"` for the first-save race; `<input pattern="#[0-9A-Fa-f]{6}">` (the `v` flag in newer browsers treats some pattern syntax differently).
- The detail page rebuild: click through send, pay (full and partial), cancel (reason required only when SENT), and the "From quotation" link on a converted invoice.

**Not done / gaps:** logo; layout and typography options; snapshot of the template onto sent documents; copying quotation terms onto the invoice; server-side PDF; emailing documents; DB-backed authorization tests.

**Next action:** on a machine with Docker: `npm ci && npx prisma generate && npx tsc --noEmit && npm run build && npx prisma migrate deploy && npm test`; then as the Finance head open Document templates, save company details, a payment line, a footer, default terms and a prefix change; open Preview (both kinds); create a quotation (terms pre-filled) and an invoice (new prefix); print both; confirm payment information is on the invoice only and the Operations head cannot open `/document-templates`. After that: V2 Phase 5 (Uptime Kuma monitoring and incidents), unless 4.x gaps above are wanted first.

## 51. V2 Phase 5 slice 1 — Uptime Kuma monitoring and automatic incidents (2026-11-09, WRITTEN, NOT BUILT, NOT RUN AGAINST A DB)

**Found first, and fixed (5th overwrite):** `app/page.tsx` (copy of Documents), `app/sales-invoices/[id]/page.tsx` (copy of print), `app/quotations/[id]/page.tsx` (copy of print), `app/document-templates/page.tsx` (copy of preview). All four rebuilt; `app/page.tsx.broken-backup` deleted. Check after every upload: duplicate md5 across `app/**/page.tsx` must print nothing.

Scope: PHASES 5.1, 5.2 and the automatic part of 5.3. NOT in this slice: incident statuses Identified / Monitoring / Closed, root cause and resolution notes (changes the incident state machine; next slice), event retention/pruning, rate limiting of the webhook, per-monitor SLA.

**Added**
- Migration `20261210000000_monitoring`: `Monitor`, `MonitorEvent`, enum `MonitorStatus`; `Incident.reporterId` and `IncidentEvent.actorId` nullable (CHECKs: a null reporter needs a monitor; a null actor only for `detected` / `recovered`); `Incident.monitorId`; `Notification.incidentId`; partial unique index `Incident_one_open_per_monitor` (one unresolved incident per monitor; Prisma cannot express it, do not drop it).
- `lib/monitoring.ts` (pure): token check, payload parser, `planEvent`, `uptimePercent`, incident text, manage-form validation. `lib/monitoring-ingest.ts`: one transaction per event, one retry on a unique-key race. `app/api/monitoring/kuma/route.ts`: secret checked before the body is read; 404 when `KUMA_WEBHOOK_SECRET` is unset; excluded from the sign-in middleware.
- Pages `/monitoring` (overview) and `/monitoring/[id]` (history, uptime, incidents, head-only settings); nav item "Monitoring"; dashboard tile "Services down" (Technology only); incident detail shows automatic records; incident notifications link to `/incidents/<id>`.
- Config: `KUMA_WEBHOOK_SECRET` in `.env.example`, `docker-compose.yml` (also `COMPANY_NAME`, which was not passed to the container) and `install.sh` (new installs).

**Decisions (NOT confirmed)**
- Read: Technology members; settings: Technology head. A DOWN event opens one incident (severity from the monitor, default High); a recovery event adds a note and does NOT close it; a person resolves. Notified: Technology heads and the asset owner (recovery also the assignee).
- Unknown monitors are created on first event, unlinked. Late events are stored but never rewind the current state; PENDING is stored only. A repeated DOWN after a person resolved the incident opens a new one (the service is still down).
- URL reduced to scheme, host and path; messages and names that look like secrets are replaced. Project names show only to people who may see the project.
- Uptime is computed from state changes we received, floored to two decimals, maintenance excluded; not Uptime Kuma's own number.

**Verification (actual):** `npm test` 373/373 (362 + 11). Mutation checks each made a test fail: uptime rounding up, stale events rewinding state, short secret accepted, auto-incidents switch ignored, project visibility dropped. NOT run: `prisma generate`/`validate`, the migration on PostgreSQL, `tsc`, `next build`, the webhook against a real Uptime Kuma, any page in a browser.

**Risks to check first:** Prisma accepts `onDelete: Restrict` on the two now-optional relations and the new back-relations; `migrate dev` may report the partial index as drift (`migrate deploy` is unaffected); Uptime Kuma's payload on your version (`heartbeat.status` 0/1/2/3, time as UTC text); `db.$transaction((tx) => ...)` typing in `ingestEvent`.

**Next action:** `npm ci && npx prisma generate && npx tsc --noEmit && npm run build && npx prisma migrate deploy && npm test`; set `KUMA_WEBHOOK_SECRET`, add the webhook in Uptime Kuma, press Test, stop a monitored service: one incident appears, the Technology head is notified, a second DOWN opens no second incident; restart it: a recovery note appears and the incident stays open. Then slice 2: the incident lifecycle (statuses, root cause, resolution notes).

## 52. V2 Phase 5 slice 2 — incident lifecycle (2026-11-09, WRITTEN, NOT BUILT, NOT RUN AGAINST A DB)

Scope: PHASES 5.3 statuses and fields. Flow: OPEN -> INVESTIGATING (assignee needed) -> IDENTIFIED (root cause) -> MONITORING (what was done) -> RESOLVED (resolution notes) -> CLOSED (Technology head, after verifying). INVESTIGATING may skip to MONITORING, any working status may resolve, OPEN may not. Reopen (RESOLVED -> INVESTIGATING, head, reason) until CLOSED; CLOSED is final (notes only).

**Changed**
- Migration `20261211000000_incident_lifecycle`: enum value MITIGATED renamed to MONITORING (existing incidents and history rows follow), IDENTIFIED and CLOSED added, `Incident.rootCause` (<= 1000) and `closedAt`. Migration `20261211000001_incident_lifecycle_index` (separate because a new enum value cannot be used in the transaction that adds it): the one-unresolved-incident-per-monitor index now excludes RESOLVED and CLOSED; CHECK `closedAt` is set exactly when CLOSED and a closed incident has `resolvedAt`.
- `lib/incidents.ts`: actions `identify`, `monitor` (replaces `mitigate`), `close`; `DONE_STATUSES`, `isUnresolved`. Every "not resolved" filter (list, dashboard, nav count, monitoring ingest) now uses `notIn DONE_STATUSES`, so closed incidents never count as open.
- Incident detail: root cause and resolution card, forms for the new actions, closed banner. Resolving notifies the other Technology head(s) to verify (generic title, links to the incident). The list's "Resolved" view shows resolved and closed.

**Decisions (NOT confirmed):** only the head closes (the assignee cannot verify their own fix); a recovery event from Uptime Kuma still only adds a note; root cause is not forced before resolving (a transient fault can go straight to resolved with notes).

**Verification (actual):** `npm test` 375/375. Mutation checks each made a test fail: assignee may close, close before resolved, closed counted as unresolved, root cause not saved. NOT run: `prisma generate`/`validate`, both migrations on PostgreSQL, `tsc`, `next build`, any page in a browser.

**Risks to check first:** `ALTER TYPE ... RENAME VALUE` and `ADD VALUE` on the target Postgres version (12+ for use inside the migration transaction; the split avoids using the new values); the `Incident_closed_after_resolved` CHECK against any existing data (none can be CLOSED yet).

**Next action:** run the section 51 commands, then click through as the Technology head and an assignee: start, identify, monitor, resolve (head gets a notification), assignee cannot close, head closes, closed incident drops from counts and a new DOWN event opens a fresh incident. After that: V2 Phase 6 (GitHub and release management).

## 53. V2 Phase 6 slice 1 — GitHub mirror: repositories, releases, activity (2026-11-09, WRITTEN, NOT BUILT; MIGRATION RUN ON REAL POSTGRES 16)

**Found first, and fixed (6th overwrite):** `app/sales-invoices/[id]/page.tsx` (copy of print), `app/quotations/[id]/page.tsx` (copy of print), `app/document-templates/page.tsx` (copy of preview) were rebuilt again; two tests had been failing because of it (373/375 at the start). `app/page.tsx.broken-backup` deleted. Check after every upload: `md5sum $(find app -name page.tsx) | sort | uniq -d -w32` must print nothing. Suspect: whatever copies files into the working tree before zipping (the same three pairs each time).

Scope: PHASES 6.1 (register repositories, link to projects, display repository info, releases, tags, dates, links to notes, push/deployment activity) and the read side of 6.2. NOT in this slice: OAuth / GitHub App sign-in, on-demand metadata sync, backfill of releases made before the webhook, creating a deployment record (section 33) from a GitHub release, CI/CD status, notifications on release, pruning of activity rows, a rate limit on the webhook.

**Added**
- Migration `20261212000000_github`: `GithubRepo`, `GithubRelease`, `GithubActivity`, enum `GithubActivityKind`; DB CHECKs for name shape, `fullNameKey = lower(fullName)`, github.com-only addresses, tag/sha/state shapes, text lengths; unique keys on repo name, (repo, GitHub release id) and activity `dedupeKey`.
- `lib/github.ts` (pure): `signatureValid` (HMAC-SHA256 over the raw body, constant time, secret >= 16 chars), `parseRepoInput`, `githubUrl`, `safeText`, `parseGithubEvent` (ping, release, push, deployment_status), `validateLink`. `lib/github-ingest.ts`: one transaction, ignores unregistered or switched-off repositories, upserts releases, dedupes activity. `app/api/github/webhook/route.ts`: 404 without `GITHUB_WEBHOOK_SECRET`, signature checked before the body is parsed, excluded from the sign-in middleware.
- Pages `/repositories` (list, register form, setup steps) and `/repositories/[id]` (releases, activity, head-only settings); nav "Repositories" (Technology); project page card "Code and releases" (anyone who can open the project). `lib/github-ui.tsx`.
- Config: `GITHUB_WEBHOOK_SECRET` in `.env.example`, `docker-compose.yml`, `install.sh` (new installs; existing servers must add it to `.env` by hand).

**Decisions (NOT confirmed)**
- Read: Technology members. Register / link / switch off: Technology head. Admin role and other heads see nothing on these pages. Audit: `github-repo.register`, `.update` (field names only), `.write` denied.
- EAKOS holds no GitHub credential and never calls GitHub (a test enforces no `fetch`/`octokit`/`GITHUB_TOKEN` in these files). Metadata comes from the webhook payload.
- Events for repositories nobody registered are acknowledged (200) and dropped. Drafts, tag pushes, branch deletions and unknown deployment states are not stored. Only the first commit-message line and a 1000-character release-notes excerpt are kept; anything that looks like a secret is replaced by a placeholder.
- A project name is shown only to people who may see the project (same rule as monitoring); the head's settings form keeps an invisible current project selectable so saving does not unlink it.

**Verification (actual):** `npm test` (via `tsx --test`) 392/392 (375 + 17). Eight mutation checks each made a test fail: short secret accepted, any host kept, drafts stored, tag pushes stored, unregistered-repo check removed, body parsed before signature, secret detection dropped, multi-line text collapsing. All 32 migrations applied in order on real PostgreSQL 16; on real rows the unique keys and every new CHECK refused the bad row and accepted the good one. NOT run: `prisma generate` / `validate` (new models never parsed by Prisma), `tsc` project-wide (no node_modules here), `next build`, the webhook against real GitHub, any page in a browser.

**Risks to check first:** Prisma accepts the new models and the two back-relations (`githubReposRegistered` on User, `githubRepos` on Project); the `repoId_githubId` compound-unique name in `githubRelease.upsert`; `{ repoId, ...p.activity }` typing in `githubActivity.create`; GitHub's real payloads on your plan (organisation webhooks, `deployment_status` from Actions).

**Next action:** `npm ci && npx prisma generate && npx tsc --noEmit && npm run build && npx prisma migrate deploy && npm test`; add `GITHUB_WEBHOOK_SECRET` to `.env`, restart, register a repository, add the webhook in GitHub (JSON, events Releases / Pushes / Deployment statuses), confirm the ping shows green, push a commit, publish a release: both appear on `/repositories/<id>`; link the repository to a project and confirm a project member outside Technology sees the release on the project page but cannot open `/repositories`; switch the repository off and confirm a new push is ignored. Then slice 2 (create a release record from a GitHub release, notifications, backfill) or Phase 7 (application launcher).

## 54. V2 Phase 7 slice 1 — application launcher (2026-11-09, WRITTEN, NOT BUILT, MIGRATION NOT RUN)

**Found first**
- **Schema (7th slip of this kind):** the uploaded `prisma/schema.prisma` had `githubRepos GithubRepo[]` on `Department`, not `Project`; `GithubRepo.project` therefore had no back-relation and `prisma validate` would have failed. Moved to `Project`. New `tests/schema-relations.test.ts` checks that every relation field has exactly one matching field on the model it points to (and that `fields`/`references` name real columns). It is a structural check, not a replacement for `prisma validate`.
- **Overwritten pages again (not fixed here):** `app/sales-invoices/[id]/page.tsx` and `app/quotations/[id]/page.tsx` are byte copies of their `print/page.tsx`; `app/document-templates/page.tsx` is a byte copy of `preview/page.tsx`. Two existing tests fail because of it (`doc-template` "save is guarded by the version…", and "the nav item and the invoice back-link point at pages that exist"). The real detail and index pages must be rebuilt; the copies currently compile, so `next build` will not reveal this.
- `tests/doc-template.test.ts` slices the schema from `model DocTemplate` to the END of the file, so it assumes DocTemplate is the last model. New models must go before it (the launcher models do). Slicing to the model's closing brace would remove the trap.

Scope: PHASES 7.1 registry, 7.2 employee dashboard, 7.3 admin controls and access history, the direct-access half of 7.4. NOT in this slice: SSO (EAKOS is not an identity provider and has no OIDC/SAML role), EAKOS's own health pings, retention or pruning of access history, notifications when an application goes down, per-application usage statistics, seeding the five named applications (their addresses are unknown).

**Added**
- Migration `20261213000000_application_launcher`: `LauncherApp`, `LauncherGrant`, `LauncherEvent`, enums `LauncherAppStatus`, `LauncherGrantKind`, `LauncherOutcome`. CHECKs: name 2-60, category 2-40, description <= 200, icon shape, address `^https?://[^\s@?#]+$` and <= 300 (no spaces, no `user:password@`, no query string, no fragment), grant kind <-> target, reason set exactly when DENIED. Partial unique indexes (`LauncherGrant_app_kind_dept_key`, `LauncherGrant_app_user_key`; Prisma cannot express them, do not drop). Removing an application cascades its rules and keeps its history (`LauncherEvent.appId` SET NULL, name copied).
- `lib/launcher.ts` (pure): `canOpen`, `visibleApps`, `launchDecision`, validation, search/filter, availability. `lib/launcher-ui.tsx`: icon map (fixed list of 16), availability badge.
- `/apps` (employees): cards, search, category filter, availability, "Open" (new tab) and the refusal message. `/launch/[id]` (route): re-checks on the server, records OPENED or DENIED, then redirects (303, relative Location for refusals, `no-store`). `/admin/apps`, `/admin/apps/new`, `/admin/apps/[id]` (details, access rules, recent access, turn off, remove), `/admin/apps/history` (filter by application and result, latest 200). Nav: "Applications" (everyone) and "Applications" under Administration.

**Decisions (NOT confirmed)**
- Admin role manages the registry and sees the history; it does NOT see an application on its own launcher unless granted (RULES 2.7). The Administrator's monitor dropdown shows monitor NAMES only (Technology pages stay closed to the role).
- "Assigned roles" are department rules: everyone in a department, or only its heads. Individuals are named one by one. An application may instead be open to every signed-in employee. No rule and not open to everyone: nobody. Turned off: nobody, rules kept.
- The page and the launch route both use `canOpen`; entitlement is checked before the on/off switch so someone without access is never told whether an application is on or off. The stored address is re-validated before every redirect.
- Addresses: http and https allowed (http shown as "Not encrypted"); no credentials, query string or fragment. An address with `?`, `#` or `@` is never echoed back into the address bar after a refused save. Audit logs carry field names, never addresses.
- Availability = latest state of an optionally linked Uptime Kuma monitor; none linked shows "Not monitored", not a fault. The state is as old as the last event Kuma sent; there is no staleness check.
- Card "Open" is a plain anchor (not a Next link) so prefetching cannot record an open. History records opens through the launcher only, not use inside the application. Capped at 200 applications and 200 rules per application.

**Verification (actual):** run with `node --experimental-strip-types` and a small resolver shim because `tsx` is not installed here: 420 tests, 417 pass; the 3 failures are the two overwritten-page tests above and `mail.test.ts`, which the shim cannot load (parameter property, strip-only mode) and `tsx` can. +44 new tests (access matrix, list/launch agreement, address validation incl. the DB regex, admin guard on every action and page, audit, migration/schema columns, enums, limits and indexes). Six mutation checks each made a test fail: head rule matching members, disabled switch ignored, query string allowed, an admin action without `requireAdmin`, opens no longer recorded, switch checked before entitlement. A validator bug was found by a test and fixed (`https:///host` was read as `https://host`). All new files parse (esbuild); `lib/launcher.ts` passes `tsc --strict`. NOT run: `prisma generate`/`validate`, the migration on PostgreSQL (none here), `tsc` project-wide, `next build`, any page in a browser.

**Risks to check first:** Prisma accepts the new models and back-relations (`launcherAppsCreated`, `launcherGrants`, `launcherEvents` on User; `launcherGrants` on Department; `launcherApps` on Monitor); `distinct: ["category"]` and the unchecked create/update with scalar `monitorId` typecheck; `migrate dev` may report the two partial indexes as drift (`migrate deploy` is unaffected); the `\s` inside the address CHECK's bracket expression on your Postgres; server-action redirect to `/admin/apps/<id>?error=...` keeping the typed values.

**Next action:** fix the three overwritten pages first, then `npm ci && npx prisma generate && npx prisma validate && npx tsc --noEmit && npm run build && npx prisma migrate deploy && npm test`. In the browser: as admin add an application open to one department; as a member of it see the card, open it (a row appears in history); as someone outside it, paste `/launch/<id>` and see the refusal (a "Refused" row appears); turn it off and confirm the card disappears; add a rule for yourself as admin to see it on your own launcher. Then slice 2 (SSO where supported, seeding the five initial applications, usage history retention).

## Repair: overwritten list pages (rebuilt)
About 25 list pages (and the home page, `hub/[id]`, `sales-invoices/[id]`, `quotations/[id]`, `document-templates`) were byte-for-byte copies of a neighbouring page. All were rebuilt from each module's `lib/` helpers; shared filter/paging helpers live in `lib/list-ui.tsx`. `tests/no-duplicate-pages.test.ts` now fails if two `page.tsx` files are identical or a top-level page imports `../actions`. Run `npm test` after every copy or unzip.

## 55. V2 3.1 — global search (2026-11-09, WRITTEN, NOT BUILT, NOT RUN AGAINST A DB)

Scope: PHASES "3.1 Global Search" over employees, projects, leads, documents, SOPs, invoices, quotations, incidents. **No migration, no schema change.** Page `/search` (also a Search nav item and a top-bar icon). NOT in this slice: ranking, typo tolerance, a full-text/trigram index, search inside comments/timelines/task titles/handovers, a keyboard shortcut or type-ahead box.

**Added**
- `lib/search.ts` (pure): `parseSearchQuery` (2-60 chars, whitespace collapsed), `allowedGroups(user)` (role gate per group), one Prisma filter builder per group, `hitHref`, `groupHref`, small label helpers. `lib/search-data.ts`: `searchGroup()` runs one count + one findMany per group with narrow selects. `app/search/page.tsx`: overview (5 per group, "See all N") and `?in=<group>` (25 per page, pager).
- Groups: People, Projects, Leads, Employee documents, Company hub and SOPs, Sales invoices, Quotations, Vendor invoices and quotes, Incidents.

**Decisions (NOT confirmed)**
- Search has no permission logic of its own. Each group ANDs the owning module's own filter FIRST (`visibleProjectWhere`, `visibleLeadWhere`, `visibleContentWhere`, `documentReadWhere`) or sits behind the module's own role gate (`isSalesMember`, `canViewRecords`, `canViewIncidents`). A group the person may not use is neither queried nor listed. `?in=` naming a forbidden or unknown group silently falls back to the overview. The Administrator role adds nothing (RULES 2.7).
- Results show a title and a short label only. Never an amount, body, note, email, phone or description (a test scans the selects). Employees: active only, matched on name / designation / email. Hub: title and body of items the viewer may read (so drafts stay with their managers). Documents: file name, note, person's name, through the register's read filter, so PRIVATE documents stay HR-head only.
- Opening a result is still governed by the destination page's own check; search is a finder, not a grant.
- Documents are searched but opening one still records the usual audited access. Searching itself is NOT audited and queries are not stored.

**Verification (actual):** `npm test` 454/454 (438 + 16 new in `tests/search.test.ts`). Five mutation checks each made a test fail: project access filter dropped, document read filter dropped, incidents opened to everyone, an `email` added to a select, `?in=` trusted without the allowed check. `tsc --noEmit`: the new files produce only the two error classes the whole repo shows while the Prisma client is not generated (missing `*WhereInput`, implicit-any callbacks); nothing else. NOT run: `prisma generate` (engine download is blocked in this sandbox, 403), `next build`, any page in a browser, any query against PostgreSQL.

**Risks to check first:** Prisma accepts the nested `subject: { displayName: ... }` / `client: { name: ... }` / `vendor: { name: ... }` relation filters and the `AND: [access, OR[...]]` shapes; `contains` treats `%` and `_` in the typed text as LIKE wildcards (only narrows within already-permitted rows, but a `%` query matches every permitted row); `contains` on `body` of large hub items is a sequential scan (fine at this size; add a trigram index if the hub grows); no query is cancelled when the person types again.

**Next action:** `npm ci && npx prisma generate && npx tsc --noEmit && npm run build && npm test`. In the browser: as a Technology member search a known incident title (found) and a lead company (no Leads group at all); as a Sales intern search another intern's lead (not found) and your own (found); as a plain employee search a PRIVATE document's file name (not found) and an ORGANIZATION one (found); as the Finance head search an invoice number and a client name; search `%` and a 500-character string; open `/search?in=incidents&q=test` as a Sales member (must show the overview, not incidents). After that: V2 3.2 notification center, or Phase 7 slice 2 (SSO, seed the five applications).

## 56. V2 3.2 — notification center, in-app (2026-11-09, WRITTEN, NOT BUILT, NOT RUN AGAINST A DB)

Scope: PHASES "3.2 Notification Center", in-app first. **No migration, no schema change.** NOT in this slice: email or Discord for the new items, new stored notifications for employee-document uploads, new releases and service outages (each needs a new reference column or a generic one), notification preferences, a scheduler.

**Added**
- `/notifications` rebuilt: All / Unread (with count) view, filter by kind (handover, hub, lead, project, leave, checklist, expense, purchase, service request, task, incident, other), 25 per page with pager, per-row Mark read / Mark unread. `lib/notification-center.ts` (pure), `app/notifications/actions.ts` (`setNotificationRead`), `NOTIFICATION_KINDS` / `kindColumn` / `REF_COLUMNS` added to `lib/notification-link.ts`.
- "Coming up" card (first page only): holidays in the next 14 days, and for people who pass `canViewRecords` sales invoices unpaid and due within 7 days or already overdue. COMPUTED when the page loads: not stored, not emailed, not in the unread badge, no read state. This is how "upcoming holidays" and "invoice due dates" are met without a scheduler.

**Decisions (NOT confirmed):** horizons 14 / 7 days; invoice reminders use the finance gate only; Administrator role alone sees no invoice reminders; mark-read redirects back only to `/notifications` URLs (anything else goes to the default); an unknown kind filter matches nothing; "Other" = no reference column set.

**Verification (actual):** `npm test` 464/464 (454 + 10 in `tests/notification-center.test.ts`). Five mutation checks each made a test fail: action not scoped to the caller's id, finance gate removed, userId no longer first in the filter, paid invoices included, open redirect allowed. `tsc` shows only the usual Prisma-client-not-generated errors. NOT run: `prisma generate`, `next build`, any browser or DB run.

**Risks to check first:** Prisma accepts `{ [column]: { not: null } }` built from a computed key (typed as a dynamic object, may need a cast); the invoice `dueDate: { lte }` date comparison on a `@db.Date` column; `redirect()` inside the server action with a query string.

**Next action:** build and test as in section 55, then click through: two users, mark one's notification read as the other via a forged form (must change nothing); Unread view and a kind filter; a Finance head sees overdue invoices under Coming up and a plain employee does not; page 2 shows no Coming up. After that: stored notifications for document uploads and new releases, or Phase 7 slice 2.

## 57. V2 3.3 — audit log viewer (2026-11-09, WRITTEN, NOT BUILT, NOT RUN AGAINST A DB)

Scope: PHASES "3.3 Activity Audit Logs". The app already wrote 113 audit rows' worth of call sites and had NO way to read them. **No migration, no schema change.** NOT in this slice: new audit writes for gaps (project-membership changes, some invoice edits, role changes outside `user.departments`), retention, export, search inside metadata, auditing the act of viewing the log.

**Added:** `/admin/audit` (Administration nav "Audit log"): filter by area (action prefix), result, person, date range (APP_TZ day boundaries); 25 per page; columns When / Person / Action / Record link / Result. `lib/audit-log.ts` (pure). No actions file: read-only.

**Decisions (NOT confirmed):** ADMIN system role only (ARCHITECTURE `audit.read` has no role mapping yet). Metadata is shown as FIELD NAMES ONLY (nested one level, max 12), never values, because rows can hold an email (failed sign-in), before/after pairs or error text. Record links go through the destination page's own access check, so an admin still cannot open a private record by clicking. Actor names come from one User lookup (no relation on AuditEvent); a deleted user shows "Removed user", no actor shows "System".

**Found while testing:** a test that scans every `action: "x.y"` string in the code found two prefixes my first list missed (`account`, `launcher_grant`). That test now fails when anyone adds a new audit prefix without a label, which keeps the filter complete.

**Verification (actual):** `npm test` 474/474 (464 + 10 in `tests/audit-log.test.ts`). Four mutation checks each made a test fail: metadata values leaked, category filter loosened from prefix to substring, page no longer admin-only, nav link moved out of Administration. `tsc` shows only the usual Prisma-client-not-generated errors in the new files. NOT run: `prisma generate`, `next build`, browser, DB.

**Risks to check first:** `db.auditEvent` orderBy two keys; `startsWith` on `action`; no index on `action` or `actorUserId` (the two filters scan; fine at current volume, add indexes if the table grows large).

**Next action:** build as in section 55. Click through: as admin do a failed sign-in, change a user's designation, stage-move a lead; each appears with the right area and only field names; a non-admin opening `/admin/audit` is redirected; filter by person and by a one-day range. After that: stored notifications for document uploads and releases, or Phase 7 slice 2.


## 58. V2 3.5 — backup and recovery (2026-11-09, WRITTEN, NOT BUILT, NOT RUN IN DOCKER OR AGAINST POSTGRES)

Scope: PHASES "3.5 Backup & Recovery": automated backups, retention, verification, recovery documentation, health checks, error logging. **No migration, no schema change.** The nightly service, `restore.sh` and `/api/health` already existed; this slice fixes the backup job, makes it checkable, and documents recovery.

**Bug fixed (real):** the compose backup loop ran `pg_dump | gzip > file`. When `pg_dump` failed the pipeline still exited 0 (gzip's status) and left a tiny valid `.gz`, which counted toward "newest 14" and, night by night, pushed genuine backups out. Nothing noticed.

**Added**
- `scripts/backup.sh` (POSIX sh, run by the `backup` service as `sh /scripts/backup.sh`, also runnable by hand): dump to a temp file with no pipe; accept only if >= 200 bytes, ends with "PostgreSQL database dump complete" and `gzip -t` passes; rename into place; archive documents and read the archive back; prune only after a NEW verified file exists (`BACKUP_KEEP`, default 14, junk values fall back to 14); writes `backups/status.json` with fixed error codes and file names only (never a password, host or command output). Exit non-zero if either part failed.
- `lib/backup-status.ts` (pure: strict `parseBackupStatus`, `assessBackup`, labels, `formatBytes`, `ageText`; stale = 36 h), `lib/backup-read.ts` (reads only `$BACKUPS_DIR/status.json`, 64 KB cap, never throws).
- `/admin/backups` (ADMIN only, read-only, no actions file, no browser input): verdict banner, Database and Employee-documents cards, "what this does not cover". Nav "Backups" under Administration; `backups: Database` icon; small `.alert-list` CSS.
- `docker-compose.yml`: backup service mounts `./scripts/backup.sh` read-only and runs it daily; the app mounts `./backups:/backups:ro` with `BACKUPS_DIR=/backups`.
- `verify-restore.sh`: loads a dump (default newest `nightly-*`) into scratch DB `eakos_verify_<pid>` inside the running db container, checks tables >= 10, applied migrations >= 1, users >= 1, an active ADMIN >= 1, prints PASS/FAIL, ALWAYS drops the scratch DB (EXIT trap), never connects to or drops `eakos`.
- `docs/RECOVERY.md` (what is and is not backed up, daily check, off-server copy example, restore A bad data / B VM lost, drill table, housekeeping, limits); `DEPLOY.md` and `docs/ROLLOUT.md` link to it.

**Decisions (NOT confirmed)**
- Stale threshold 36 h. The page reports only; no emails or push alerts (stated in RECOVERY section 3). Restore stays a server command, never a button.
- Admin role may see backup status (file names, sizes, ages); it exposes no backup content.
- Not done: RBAC (V2 3.4: permission checks are spread over about 20 `lib/*.ts` modules as department-head/ADMIN rules, so a configurable role system is a cross-cutting rewrite that needs a real build and DB to do safely), off-server copy automation, backup encryption, point-in-time recovery, alerting, pruning of `pre-update-*`/`pre-restore-*` files, structured error logging beyond `docker compose logs`. RECOVERY time is deliberately left blank until a drill measures it.

**Verification (actual):** `npm test` 503/503 (474 + 29: `backup-script` 7, `backup-status` 11, `verify-restore` 5, `backup-wiring` 6). `backup.sh` runs under `sh` with a stub `pg_dump` (success, failed dump, tiny dump, truncated dump, retention, missing docs folder, junk `BACKUP_KEEP`, no secrets in status). `verify-restore.sh` runs under bash with a fake `docker` that records every command (PASS, five FAIL paths all dropping the scratch DB, live DB never touched, newest-nightly default). Mutation checks (10, each made a test fail): prune on failure (found a weak test first, tightened), skipped completeness check, skipped size check, unsanitised `BACKUP_KEEP`, error text leaking into status, no cleanup trap, scratch named like the live DB, admin check removed, load failure ignored, default picking any file. `tsc --strict` passes on the two new libs; `sh -n`/`bash -n` pass; compose parses as YAML; page and shell files parse (esbuild). NOT run: busybox/alpine (this sandbox has dash and coreutils only), real `pg_dump`/`psql`, `docker compose up`, `next build`, the page in a browser, a real restore.

**Risks to check first:** busybox `stat -c %Y`, `ls -1t` globbing and `tail -n +N` inside postgres:16-alpine behave as under dash/coreutils; `Database` exists in lucide-react 0.460; `Alert` children (a text-only message) render inside its `<span>`; the app container (user `node`) can read `/backups/status.json` (the script sets mode 644); `pg_dump` 16 client writes the "dump complete" trailer on the last lines (plain format) so the completeness check passes on a good dump.

**Next action:** `npm ci && npx prisma generate && npx tsc --noEmit && npm run build && npm test`, then on the VM: `docker compose up -d`, `docker compose logs backup` (look for "backup ok" and "documents backup ok"), open `/admin/backups` as admin (verified and recent), `./verify-restore.sh` (PASS), stop the db container briefly and restart `backup` to see a "dump failed" row on the page and no new file, then do the section 5B drill and fill in the recovery time. After that: V2 3.4 RBAC (start by inventorying every permission check into one table), or Phase 7 slice 2.

## 59. V2 3.4 — RBAC slice 1: one access catalogue (2026-11-09, WRITTEN, NOT BUILT, NOT RUN AGAINST A DB)

Scope: PHASES "3.4 Role-Based Access Control", first step only. **No migration, no schema change, and NO change to enforcement.** Section 58 said RBAC is a cross-cutting rewrite that is unsafe without a real build and database, so this slice does the inventory it asked for and makes it readable. NOT in this slice: editable roles or permissions, per-person overrides, a "Super Admin", moving any page or action onto the catalogue, scoped (record-level) evaluation.

**Added**
- `lib/permissions.ts` (pure): `PERMISSIONS`, 47 entries keyed `area.thing.verb` (for example `hr.documents.read_all`, `tech.incidents.assign`). Each has an area, a plain-language "who", a reach (company / department / record) and a `check` that CALLS the predicate the application already uses (`canViewRecords`, `isDocHrHead`, `canManageLauncher`, ...), so the catalogue cannot disagree with the pages. 8 "work.*" entries (task, handover, project, leave, expense, service request, launcher) have `check: null`: they depend on the record, so no role-level yes/no exists. Helpers: `can(user, key)`, `grantedKeys(user)`, `standardRoles(user)`, `groupedByArea()`.
- `/admin/access` (ADMIN only, read-only, no actions file): every permission by area, and "Check a person" (GET `?user=<id>`, active people only) showing their standard roles, departments and a Yes/No per role-level permission. Nav "Access" under Administration (`access: ShieldCheck`).
- `tests/permissions.test.ts` (15).

**Decisions (NOT confirmed)**
- The six roles in PHASES 3.4 are DERIVED, never stored: Administrator = system role ADMIN; HR = head of Human Resources; Finance = head of Finance & Administration; Project Manager = head of any department (project owners are decided per project); Employee = everyone. **Super Admin is not implemented** (the page says so); no role sits above Administrator.
- Pinned by tests (RULES 2.7): the Administrator role alone is granted all `admin.*` plus exactly three existing exceptions (`content.author`, `content.publish_company`, `people.inactive.read`) and nothing in HR, finance, technology, sales or operations.
- The page shows names, departments and Yes/No only: no email, no records. Viewing is not audited.

**Verification (actual):** `node --experimental-strip-types` with a resolver shim (tsx is not installed here): 487 tests, 482 pass. The 5 failures are the same as before this slice and come from the shim: `__dirname` is undefined in ES-module mode in `backup-script`, `backup-wiring`, `verify-restore` and one `backup-status` test, plus `mail.test.ts` (parameter property); `tsx` runs them. +15 new, all pass. Seven mutation checks each made a test fail: `admin.users.manage` open to all, an Administrator reaching private HR documents, department heads counted as administrators, Administrator counted as Project Manager, `requireAdmin` removed from the page, the nav link removed, and the single-person lookup no longer limited to ACTIVE users (the last one survived until I tightened the assertion). `tsc --strict` reports nothing in `lib/permissions.ts` (the only errors are the missing `@prisma/client` and `@types/node` in modules it imports). NOT run: `prisma generate`, `next build`, the page in a browser, a database.

**Risks to check first:** Prisma accepts the nested `memberships.select.department.select` on `/admin/access`; `ShieldCheck` exists in lucide-react 0.460; passing the page's selected user to `can()` typechecks without a cast (it has `id`, `systemRole`, `memberships`).

**Next action:** `npm ci && npx prisma generate && npx tsc --noEmit && npm run build && npm test`. In the browser as admin open `/admin/access`; pick the Finance head (Finance yes, HR no), pick an ordinary employee (nothing role-level), pick yourself (administration plus the three exceptions); as a non-admin `/admin/access` must redirect. Then RBAC slice 2: pick one module (suggest vendors/renewals, the smallest) and make its predicates read from `can()` instead of repeating the department rule, with the module's existing tests unchanged. After that: Phase 7 slice 2 (SSO where supported) and the Production Hardening pass (section 6 Definition of Done: security review, loading/responsive checks, a real restore drill).

**Addendum (same day):** `tests/permissions.test.ts` now has a drift guard (16 tests): every exported `can*` predicate in `lib/` must appear in `lib/permissions.ts` or be named in the test's record-level / alias lists, so a new permission cannot be added without the access page learning about it (mutation check: an exported `canDeleteEverything` in `lib/vendors.ts` made it fail). **Correction to section 57:** the "missing audit writes" note is out of date; project membership add/role/remove, sales invoice and quotation edits, and user membership/profile/status/password changes all already write audit rows. What may still lack audit rows (not checked): launcher grant changes beyond `launcher_grant`, and notification-setting changes. Circular imports prevent `lib/vendors.ts` from calling `can()` directly (the catalogue imports it), so RBAC slice 2 needs the department rules moved into a small shared module first.

## 60. V2 3.4 — RBAC slice 2: one place for department rules (2026-11-09, WRITTEN, NOT BUILT, NOT RUN AGAINST A DB)

Scope: removes the duplicated "head/member of department X" rule that section 59 flagged. **No behaviour change, no migration.**

**Added/changed**
- `lib/dept-rules.ts` (imports nothing): `DEPT` slugs, `isHeadOf(u, slug)`, `isMemberOf(u, slug)`.
- `isHrHead`, `isDocHrHead`, `isFinanceHead`, `isTechHead`/`isTechMember`, `isSalesHead`/`isSalesMember`, `isOperationsHead`, `isManagementHead`, `canManageCases` and `canViewPipelineSummary` now call those helpers. The exported `*_SLUG` constants stay (now `= DEPT.X`), so no importer changed. The duplicate `MANAGEMENT_SLUG`/`HR_SLUG`/`OPERATIONS_SLUG` definitions in different modules now share one source.
- `tests/dept-rules.test.ts` (5): slugs match the seeded departments; head vs member vs wrong department vs unloaded department for every predicate above; a scan that fails if any other `lib/` file compares `department?.slug ===` inline; dept-rules has no imports.

**Verification (actual):** shim run, 493 tests, 488 pass; the same 5 shim-only failures as before (`__dirname` x4, `mail.test.ts`). Mutation check: dropping the HEAD condition from `isHeadOf` made 5 tests fail. NOT run: `tsc` project-wide, `prisma generate`, `next build`, browser, DB.

**Next action:** build and test as in section 59. Then RBAC slice 3: let `lib/permissions.ts` own the rule text and have one module (vendors/renewals) call `can()` for its page gates, with that module's tests unchanged. Then Phase 7 slice 2 (SSO) and Production Hardening.

## 61. V2 3.4 — RBAC slice 3: vendors and renewals gate through `can()` (2026-11-09, WRITTEN, NOT BUILT, NOT RUN AGAINST A DB)

Scope: first module whose pages and actions are enforced FROM the catalogue. **No behaviour change, no migration.**

**Changed:** `app/vendors/{page,new/page,[id]/page,actions}` and `app/renewals/{page,new/page,[id]/page,actions}` now call `can(user, "operations.vendors.read|manage")` / `can(user, "operations.renewals.read|manage")` (from `@/lib/permissions`) instead of `canViewVendors` etc. The original predicates stay (the sidebar, dashboard, search and existing tests still use them). Because the catalogue entries CALL those predicates, the two paths cannot diverge; a test also compares them for 15 kinds of person.

**Tests (+3, now 18 in `tests/permissions.test.ts`):** can() equals the old predicates for admin, no-department, every department head and member, and a person who is Operations head plus Finance member; the eight files above use `can(...)`, import it, contain no old predicate name or `systemRole`, and have no empty import. Mutation check: pointing `operations.vendors.manage` at the view predicate made 2 tests fail.

**Verification (actual):** shim run, 495 tests, 490 pass; the same 5 shim-only failures (`__dirname` x4, `mail.test.ts`). NOT run: `tsc` project-wide, `next build`, browser, DB.

**Risks to check first:** `user` from `requireUser()` is accepted by `can()` (needs `id`, `systemRole`, memberships with `department.slug`; the include already provides them); the sed-style edit left import lines tidy in `app/vendors/new/page.tsx` (an empty import was removed by hand).

**Next action:** build and test as in section 59; click through as Operations head (add/edit vendor and renewal), Finance head (read only, no "Add" button) and a plain employee (redirected). Then RBAC slice 4: repeat for another small module (Technology assets/monitoring/repos), then SSO and Production Hardening.

## 62. V2 3.4 — RBAC finished: every app gate goes through `can()` (2026-11-09, WRITTEN, NOT BUILT, NOT RUN AGAINST A DB)

Scope: PHASES 3.4 "standardize permissions across the application". **No behaviour change, no migration.** Role-level checks only; record-level checks (owner, assignee, member) stay in their modules by design.

**Changed:** 56 files under `app/` plus `lib/shell.tsx` (sidebar) replaced direct predicate calls (`canViewRecords(user)`, `isTechHead(user)`, ...) with `can(user, "<key>")`: about 120 call sites (91 + the sidebar). New key `tech.team.head`. `requireAdmin()` stays on `/admin/*` (it is the guard; the `admin.*` keys document it). Sixteen source-text assertions in older tests (doc-template, github, holidays, monitoring, quotations, sales-invoices, notification-center) now look for the `can(user, "key")` form; what they check is unchanged.

**New tests (+3 in `tests/permissions.test.ts`, 21 total):** every `can(x, "key")` in `app/` and the sidebar names a real catalogue key and a role-level one (a typo would otherwise deny everyone silently; at least 100 call sites); `app/` and the sidebar never call a role-level predicate directly; no catalogue row is unused except a named, explained list (admin pages guarded by `requireAdmin`, rules applied inside lib modules).

**Verification (actual):** shim run, 498 tests, 493 pass; the same 5 shim-only failures (`__dirname` x4, `mail.test.ts`). Four mutation checks each made a test fail: a typo'd key in a page, an old predicate back in a page, `finance.records.manage` mapped to the view predicate, the holiday action gate replaced by `true`. NOT run: `tsc` project-wide, `prisma generate`, `next build`, browser, DB.

**Risks to check first:** `can()` needs `id`, `systemRole` and memberships with `department.slug` on whatever object each file passes (always `user` from `requireUser()`, and `viewer` in `app/directory/page.tsx`); unused-import removal left no stray blank imports (a check found none, `tsc` will confirm); the sidebar converted two HR checks in the last step.

**Still NOT done (RBAC):** editable roles and permissions (no role table, no overrides), a Super Admin, per-scope grants (a head limited to one project), moving record-level rules into the catalogue, notifying people when permissions change. Roles remain DERIVED from system role and department heads. These need stakeholder decisions, not just code.

**Next action:** build and test as in section 59; sign in as each kind of person (plain employee, Operations head, Finance head, HR head, Technology head, Sales head, Management head, Administrator) and confirm the sidebar and a few pages match `/admin/access`. Then Phase 7 slice 2 (SSO) and Production Hardening.

## 63. V2 3.2 — notification center completed: document and release notifications (2026-11-09, WRITTEN, NOT BUILT, NOT RUN AGAINST A DB)

Scope: the three items section 56 left out (document uploads, new releases, service outages). Migration `20261214000000_notification_new_items` (additive: three nullable columns, nothing backfilled). NOT in this slice: Discord, notification preferences per kind, a scheduler, notifying on document expiry.

**Added**
- `Notification.documentId` (-> EmployeeDocument), `releaseId` (-> Release), `githubRepoId` (-> GithubRepo), all `ON DELETE CASCADE`; a DB CHECK allows at most one of the three per row. `lib/notification-link.ts` maps them to `/documents/<id>`, `/releases/<id>`, `/repositories/<id>` and to the filter kinds Document, Release, Repository release. `lib/notification-email.ts` selects the new columns, so these rows are emailed by the existing outbox with the right link and no other change.
- `lib/new-item-notifications.ts` (pure): `documentUploadRecipient`, `documentVisibleRecipient`, `releaseRecipients`, `isNewGithubRelease`, fixed generic titles, `MAX_RECIPIENTS` = 200.
- Wiring, always inside the transaction that makes the change: `uploadDocument` (tells the employee), `updateDocument` (tells the employee only when the edit moves PRIVATE -> EMPLOYEE/ORGANIZATION), `actOnRelease` on `deploy` (tells Technology members except the person who recorded it), `ingestGithub` (tells Technology members once, when a GitHub release first appears).
- `ingestGithub` now treats ANY unique-key collision as a duplicate (before: only for activity), because two simultaneous deliveries of the same new release can collide on the release upsert.

**Decisions (NOT confirmed)**
- A PRIVATE document sends NOTHING: the person cannot open it, and a link would reveal that it exists. Locking a document (-> PRIVATE) is never announced.
- Releases: Technology MEMBERS are told (they can already read `/releases` and `/repositories`). Only a recorded DEPLOYMENT is announced from release records, not plans, failures, cancellations or notes. Pre-releases are announced like others.
- Titles are fixed texts with no file name, type, version, tag or repository (RULES 3). A notification is not access: each destination page still checks the viewer.
- Service outages needed no new code: an outage already opens an incident and notifies the Technology heads and the asset owner (`lib/monitoring-ingest.ts`, section 51). Technology members who are not heads are NOT told about outages; say if they should be.

**Verification (actual results)**
- `tsx --test tests/*.test.ts`: 539 pass, 0 fail (529 before; +10 in `tests/new-item-notifications.test.ts`). Five mutation checks each made a test fail: PRIVATE document announced, actor told about their own release, every GitHub event notifying (not only a new release), the email select losing `githubRepoId`, deactivated people notified.
- `lib/new-item-notifications.ts`, `lib/notification-link.ts` and `lib/dept-rules.ts` pass `tsc --strict` in isolation. The three changed server-side files parse with the TypeScript compiler (syntax only).
- NOT run: `prisma generate` / `validate` (the three new relations and back-relations have never been parsed by Prisma), the migration on PostgreSQL (the CHECK uses boolean-to-int casts: confirm on your Postgres version), project-wide `tsc`, `next build`, any action or the webhook against a database, a real email, a browser.

**Risks to check first:** `tx.notification.createMany` with the new scalar columns (Prisma's unchecked input); `tx.departmentMembership.findMany` select with nested `user` and `department` (also used by `monitoring-ingest`); the repeated Prisma `Notification` relation names (no `@relation` names are needed because each target has only one relation to Notification, but `prisma validate` is the proof).

**Next action:** `npm ci && npx prisma generate && npx prisma validate && npx tsc --noEmit && npm run build && npx prisma migrate deploy && npm test`. Then click through: HR head adds a document for an intern with Employee visibility (the intern gets a notification that opens it); adds one with Private (the intern gets nothing); edits that Private one to Employee (one notification); a Technology member records a release as deployed (other Technology members are notified, the recorder is not, and a Sales member is not); send a GitHub `release` webhook twice (one round of notifications, not two); filter `/notifications` by Document, Release and Repository release.

## 64. V2 4.1 / 4.2 — real PDF download for sales invoices and quotations (2026-11-09, WRITTEN, BUILT, PDF ENGINE RUN IN A REAL NEXT SERVER; NOT RUN AGAINST A DATABASE)

Scope: PHASES V2 4.1 "Generate PDF invoices / Download and print" and 4.2 "Generate PDF quotations". Until now only the browser's print dialog produced a PDF (sections 48-49). **No migration, no schema change.** NOT in this slice: company logo (4.3; needs image storage and a review), layout/typography choices, emailing a PDF, storing generated files, a per-document snapshot of the template, languages whose scripts DejaVu lacks.

**Added**
- Dependencies (exact pins, lockfile updated by real npm): `pdf-lib` 1.17.1 and `@pdf-lib/fontkit` 1.1.1 (pure JS, no native code, so the arm64 image needs nothing extra). Fonts `assets/fonts/DejaVuSans.ttf` and `DejaVuSans-Bold.ttf` plus `LICENSE-DejaVu.txt` (free licence, notice kept). The whole repo is already copied into the image; the font directory can be overridden with `PDF_FONT_DIR`.
- `lib/pdf-model.ts` (pure): `invoicePdf`, `quotationPdf` map stored rows to a neutral `PdfDoc` using the same `computeTotals` / `formatMoney` as the pages; `pdfFileName`, `pdfDisposition`. `lib/pdf-document.ts`: `renderPdf` draws A4 with embedded subset fonts, letterhead in the template colour and details, party and dates, line table (row never split, header repeats), totals block kept together, notes / terms / payment information flowing across pages, the template footer and "Page x of y" on EVERY page (footer height is reserved up front), a red mark for DRAFT / CANCELLED / EXPIRED / REJECTED on page 1 and in the running header. `lib/pdf-response.ts`: headers.
- Routes `GET /api/sales-invoices/[id]/pdf` and `GET /api/quotations/[id]/pdf`. Buttons: "Download PDF" (plain `<a>`, so the router never prefetches it) on both detail pages and both print pages; the old "Print / PDF" link is now "Print view".

**Decisions (NOT confirmed)**
- Same readers as the pages (`finance.records.read`: Finance and Operations heads). A forbidden caller and a missing record both get 404; a forbidden attempt is audited. Audit `sales-invoice.pdf` / `quotation.pdf` with outcome success / denied / error; metadata is page count and unsupported-character count only, never amounts or names.
- The PDF mirrors the print view: quotations print terms but never internal notes or payment information; invoices print notes and the template's payment information. The template is applied as it is NOW (no snapshot), as with printing.
- A character DejaVu cannot draw (Devanagari, Odia and similar scripts) prints as "?" and is counted, so the download still works but such a name is wrong in the file. If clients use those scripts a different font must be added.
- Limits: 30 pages (a clear error, audited, HTTP 500 "The PDF could not be created"); each free-text block is cut at 20,000 characters. Output is deterministic for the same data and time. Nothing is stored on disk; the file is built per request (about 20-35 KB).
- Response: attachment, exact type, `nosniff`, `default-src 'none'; sandbox`, `private, no-store`. The file name comes from the document number, cleaned to letters, digits, dot, dash.

**Verification (actual results)**
- `npm ci` + `prisma generate --no-engine`: `tsc --noEmit` reports nothing in any new or changed file (the only remaining errors are the old ones in `tests/backup-script`, `dept-rules`, `permissions`, `verify-restore`). `npx next build` succeeds. `npm test`: 560 pass, 0 fail (539 before + 21 in `tests/pdf.test.ts`).
- Real Next production server (`next start`) with a temporary probe route (since removed): the PDF came back 200 with the headers above, `file` says "PDF document, version 1.7, 1 page", `pdftotext` shows the right text; unauthenticated requests to both real routes are redirected to sign-in by the middleware. This proves bundling, font loading from disk and the response; it does NOT prove the routes' database reads.
- Rendered samples were rasterised and inspected: 10-line invoice with a long description, discount, tax, part payment, notes and payment information; draft invoice; 3-page quotation with 60 clauses. Text extraction confirms numbers, totals, mark, footer and "Page n of N" on every page; non-Latin text outside the font becomes "?".
- Nine mutation checks each made a test fail: derived quotation status ignored, payment information on quotations, Balance due dropped, control characters kept, page limit removed, footer on the last page only, record read before the permission check, file name not cleaned, a `<Link>` instead of an anchor.

**NOT verified:** the routes against a real database and session (Prisma query engine is blocked here); the downloaded file in Acrobat, Preview and mobile viewers (checked with poppler only); the Docker image on arm64; very long single words in client names across a column edge.

**Risks to check first:** `include: { client: { select: ... } }` plus `lines` ordering compile (tsc says yes) and return the same rows the print pages read; the Docker image runs the server from `/app`, so `process.cwd()/assets/fonts` must exist there (it does when the Dockerfile copies the repo; set `PDF_FONT_DIR` if the layout changes).

**Next action:** build and deploy, then as the Finance head: open an invoice and a quotation, press Download PDF, open the file on a phone and a desktop, compare with the print view; try a draft (red mark), a part-paid invoice (Paid and Balance due), an expired quotation; as the Operations head confirm it downloads (read access); as the Sales head confirm 404 and an audit `denied` row. Then 4.3 gaps: the company logo, then emailing a document to the client.

## 65. V2 4.3 — company logo on invoice and quotation templates (2026-11-09, WRITTEN, NOT BUILT, MIGRATION NOT RUN; PDF RENDER CHECKED WITH A REAL PNG AND JPEG)

Scope: PHASES V2 4.3 "Company logo" (the gap named in sections 50 and 64). NOT in this slice: layout and typography choices, a per-document snapshot of the template, emailing a document, cropping or resizing in the browser, SVG.

- **Decisions not confirmed by stakeholders:** PNG and JPEG only (SVG refused: scripts and external references); type and size are read from the file's bytes, never from its name or declared type; up to 512 KB, 32-4000 px per side, at most 12 M pixels, ratio at most 8:1; interlaced PNG and CMYK JPEG refused (the PDF library cannot embed the first; browsers show the second inverted). The original file name is never stored.
- `lib/doc-logo.ts` (pure): `validateLogo`, `fitLogo` (shrink only, never enlarge; print box 180x64, PDF box 150x54), response headers, ETag helpers. Migration `20261215000000_template_logo`: six nullable columns on `DocTemplate` (`logoKey`, `logoMime`, `logoWidth`, `logoHeight`, `logoBytes`, `logoSha256`), CHECKs: all set or all empty, key shape, mime, size ranges, hash shape.
- Storage: same private store as employee documents (`DOCUMENTS_DIR`, random `uuid.png|jpg` key, already allowed by `isSafeStorageKey`). Bytes never go in a row.
- `Template.logo` is optional and outside the text form: `validateTemplate` never returns it, `changedFields` skips it, and `saveTemplate` writes no logo column. The logo has its own forms (`uploadLogo`, `removeLogo`): Finance head only (`finance.templates.manage`), denied attempts audited, version-checked like the text form (a first upload creates the row from the defaults), the new file is removed if the save fails, the replaced or removed file is deleted after the commit, audit `doc-template.logo` with change, type, size only (no key, no hash).
- `/api/template-logo`: readers of finance records or the template manager; everyone else and a missing logo get the same 404 (denied is audited, successful loads are not); `ETag` = hash, 304 on match, `nosniff`, sandboxed CSP, `private, no-cache`.
- Print views and the preview use `Letterhead`, which now shows the logo above the company name. Both PDF routes call `loadLogoBytes`, which returns null (and logs) when the file is missing or does not match its recorded size and hash, so a bad logo never stops an invoice from downloading; the PDF is drawn without it. PDF audit metadata gains `logo: true|false`.
- **Tests:** +19 in `tests/doc-logo.test.ts` (accept/refuse by content, truncation at every byte, interlace/CMYK, limits, sizing, headers, template mapping, PDF with PNG and JPEG embedded, graceful fallbacks, wiring, schema/migration). Three older tests were adjusted to stay true: the exact PDF audit metadata now includes the logo flag (`pdf.test.ts`), "the notification migration sorts last" became "sorts after the launcher migration" (`new-item-notifications.test.ts`), and the template migration test reads both migrations (`doc-template.test.ts`). Full suite 579/579 with `tsx`. A real RGBA PNG and a JPEG made with PIL were embedded and rendered with `pdftoppm`: logo top-left, correct size, alpha kept.
- **NOT run:** `prisma generate` (no network to the engine binaries here, so `tsc` reports the same Prisma-typed `tx` errors as before), the migration, `next build`, an upload from a browser.

**Not done / gaps:** layout and typography choices; snapshot of the template onto sent documents (a reprint still picks up a new logo); emailing documents; a DB-backed authorization test; removing stray files if a delete fails after commit (logged only).

**Next action:** `npm ci && npx prisma generate && npx tsc --noEmit && npm run build && npx prisma migrate deploy && npm test`; as the Finance head open Document template, upload a PNG (shows in Logo), open both previews and both print views (logo above the name), download both PDFs (logo drawn), replace it with a JPEG, try an SVG, a 2 MB file, a renamed `.txt`, and a GIF renamed `.png` (each refused with a clear message), remove it (confirm dialog) and check documents print without one; as the Operations head confirm the logo shows on print views but `/document-templates` is closed; as the Sales head confirm `/api/template-logo` is 404 and an audit `denied` row appears.


## Change set: lifecycle, assignment, Company Pulse (migrations 20261216–20261218)
- Removed: GitHub integration/webhooks, invoice/quotation emailing, Application Launcher/SSO/registry, Technical SOP module. External apps are plain links; GitHub mentions that remain are only hints on optional link fields.
- Project lifecycle: Planning → Active → On Hold → Completed → Maintenance. Completed keeps `completedAt` and full `ProjectEvent` history; maintenance work (tasks flagged `maintenance`, support, renewals) stays on the original project.
- Assignment: Department → Head → Employee. Rules in `lib/assignment.ts` (pure, tested), enforced server-side by `lib/assignment-server.ts` in createTask/reassignTask. Heads sub-assign from `/department`.
- Company Pulse (`/pulse`, `/pulse/manage`): curated business-level feed. Contributors only draft/submit; only the Administrator publishes, schedules or archives. Scheduling is by clock in `APP_TZ` (default Asia/Kolkata); no cron. Project milestone suggestions arrive as IN_REVIEW, one per milestone (`sourceKey`).
- Pulse overlaps intentionally with Hub announcements: Pulse is the activity feed, Hub is documents/news.


## 66. Offboarding, Applications page, Service status page, incident delete (2026-11-10, WRITTEN, NOT BUILT, MIGRATION NOT RUN)

Requested: (1) a page where everyone can reach the internal applications; (2) a way to fire/offboard people that removes ALL access; (3) Incidents and Monitoring overlap: keep Incidents, drop Monitoring, show the Uptime Kuma status page instead; delete buttons were missing.

**Found:** `setUserStatus` (deactivate) existed in `app/admin/users/actions.ts` but NO page called it, so nobody could be deactivated from the UI. It is still unused; offboarding replaces it.

**Added (migration `20261219000000_offboarding_apps_status`)**
- Offboarding: `/admin/users/[id]` has an "Offboard" card (reason, optional note, person to take over open work, type the email to confirm) and, for a removed person, a "Reactivate" card (new temporary password). Rules in `lib/offboarding.ts` (pure, tested); work counts in `lib/offboarding-server.ts`; actions `offboardPerson`, `reactivatePerson`. ONE transaction: open work moves first (tasks, leads, projects, open checklist items, pending handovers -> the chosen person; incidents, service requests, asset ownership -> unassigned; each move leaves a TaskEvent / ProjectEvent / HandoverEvent), then access goes: account DEACTIVATED, password erased, `passwordChangedAt` = now (ends every sign-in), Administrator role dropped, all department memberships removed (so every head role goes), Pulse contributor removed, email switched off and queued emails SKIPPED, `User.offboardedAt/Reason/Note/ById` set, audit `user.offboard` (counts and ids, never the note). Nothing created by the person is deleted. Refused: yourself, someone already removed, the last active administrator, a wrong confirmation email, open work without a takeover person. A handover is moved only to someone in the receiving department who did not send it (else left, and the message says so). The HR offboarding checklist's last item now says to offboard in Manage people.
- `/apps` (everyone, search + category) and `/apps/manage` (Administrator: add, edit, delete with confirm). Model `AppLink`. Plain links in a new tab; EAKOS is not a single-sign-on provider. Permission `admin.apps.manage`.
- `/status` (everyone): the Uptime Kuma status page in an iframe, "Open in a new tab", warning when an http address would be blocked inside https. Address saved by the Administrator (`AppSetting` key `status_page_url`, permission `admin.status.manage`) or `KUMA_STATUS_PAGE_URL` as fallback.
- Monitoring pages REMOVED (`app/monitoring/*`, `lib/monitoring-ui.tsx`, permissions `tech.monitoring.*`, nav item). KEPT: the webhook `/api/monitoring/kuma`, `lib/monitoring*.ts`, the `Monitor` tables: a DOWN alert from Kuma still opens an incident on its own. Consequence: the per-monitor settings (severity, auto-incidents switch, asset link) have no screen any more and keep their defaults (High, on); dead helpers `validateManage` and `uptimePercent` in `lib/monitoring.ts` are still tested but unused.
- Incident delete: Technology head only (`tech.incidents.delete`), confirm dialog, audit `incident.delete` with title/status/severity; history and notifications cascade.
- Nav: new group "Tools" (Applications, Service status); Monitoring removed from Technology.

**Verification (actual):** run with `node --experimental-strip-types` plus a resolver shim (no `npm ci`, no network): 502 tests, 495 pass. The 7 that fail are limits of that setup, not of the change: `pdf-lib` is not installed (doc-logo, pdf), `__dirname` in ESM (backup-script, backup-wiring, verify-restore), a parameter property in strip-only mode (mail). +24 new tests in `tests/offboarding.test.ts` and `tests/apps-status.test.ts`; three older tests were edited because Monitoring pages and permissions were removed (`monitoring.test.ts`, `permissions.test.ts`). All new and changed files parse. NOT run: `prisma generate`/`validate`, the migration, `tsc` (no `next`, `prisma`, `lucide-react` types installed here), `next build`, any page in a browser.

**Risks to check first:** `tx.$transaction` interactive typing and the new `User` columns after `prisma generate`; `ConfirmSubmit` inside a `<form>` on the apps and incident pages (same pattern as "Deactivate" elsewhere); whether Uptime Kuma or your reverse proxy sends `X-Frame-Options`/`frame-ancestors` (then the iframe is blank and only "Open in a new tab" works); `ALTER TABLE ... ADD CONSTRAINT User_offboarding_shape` against existing rows (all columns are new, so every row has NULLs).

**Next action:** `npm ci && npx prisma generate && npx tsc --noEmit && npm run build && npx prisma migrate deploy && npm test`. In the browser: as admin add two applications, open them as a plain member, delete one (it disappears for the member); paste the Kuma status page address on /status and check it renders; as admin open a test person with a task and a lead, offboard them choosing a colleague (task and lead move, person can no longer sign in, an already-open session is refused on the next click), try the wrong confirmation email, try yourself, reactivate with a temporary password and re-add departments; as the Technology head delete a test incident. Not done: delete buttons on other modules, using the Kuma API key instead of the status page.

## UI re-theme (final design tokens)
- Palette moved from teal to electric blue (`#2563EB`), dark mode on `#111827`, sidebar `#263449` in both modes (own `--sb-*` tokens). Manrope + Inter via `next/font`. Full table in `docs/DESIGN.md`.
- Fixes found in the UX review: closed mobile drawer was keyboard-focusable (now `visibility: hidden`) and page scroll locks while it is open; top-bar avatar link was underlined; sidebar is now an `<aside>` landmark; notification dot and danger button text now pass contrast in dark mode; emoji icons in Company Pulse replaced by Lucide icons (`categoryEmoji` kept in `lib/pulse.ts` for its tests); app chrome hidden when printing; notification emails re-branded to the new blue.

## 67. V3 start: baseline and Phase 1 slice 1.1, deal links (2026-11-11, WRITTEN, BUILT; MIGRATION RUN ON REAL POSTGRES 16; SERVER ACTIONS NOT RUN)

Plan: `docs/V3.md`, `docs/V3-Phases.md` (the latter refers to itself as `V3_PHASES.md`). Note `docs/V3.md` contains its whole text twice; harmless, not changed.

**Baseline (V3-Phases "Before Phase 1"), actual results on the uploaded snapshot**
- `npm ci`: ok. `prisma generate --no-engine` (needs `PRISMA_SCHEMA_ENGINE_BINARY=/bin/true PRISMA_QUERY_ENGINE_LIBRARY=/bin/true`): ok. `npm test`: 571/571. `tsc --noEmit`: 6 errors, all in `tests/` typing (`backup-script`, `verify-restore` env typing, `dept-rules`, `permissions`, `doc-logo` `zlib.crc32`), none in `app/` or `lib/`. No duplicated `page.tsx`.
- **`prisma validate` works offline** if `DATABASE_URL` is set to any value (it uses the wasm engine): `DATABASE_URL=postgresql://x:x@localhost:5432/x npx prisma validate`. First time the schema text has been parsed by Prisma in this project's recorded history: valid.
- All 43 migrations applied in order to a real PostgreSQL 16 with `ON_ERROR_STOP`: clean.
- `next build` needs Google Fonts; with no route to Google use `NEXT_FONT_GOOGLE_MOCKED_RESPONSES=<file exporting a font-face CSS string per URL>`. Build succeeded with that.
- NOT done from the baseline list: the click-through of lead -> handover -> project -> quotation -> invoice in a browser (Prisma query engine cannot be downloaded here, so no server action has run against the database).

**Slice 1.1 added**
- Migration `20261220000000_v3_deal_links` (additive, nothing backfilled): `Lead.clientId`, `Quotation.leadId`, `SalesInvoice.leadId`, `SalesInvoice.projectId`, all nullable, indexed, FK `ON DELETE SET NULL`. Schema relations added (`Client.leads`, `Lead.client/quotations/invoices`, `Quotation.lead`, `SalesInvoice.lead/project`, `Project.invoices`).
- `lib/deal-links.ts` (pure): `canQuoteLead`, `resolveDealClient`, `clientFromLead`, `checkInvoiceLinks`, `effectiveLeadId`, `soleProjectId`, timeline notes.
- `saveQuotation`: new quotation accepts a hidden `leadId` (new only, never on edit). Server re-reads the lead; the caller must be able to MANAGE it (owner or Sales head) and it must be QUALIFIED or PROPOSAL; the stage is checked again inside the transaction. Client rule: a deal that has a client only accepts that client; otherwise the chosen client, or "Create <org> from this deal", which reuses an active client with the same name key, refuses a deactivated one, else creates one from the lead's company, email and phone only. The lead's `clientId` is set once (guarded `updateMany ... clientId: null`). A timeline NOTE is written on the lead.
- `convertQuotation`: the draft invoice keeps `leadId` and links `projectId` only when the deal has exactly one project; lead timeline note.
- `saveInvoice`: new invoice accepts `leadId` / `projectId`; they must exist, belong together and match the deal's client; the stored ids are the checked ones, not the posted ones. A project alone fills in its deal.
- UI: `/quotations/new?leadId=` preselects the deal's client, `/sales-invoices/new?leadId=&projectId=` preselects the deal's client (only the client id is read), `/leads/[id]` shows "Create quotation for this deal" only to someone who can actually use it.

**Decision needed (conflict found in V2, NOT resolved here): who makes the quotation?**
V3 4.2 says the Sales owner or Sales head creates the quote. In V2 quotations are managed only by the Finance head (`finance.records.manage`), and the Finance head cannot open leads (RULES 2.7). The two sets do not overlap, so the "Create quotation" button is shown to nobody today unless one person is both Sales owner/head and Finance head. Options: (A) let the lead owner / Sales head create and read quotations linked to their own lead (new permission keys, a Sales view of `/quotations`, and the Finance head keeps full management); (B) keep Finance as the quote author and add a "request a quotation" step from Sales. Slice 1.1 deliberately did not change permissions. Also still open: invoices are linked by the Finance head, who cannot see leads, so the invoice link is checked for consistency only (not for lead access).

**Not in 1.1 by design:** stage changes (the quote moving the lead to PROPOSAL and accepted quote moving it to WON belong to the 1.3 workflow service), the invoice-stage precondition, lifecycle stages (1.2), the project-from-handover change (1.4).

**Verification (actual)**
- `tests/deal-links.test.ts` (22). `npm test` 593/593. `tsc --noEmit`: 0 errors outside `tests/` (same 6 test-typing errors as baseline). `prisma validate` valid. `next build` ok (with mocked fonts).
- Eight mutation checks each made a test fail: quoting allowed at WON, deal client not enforced, deactivated client reused, invoice client mismatch ignored, project/lead pairing ignored, link honoured on edit, in-transaction stage guard dropped, invoice storing posted ids.
- Real Postgres on real rows (rolled back): deleting a project nulls `SalesInvoice.projectId` and keeps the invoice; deleting a lead keeps the quotation and the invoice with a null link; deleting a client keeps its leads with a null `clientId`; a quotation pointing at a missing lead is refused.
- Three existing tests were updated because they pinned the old shape, not because behaviour regressed: `doc-template` (exact prop string; intent kept: template terms first, typed text last), `quotations` (scalar column count 20 -> 21, reads the new migration too), `permissions` drift guard (`canQuoteLead` named as record-level).
- NOT run: any server action or page against the database (no Prisma query engine), a browser, `prisma migrate diff`.

**Risks to check first with a real engine:** `db.project.findMany({ where: { handover: { leadId } } })` (optional to-one filter); `tx.lead.updateMany({ where: { id, stage: { in: [...] } } })` inside `$transaction`; `isUnique(e, "nameKey")` on the `Client` create inside the quotation transaction (a P2002 aborts the transaction, which is intended).

**Next action:** answer the quotation-author decision above, then slice 1.2 (lifecycle stages DELIVERY, COMPLETED, ON_HOLD, CANCELLED; own enum migration). Before that, if a machine with Prisma engines is available, do the browser click-through from the baseline list.


## V3 slice 1.1 — who makes the quotation (decided)
- The V3 plan (4.2) says the deal's owner makes the quotation. Finance-only access made the "Create quotation for this deal" button show to nobody, so: the deal's **owner or the Sales head** may create a quotation for a QUALIFIED/PROPOSAL deal, open/print/download it, and edit it while it is a DRAFT (`canQuoteLead`, `canReadDealQuotation`, `canEditDealQuotation` in `lib/deal-links.ts`; catalogue entry `work.quotations.draft`).
- The head of Finance & Administration is unchanged: sees every quotation, and alone does send, accept, reject, convert and the template (`finance.records.*`). Operations head still reads.
- A quotation with no deal stays Finance-only. A draft made for a deal must use the deal's client, whoever edits it.
- A Sales owner sees only client names in the client picker. Everything else on Finance records stays closed to them (RULES 2.7).

## V3 slice 1.2 — lifecycle stages
- `LeadStage` is now NEW, CONTACTED, QUALIFIED, PROPOSAL, ON_HOLD, WON, DELIVERY, COMPLETED, LOST, CANCELLED (pipeline order). Two migrations: `20261221000000_lead_stage_values` (enum values alone) and `20261221000001_lead_lifecycle` (`Lead.heldFromStage`, `Lead.closeReason`, CHECKs). Nothing backfilled; every existing row already satisfies the rules.
- **DELIVERY and COMPLETED are system-set.** `decideStage` refuses them with code `SYSTEM_STAGE` and the stage form never offers them. Slices 1.4 (handover accepted) and 1.5 (project completed) write them. They must keep `closedAt` (the CHECK requires it for every won stage).
- Manual moves added: any open stage → ON_HOLD (reason); WON → ON_HOLD or CANCELLED (reason). A paused deal resumes only to the stage it paused from (no reason), or ends: LOST if it paused before a win, CANCELLED if after. CANCELLED is final. LOST → NEW is still the Sales head only.
- **Not yet allowed:** pausing or cancelling a deal in DELIVERY. That waits for slice 1.3, where an open handover or project is flagged for review instead of being silently left running (V3 4.2, last row). Widen `HOLDABLE_STAGES` and the `NEXT` table then.
- `closedAt` is set for WON, DELIVERY, COMPLETED, LOST, CANCELLED. Pausing and resuming leave it alone (a deal paused after its win keeps the date it was won; `decideStage` returns `closedAt: "keep"`).
- D10: win rate counts WON + DELIVERY + COMPLETED as won and LOST as lost (`closedOutcomes`). CANCELLED and ON_HOLD count as neither. A paused deal is not in the open pipeline total and shows as "Paused".
- D9: a delivery handover starts from WON only (`HANDOVER_STAGES`). Handovers already sent from QUALIFIED/PROPOSAL are untouched.
- Offboarding and the admin "move their work" action now use `CLOSED_STAGES`, so a paused deal is handed on with its owner's other open leads (WON, DELIVERY, COMPLETED, LOST, CANCELLED stay with Sales, as WON and LOST already did).

## 68. V3 slice 1.3: central workflow service (2026-11-11, WRITTEN; PURE RULES TESTED; SERVER CODE NOT TYPE-CHECKED, NOT RUN AGAINST A DB)

Plan: `docs/V3-Phases.md` slice 1.3, `docs/V3.md` 4.2. Every deal (lead) stage change is now one row of a table in `lib/workflow.ts`.

**What changed**
- `lib/lead-stages.ts` (new): the stage constants, labels, types and role checks, moved out of `lib/leads.ts` so `workflow.ts` can import them without an import cycle. `lib/leads.ts` re-exports all of it and `decideStage` / `allowedNextStages`, so no caller changed.
- `lib/workflow.ts` (new, pure; a test forbids database, session, clock and framework imports): `TRANSITIONS` (id, trigger manual/system, from, to, allowedBy, precondition, reason), `decideTransition(id, viewer, ctx)` -> `{ ok, from, to, effects }` or a coded refusal (`FORBIDDEN`, `INVALID_TRANSITION`, `REASON_REQUIRED`, `PRECONDITION`), `decideQuoteAcceptance`, and `decideStage` / `allowedNextStages` rewritten on top of the table with the same results as before.
- `lib/workflow-server.ts` (new): `applyEffects(tx, effects, actorId)` writes inside the CALLER's transaction (never opens one): stage change guarded on `stage in effects.guard` (throws `STALE` if someone moved the deal first), timeline line, notifications, review flags, audit. `loadDealWork(tx, leadId)` reads the deal's open handover and unfinished project.
- Wired: `changeStage` (app/leads/actions.ts) is now load -> `decideTransition` -> `applyEffects`. `saveQuotation` asks the workflow what making a quotation does to the deal (QUALIFIED -> PROPOSAL; already PROPOSAL changes nothing; guarded on both). `actOnQuotation` accept now wins the deal in the same transaction.

**Rows in the table (14):** manual: contact, qualify, propose, unpropose, win, hold, resume, lose, cancel, reopen. System: `quote_created`, `quote_accepted`, `delivery_started`, `project_completed`.

**Behaviour changes, all on purpose**
1. A deal in DELIVERY can now be put on hold or cancelled (`HOLDABLE_STAGES` includes DELIVERY). It resumes to DELIVERY, which is allowed although DELIVERY cannot be chosen by hand. A deal paused from DELIVERY ends as CANCELLED, never LOST.
2. **Pause, cancel or lose never silently closes delivery work.** If the deal has an open handover (PENDING, CLARIFICATION_REQUESTED, ACCEPTED) or a project that is not COMPLETED/CANCELLED, each gets a `deal_review` event (HandoverEvent detail `{text}`, ProjectEvent `note`) and its receiver / owner gets a `lead.stage` notification linked to that handover or project. Nothing is closed or paused. The actor is never notified about their own change. Event labels added in `app/handovers/[id]/page.tsx` and `projectEventText`.
3. **Accepting a quotation that belongs to a deal now wins the deal** (QUALIFIED or PROPOSAL -> WON, `closedAt` stamped, owner notified). Already WON/DELIVERY/COMPLETED: deal untouched. NEW, CONTACTED, ON_HOLD, LOST, CANCELLED: the acceptance is REFUSED with a message ("ask its owner to resume", "ask the Sales head to reopen", "a cancelled deal is final") and nothing is saved. This is new behaviour that Finance will see; revisit if Finance should be able to accept regardless.
4. A paused deal whose `heldFromStage` is missing or impossible now offers nothing (it used to be guarded only by the old `nextFor`); found by an existing test while moving the rules.

**Deviations from the V3 text**
- NEW -> QUALIFIED stays two steps (NEW -> CONTACTED -> QUALIFIED): `tests/leads.test.ts` pins "stages cannot be skipped". Change both together if wanted.
- The Finance head, not the deal owner, accepts the quotation (slice 1.1 decision); `quote_accepted` is system-triggered from `actOnQuotation`.
- `delivery_started` and `project_completed` are defined and tested but NOT yet called: slice 1.4 (handover accept) and 1.5 (project complete) wire them. `Hold, cancel, lose` rows are done.
- Manual WON without a quotation still needs no note (D8 says "with a note"); unchanged here.

**Verification (actual)**
- `tests/workflow.test.ts` (25): every transition has a case; each succeeds for its actor in the right state; each is refused for the wrong person and in every wrong stage; reasons; forged ids (`toString`, `__proto__`); parity with the stage form over every stage x target x viewer; effects; pause/resume/lose/cancel columns; review flags and notifications; quote acceptance; delivery and completion preconditions; the pure-logic journey NEW -> COMPLETED; source pins for the write path. Eight mutation checks each made at least one test fail: anyone accepts delivery, completing a non-active project, no review flags, reason not required, won deal not skipped on quote accept, no STALE guard, pause clearing the win date, owner reopening a lost lead.
- Updated six old tests that pinned the old shape (DELIVERY "cannot be paused yet", resume/orphan expectations, and three source-text pins moving from `app/leads/actions.ts` to the workflow files). Intent kept.
- `npm test` here: 604 of 606; the 2 failures (`doc-logo`, `pdf`) are `Cannot find module '@pdf-lib/fontkit'` because this sandbox has no `node_modules`. Not caused by this slice.
- `tsc --strict` on `lib/workflow.ts`, `lib/lead-stages.ts` and `tests/workflow.test.ts`: 0 errors.
- NOT run: `tsc --noEmit` on the whole repo, `next build`, `workflow-server.ts` and the three edited actions (they need `@prisma/client` types and Next, absent here), any server action against Postgres.

**Risks to check first with a real engine:** `tx.lead.updateMany({ where: { id, stage: { in: [...] } } })` with a guard of two stages inside `$transaction`; `tx.notification.create({ data: { ...{ handoverId } } })` spread of a link object; `tx.handover.findFirst` / `tx.project.findFirst({ where: { handover: { leadId } } })` in `loadDealWork`; `metadata` with a `null` value in the audit JSON.

**Next action:** slice 1.4 (accepting a handover creates the project in the same transaction and moves the deal to DELIVERY, using `delivery_started`), then 1.5. Before that, if a machine with `npm ci` is available: `npm run lint && npm test` and click through a hold of a deal in DELIVERY and a quotation accept.


## 69. V3 slice 1.4: accepting a handover starts the project (2026-11-11, WRITTEN; PURE RULES TESTED; SERVER CODE NOT TYPE-CHECKED, NOT RUN AGAINST A DB)

Plan: `docs/V3-Phases.md` slice 1.4, `docs/V3.md` 4.2. When the receiver accepts a delivery handover that came from a lead, the project is created and the deal moves WON -> DELIVERY in the same transaction as the accept.

**What changed**
- `lib/workflow.ts`: `decideHandoverAcceptance(viewer, ctx)` -> `start` (WON: carries the `delivery_started` decision), `project_only`, or `block` (with a message). Pure, tested.
- `lib/projects.ts`: `projectDraftFromHandover` (name = handover title, description = deliverable, status PLANNING, bounded by MAX_NAME / MAX_DESCRIPTION) and `resolveProjectOwner` (receiver unless another ACTIVE member of the delivering department is named).
- `lib/workflow-server.ts`: `createProjectFromHandover(tx, h, actor, ownerId, now)` writes the project (`clientToken = handover-<id>`), its `created` event, the handover's `project_created` event, a `project.assigned` notification when the owner is not the actor, and the `project.create` audit row. It never opens a transaction.
- `app/handovers/actions.ts` `actOnHandover`: for `accept` on a handover with a `leadId`, after the guarded `updateMany` and the existing event, notification and timeline note: re-read the lead, `decideHandoverAcceptance`, `createProjectFromHandover`, and for `start` `applyEffects` (stage, timeline line, owner notification, audit). Then redirect to the new project.
- `app/handovers/[id]/page.tsx`: the accept form shows an optional "Project owner" select (active members of the receiving department, defaulting to the receiver) and the button reads "Accept and start project" for a lead's handover. The server re-checks the posted owner id.

**Behaviour, all on purpose**
1. **WON -> DELIVERY on accept** keeps the win date (`closedAt: keep`), clears the follow-up, writes a "Won -> Delivery" timeline line next to the existing "accepted" line, and notifies the Sales owner.
2. **Deal already DELIVERY or COMPLETED, or a handover sent before D9 from NEW/CONTACTED/QUALIFIED/PROPOSAL:** the project is created, the stage is left alone.
3. **Deal ON_HOLD, LOST or CANCELLED: the accept is REFUSED** with a message (resume / ask the Sales head to reopen / cancelled is final) and nothing is saved. Same rule as accepting a quotation (section 68). The receiver sees this as a new refusal; revisit if Technology should be able to accept regardless.
4. **No double notification.** The sender already gets `handover.accepted`, so the deal-moved notification is dropped when the lead owner is the sender. The old `project.started` notification to the sender is not sent on this path (it would be a third message for one click).
5. **Idempotency:** `Project.handoverId` is unique. A repeat accept is refused by `decide()` (ALREADY_DONE). If P2002 still fires, the transaction rolls back and the action redirects to the existing project.
6. **Handovers with no lead are unchanged:** accept does not create a project, and `/projects/new?handoverId=` stays the way to start one. `createProject` itself is untouched (it also serves handovers accepted before this slice, with owner and status chosen on its own form), so its transaction body was NOT extracted as the plan suggested; the lead path has its own helper. Merge them only if the two drift.

**Verification (actual)**
- `tests/handover-accept.test.ts` (13): start from WON for every open handover status; only the named receiver (sender, department head, other department each refused, in WON and outside it); closed or missing handover; DELIVERY / COMPLETED / pre-D9 stages give project only; ON_HOLD / LOST / CANCELLED refused with the right message; a second accept and sender / wrong-department accepts refused by `decide()`; owner resolution; project draft bounds; source pins (project written after the guarded update and before `applyEffects`, inside one transaction, in-transaction re-check, sender not notified twice, P2002 handled, helper never opens a transaction, unique `handoverId` in the schema, manual path kept, owner re-checked server-side).
- Mutation checks, each made at least one test fail: anyone accepts, paused deal not refused, WON never moves to DELIVERY, owner not checked, sender told twice, no in-transaction re-check.
- `npm test` here: 616 of 618; the 2 failures (`doc-logo`, `pdf`) are the same `Cannot find module '@pdf-lib/fontkit'` (no `node_modules` in this sandbox). Not caused by this slice.
- `tsc --strict` on the pure files and the new test: no errors except the missing `@prisma/client` / `@types/node` declarations of this sandbox.
- NOT run: `tsc --noEmit` on the whole repo, `next build`, the edited action and page, anything against Postgres.

**Risks to check first with a real engine:** `tx.lead.findUnique` with a `select` inside `$transaction` followed by `applyEffects` on the same row; `redirect()` after the transaction with a query string; the `<select defaultValue>` in a server component; `tx.project.create` with `clientToken` (unique) alongside `handoverId` (unique): either can raise P2002; `h` (a full `Handover` row) passed to `createProjectFromHandover` where a narrower type is declared.

**Next action:** slice 1.5 (project COMPLETED -> deal COMPLETED via `project_completed`, notify Finance; `lib/deal-finance.ts` `financialStatus`). Before that, with `npm ci` available: `npm run lint && npm test`, then click through accepting a lead's handover (project appears, deal shows Delivery, Sales owner notified once) and a refused accept on a paused deal.

## 70. V3 slice 1.5: project completion and invoice hooks (2026-11-11, WRITTEN; PURE RULES TESTED; SERVER CODE NOT TYPE-CHECKED, NOT RUN AGAINST A DB)

Plan: `docs/V3-Phases.md` slice 1.5. Completing a project that came from a deal completes the deal and tells Finance to invoice. A deal's financial status is derived on read.

**What changed**
- `lib/workflow.ts`: `decideProjectCompletion(viewer, ctx)` -> `complete` (deal in DELIVERY; carries the `project_completed` decision) or `skip`. `financeInvoiceNotice(organisation)` is the one line Finance sees. `DealContext.project` gained optional `viewerManages`.
- `app/projects/actions.ts` `changeProjectStatus`: inside the status transaction, after the guarded project update, when `ok.completes` and the project is not coming back from MAINTENANCE: find the deal through `Project.handover.leadId`, `decideProjectCompletion`, `applyEffects` (deal -> COMPLETED, timeline line, owner notification, audit), then one `deal.delivered` notification to each active Finance head other than the actor.
- `lib/deal-finance.ts` (new, pure): `financialStatus(invoices)` -> none / invoiced / partially_paid / paid; `dealTotals(invoices)` per currency; `FINANCIAL_LABEL`. Nothing is stored. No screen uses it yet (the Financials tab is slice 2.2).

**Behaviour, all on purpose**
1. **The department head may complete too.** The 1.3 rule said only the project owner; but `changeProjectStatus` already lets the owner or the department head change status, so a head completing a project would have left the deal stuck in DELIVERY. `project_completed` now allows the owner or a viewer whose project action passed `canManageProject` (`viewerManages`). A stranger is still refused by the workflow.
2. **The deal never blocks the project.** If the deal is not in DELIVERY (paused, cancelled, already completed, no deal, or a legacy project with no lead) the project completes and the deal is left alone. A deal paused during delivery stays paused; it was flagged for review when it was paused (section 68).
3. **Maintenance round trips are silent.** Completed -> Maintenance -> Completed never moves the deal again or notifies Finance again (by the `project.status !== "MAINTENANCE"` test, and because the deal is no longer in DELIVERY).
4. **Finance gets no link.** `Notification` has no invoice column, and Finance can open neither the lead (Sales only) nor the project, so the notification has no target; its title names the client only ("Delivery is complete for X: raise the invoice") and the person goes to Sales invoices. A link needs a schema change (an invoice or deal reference on `Notification`); left for slice 2.x if wanted. Recipients are the Finance head(s): `finance.records.*`, hence invoice rights, belong to the head alone today (`canManageRecords = isFinanceHead`), so "members with invoice permission" is the same set.
5. **Invoices never move the deal.** Creating, sending or paying an invoice with a `leadId` writes its timeline note and `lastActivityAt` only (pinned by a test). Financial status is read from the invoices; DRAFT and CANCELLED are ignored, currencies are never added together, and an overpayment counts as settled, never more.

**Verification (actual)**
- `tests/project-completion.test.ts` (10): completion from DELIVERY (stage, kept win date, guard, timeline, owner told, actor not); head vs stranger; every other stage and a missing project skip, MAINTENANCE skips; Finance notice; financial status for every case incl. drafts, cancelled, mixed currencies, overpayment, negative paid; purity of `deal-finance.ts`; write-path order pins (after the guarded update, deal before Finance, first completion only, actor excluded, no direct `db.lead` use); invoice actions never touch the stage.
- Mutation checks, each made at least one test fail: anyone completes, deal never completes, drafts counted, one currency settles all, overpayment uncapped, Maintenance re-notifies, actor notified. One mutant survived and is equivalent: removing the stage test in `decideProjectCompletion`, because the transition table's own `from: ["DELIVERY"]` refuses the same stages (kept as a second guard).
- `npm test` here: 627 of 629; the 2 failures (`doc-logo`, `pdf`) are the same missing `@pdf-lib/fontkit` (no `node_modules`). Not caused by this slice.
- `tsc --strict` on the pure files and the new test: no errors except this sandbox's missing `@prisma/client` / `@types/node`.
- NOT run: `tsc --noEmit` on the whole repo, `next build`, `changeProjectStatus`, anything against Postgres.

**Risks to check first with a real engine:** `tx.project.findUnique({ select: { handover: { select: { leadId } } } })` inside the status transaction; `tx.lead.findUnique` select including `organizationName` passed where `LeadLike` is expected; `tx.departmentMembership.findMany` with the nested `department: { slug }` and `user: { status }` filters; `Set` iteration (`for (const f of new Set(...))`) under the repo's TS target (use `Array.from` if `lint` complains).

**Phase 1 gate (not yet met):** the pure-logic journey is covered by `tests/workflow.test.ts`, but the scripted run against a scratch Postgres (`scripts/journey-smoke.mjs`) does not exist yet, and the baseline in V3-Phases ("Before Phase 1") has still never been run. Do not start Phase 2 until both pass.

**Next action:** write `scripts/journey-smoke.mjs` and run the baseline on a machine with `npm ci` and Docker Postgres: Enquiry -> Qualification -> Quotation -> Acceptance -> Handover -> Project -> Invoice -> Closure with no record made by hand. Then slice 2.1 (timeline reader).

## 71. V3 Phase 1 gate script: `scripts/journey-smoke.mjs` (2026-11-11, WRITTEN; NEVER RUN AGAINST A DATABASE)

Plan: `docs/V3-Phases.md` "Gate for Phase 1". Run with `npm run smoke:journey` (`tsx scripts/journey-smoke.mjs`), after `npx prisma migrate deploy`, on a scratch Postgres (`docker-compose.yml`'s `db` service is enough):
`SMOKE_CONFIRM_SCRATCH=1 DATABASE_URL=postgresql://eakos:...@localhost:5432/eakos_scratch npm run smoke:journey`.
It refuses to start without `SMOKE_CONFIRM_SCRATCH=1` or against a host other than localhost / 127.0.0.1 / ::1 / `db`. It leaves its rows (tagged with a run id) behind; use a throwaway database. It is not part of `npm test`.

**What it does.** Fixtures only: three departments (upserted), a Sales member, a Technology receiver, a Finance head, a client. Then no hand-made records between steps:
- **Journey A:** enquiry (NEW) -> contacted -> qualified -> quotation made (PROPOSAL) -> accepted by the Finance head (WON, win date) -> handover sent -> accepted (one project, deal DELIVERY, win date kept, sender told once) -> a second accept is STALE and a second project is refused by the unique key (P2002) -> project ACTIVE then COMPLETED (deal COMPLETED, Finance head told) -> invoice SENT, PARTIALLY_PAID, PAID with `financialStatus` following, stage untouched -> COMPLETED counts as won (`closedOutcomes`, 100%).
- **Journey B:** a deal in DELIVERY is put on hold (handover and project each get a `deal_review` event, nothing closed, receiver notified), resumed to DELIVERY, cancelled with a reason.
- **Probes C:** the CHECK constraints refuse DELIVERY without a win date, ON_HOLD without a reason, a blank cancellation reason; a decision made on an old stage is refused with STALE and writes nothing.
Every step runs the real pure functions (`decideTransition`, `decideQuoteAcceptance`, `decideHandoverAcceptance`, `decideProjectCompletion`) and the real write helpers (`applyEffects`, `createProjectFromHandover`, `loadDealWork`) inside real `$transaction`s, in the order the actions use.

**What it does NOT cover.** The server actions themselves (session, `redirect()`, `FormData` parsing, permissions at the HTTP layer), the pages, email. The action bodies are re-stated in the script (accept, quotation accept, project completion), so if an action changes, the script must change with it. The V3-Phases "click through once by hand" step is still required.

**Verification (actual).** Syntax checked; the confirm flag and remote-host guards were exercised; with a stub in place of `@prisma/client` the script resolved every import (`.ts` files through tsx) and reached its first database call. That is all: no assertion in it has ever run against Postgres, so expect it to find real problems. `tests/journey-smoke.test.ts` (3) pins the guards, that it is a script and not in `npm test`, that it imports no web framework, and that it covers every journey step. `npm test` here: 630 of 632 (same two missing-fontkit failures).

**Known things it is likely to flush out** (from the risk lists in sections 68-70): `updateMany` with `stage: { in: [...] }`; spreading a link object into `notification.create`; the nested `handover.leadId` select; `null` inside audit `metadata`; `new Set(...)` iteration under the repo's TS target; the `Lead` CHECK names and the enum order in the migrations.

**Gate status.** Phase 1 is NOT passed: the script and the baseline (`npm run lint`, `npm test`, `npm run build`, migrations on a scratch database, one manual click-through) have not been run anywhere. Record the result here, fix or list what fails, then start slice 2.1.

## 72. V3 slice 2.1: deal timeline reader, plus a real bug found in `lib/leads.ts` (2026-11-11, WRITTEN; PURE RULES TESTED; QUERY NOT RUN AGAINST A DB)

Plan: `docs/V3-Phases.md` slice 2.1. **Started before the Phase 1 gate has passed** (the plan says not to): the gate script `scripts/journey-smoke.mjs` still has never run because the Prisma query engine cannot be downloaded in this sandbox. Slice 2.1 is read-only and adds no migration, so it cannot damage Phase 1, but Phase 1 is still NOT signed off. Run the gate first on a machine with Prisma engines.

**Bug found and fixed (not part of the slice).** `lib/leads.ts` used `LEAD_SOURCES` (a runtime value) and `LeadLike` without importing them: `export * from "./lead-stages"` re-exports but does not bring names into scope. Probably introduced when slice 1.3 moved code into `lead-stages.ts`. Effects: `tsc --noEmit` failed (so `npm run lint` and `npm run build` would have failed), and `isSource()` threw a ReferenceError, which `createLead` calls, so creating a lead would have crashed. `npm test` stayed green because `tsx` strips types and no test called `isSource`. Earlier sections' "tsc: 0 errors outside tests/" was therefore not true for slice 1.3 onwards. Fixed by adding both names to the import; regression test in `tests/deal-timeline.test.ts`.

**Added**
- `lib/deal-timeline.ts` (pure; a test forbids database, session, framework, clock and permission-catalogue imports): `buildDealTimeline(input, limit)` merges `LeadInteraction`, `HandoverEvent`, `ProjectEvent`, `QuotationEvent`, `SalesInvoiceEvent` into `{ key, at, kind, source, actor, title, detail, href }`, newest first, ties by key, capped (default 100, max 300). `visibleSources()` for empty states.
- `lib/deal-timeline-server.ts`: `loadDealTimeline(viewer, leadId, limit)`, one read-only query, then the builder. A missing deal and a deal the viewer can see nothing of both return `[]`. It does NOT decide whether the viewer may open the deal; slice 2.2 must (`canAccessDeal`).
- No migration: all five event tables already have an index on (parent, time); a test pins that.

**Access (each source by its own module's rule; docs/V3.md section 6)**
- Lead notes and stage lines: `canAccessLead`. Handover events: `canAccessHandover`. Project events: `canAccessProject`, judged on the project, NOT on the handover it was found through (a bug in my first draft, found by a test). Quotation events: `finance.records.read` or the deal owner / Sales head (`canReadDealQuotation`). Invoice events: `finance.records.read` only.
- Consequences to know: the Sales owner does NOT see the Technology project's own events (they cannot open the project); they see the handover events if they sent it, and the lead's own "project started" line. A Technology receiver sees handover and project history but no Sales call notes, quotations or invoices. The Administrator sees nothing.
- Links appear only for sources the viewer could read; lead lines have no link.

**Mirrors.** Actions copy some events onto the lead timeline as NOTE lines (handover sent/accepted..., project started, quotation and invoice created). When the viewer can also see the source event, the copy is dropped so the step shows once. Matching is by regenerating the exact text with the helper that wrote it (`handoverTimelineNote`, `handoverSentNote`, `projectStartedNote`, `quotationLeadNote`, `invoiceLeadNote`); if wording changes the match fails and a line shows twice, never disappears. Someone who cannot see the source keeps the copy.

**Verification (actual)**
- `npm ci` works here. `prisma generate --no-engine` (with `PRISMA_SCHEMA_ENGINE_BINARY=/bin/true PRISMA_QUERY_ENGINE_LIBRARY=/bin/true`). `npm test`: baseline 670/670 before, 699/699 after (+29 in `tests/deal-timeline.test.ts`). `tsc --noEmit`: 0 errors in `app/` and `lib/`; the 6 old typing errors in `tests/` remain (backup-script, verify-restore x2, dept-rules, permissions, doc-logo).
- Five mutation checks each made tests fail: lead history shown to anyone (9), invoices to everyone (10), quotations to everyone (7), handover access check dropped (7), mirror dropped without seeing the source (3).
- NOT run: `next build`, `loadDealTimeline` against Postgres (nested `select` with `take` per parent, `detail` JSON), the Phase 1 gate, any browser. Nothing renders the timeline yet.

**Not done:** the page that shows it (slice 2.2), `canAccessDeal`, filters by source, pagination beyond the cap, timeline entries for tasks and notifications (not in the plan).

**Next action:** (1) on a machine with Prisma engines and Docker: `npm ci && npx prisma migrate deploy && npm run smoke:journey` (needs `SMOKE_CONFIRM_SCRATCH=1`), record the result under section 71. (2) Slice 2.2: `/deals/[id]` page using `loadDealTimeline` for its Timeline tab, `canAccessDeal`, redirect from `/leads/[id]`.

## 73. V3 slice 2.2: deal page `/deals/[id]` (2026-11-11, WRITTEN; PURE RULES TESTED; PAGE NOT RENDERED, NOT RUN AGAINST A DB)

Plan: `docs/V3-Phases.md` slice 2.2. **Phase 1 gate is still not passed** (section 71's script has never run against Postgres); this slice is read-only apart from the existing lead actions and adds no migration.

**Added**
- `lib/deal-access.ts` (pure): `dealAccess(viewer, deal, viewerCanReadFinance)` -> `{ lead, handover, project, invoice, any }`; `canAccessDeal` = `any`. It is the union of `canAccessLead`, `canAccessHandover`, `canAccessProject` and, for invoices, `finance.records.read` on a deal that has at least one invoice. Also `dealRef(id)` (derived "D-XXXXXX" from the end of the id: **deals have no stored number**; a real number needs a migration, left open), `parseDealTab`, `visibleDealTabs`.
- `lib/deal-stage-bar.ts` (pure): `buildStageBar` -> Lead, Quote, Handover, Project, Invoice as done / current / locked, from the stage plus only the facts the viewer may read. ON_HOLD keeps the position it paused from; LOST and CANCELLED lock every step.
- `lib/deal-page-server.ts`: `loadDeal(viewer, id)`. Returns null for a missing and a forbidden deal alike; the page answers both with `notFound()`. Every list is cut to what the module behind it would show (quotations: Finance or owner/Sales head; invoices: Finance only).
- `app/deals/[id]/page.tsx` (+ `loading.tsx`, `error.tsx`): header (name, deal ref, stage chip, Sales owner, delivery owner, follow-up), stage bar, tabs by `?tab=`: Overview, Timeline (`loadDealTimeline`), Scope and documents (quotations), Delivery (handovers, project), Financials (invoices, `dealTotals`, `financialStatus`), Activity (follow-up tasks). Tabs a viewer has no door to are not listed and a typed `?tab=` falls back to Overview.
- `app/leads/[id]/page.tsx` is now only a redirect to `/deals/<id>`, forwarding `error` and `ok`, so the five lead actions (unchanged, still redirecting to `/leads/<id>`) keep working and their messages still show. List, handover and quotation links now point straight at `/deals/`.

**Decisions**
1. A viewer who got in only through a handover or project (a Technology receiver) sees the handover's title or project name instead of the client name, no contact card, and only the Overview, Timeline and Delivery tabs. Finance sees the name (invoices already carry the client).
2. "Scope and documents" holds quotations only. The restricted document register is not linked from a deal (no link between them exists in the schema).
3. The "next action" in the header is the follow-up date for Sales; the banner is slice 2.3.
4. The Administrator role still opens nothing.

**Verification (actual)**
- `tests/deal-page.test.ts` (18). Six mutation checks each failed at least one test: invoice door without the finance right, access = lead only, receiver gets Activity, closed deal not locked, paused deal ignoring where it paused from, client name always shown. One real bug was found by a test and fixed: an ON_HOLD deal with no resume stage showed Lead as done.
- Two older tests were updated for the move: `deal-links` (the quotation link rule is now pinned on the deal page) and `permissions` (`canAccessDeal` named record-level).
- `npm test`: 717 of 717. `tsc --noEmit`: 0 errors in `app/` and `lib/`; the same 6 old errors in `tests/`.
- NOT run: `next build` (this sandbox cannot reach Google Fonts, so `app/layout.tsx` fails before any page compiles), `loadDeal` against Postgres, any browser.

**Risks to check first with a real engine:** the nested `handovers -> project -> members` select with `take: 20`; `access` cast to `DealAccess`; `Overview` and `ActivityTab` as async server components inside one page; `can(user, ...)` accepting the session user's shape; the sales-invoice link `?leadId=` for Finance.

**Next action:** (1) run the Phase 1 gate and a click-through on a machine with Prisma engines and network. (2) Slice 2.3: next-action banner on `/deals/[id]`.

## 74. V3 slice 2.3: next-action banner (2026-11-11, WRITTEN; PURE RULES TESTED; NOT RENDERED, NOT RUN AGAINST A DB)

`nextAction(input)` and `waitingLabel(since, now)` in `lib/workflow.ts` (pure; `now` is passed in). One rule per state, first match wins: NEW/CONTACTED/QUALIFIED -> Sales owner; PROPOSAL -> Finance head to send a draft, Sales owner to follow up a sent one; WON -> hand over / receiver accepts (waiting from `sentAt`) / Sales answers clarification or revises / receiver starts the project; DELIVERY -> project owner; COMPLETED -> Finance head raises the invoice, then collects payment; paid, LOST, CANCELLED -> none; ON_HOLD -> Sales owner decides.
The deal page (`app/deals/[id]/page.tsx`) shows it above the tabs, passing only facts the viewer may read and a link only when the same check as the matching button allows it. A viewer who cannot see a record still gets a stage-based owner ("Delivery team").
Tests: `tests/next-action.test.ts` (7); three mutants (wrong handover owner, paid still asks, closed deals still ask) each failed. `npm test` 724/724; `tsc` 0 errors in `app/` and `lib/`.
**Gap found, not fixed:** a Finance head opens a deal only through an invoice (section 73), so before the first invoice exists they cannot open the deal to raise it, and the Finance notification from 1.5 has no link. Needs a decision: let Finance read deals in COMPLETED, or add a deal link to `Notification`.
**Next action:** Phase 1 gate and click-through; then decide the Finance gap; then Phase 3 slice 3.1 (My Work aggregator).

## 75. V3 slice 3.1: My Work aggregator (2026-11-11, WRITTEN; PURE RULES TESTED; QUERIES NOT RUN AGAINST A DB; NO PAGE YET)

`lib/my-work.ts` (pure) builds `{ key, kind, title, detail, href, dueAt, overdue, at }` items from: handovers awaiting me (PENDING as receiver, overdue after the ack window; CLARIFICATION_REQUESTED as sender), follow-ups due or overdue (`followUpState`), my open tasks, approval queues with a non-zero count, SENT quotations expiring within 7 days or already past, overdue issued invoices, my unresolved incidents. Sort: overdue (oldest due first), due today, then newest; ties by key. `lib/my-work-server.ts` `loadMyWork(viewer)` reads each source with that module's own filter (`visibleTaskWhere`, `visibleLeadWhere`, `leaveReviewWhere`, `expenseWhere`, `purchaseWhere`), personal ones by the viewer's id, quotations and invoices only with `finance.records.read`, incidents only for `canViewAssets`. A failing source is skipped and named in `failed`.
**Decisions:** (1) "clarification answered" is not a separate item: once the sender answers, the handover is PENDING again and appears for the receiver; the sender's item is the open question. (2) Approvals are one item per queue with a count, linking to the queue, not one per record. (3) Quotations and invoices show to Finance readers only, so a Sales owner does not see their own expiring quotation here (they have the deal's next-action banner); revisit in 3.2 if wanted. (4) Items link to the record page; the action is on that page.
Tests: `tests/my-work.test.ts` (9); four mutants (receiver check dropped, upcoming follow-ups included, sort order, drafts expiring) each failed. `npm test` 733/733; `tsc` 0 errors in `app/` and `lib/`. NOT run: any query, any page.
**Next action:** slice 3.2 (role-aware home leading with `loadMyWork`; keep `scripts/check-home.mjs` and `tests/home-page.test.ts` green). Still open: Phase 1 gate, and the Finance-cannot-open-a-deal gap (section 74).

## 76. V3 slice 3.2: role-aware home (2026-11-11, WRITTEN; PURE RULES TESTED; PAGE NOT RENDERED, QUERIES NOT RUN AGAINST A DB)

`app/page.tsx` now leads with **Needs you** (`loadMyWork`, slice 3.1; first 8 items, the rest behind "Show N more" so every pending action is on Home; a failed source is named; empty and all-failed states are distinct), then **one block per role held**, then the existing tiles and company sections. The old "Next up" task table is gone (open tasks are already in Needs you).
`lib/home.ts` (pure): `homeBlocks(viewer)` -> ordered subset of `sales` (Sales member), `sales-head` (Sales head, in addition), `tech-lead` (Technology head: delivery requests PENDING for the department, oldest first, overdue flagged), `tech-member` (Technology member who is not the head: my blocked tasks), `finance` (same right as `finance.records.read`: overdue, awaiting payment, draft invoices, quotations expiring in 7 days), `management` (head of Management: COUNTS ONLY, no names). Each gate is the module's own predicate; Administrator alone, plain Finance members and a department whose record was not loaded get nothing. Also `stalledDeals`, `splitWork`, `workHeadline`, `waitingDays`.
`lib/home-server.ts` `loadHome(viewer)` loads only the blocks the viewer holds, each with that module's filter (`visibleLeadWhere`, `visibleTaskWhere`, the viewer's own head departments); a block that fails is listed in `failed` and shows "could not be loaded" instead of vanishing. `lib/home-ui.tsx` renders them.
**Decisions:** (1) "Stalled" is a stand-in: open deal with no activity for 14 days (`STALLED_AFTER_DAYS`); slice 4.1 replaces it with the configurable `isStalled`. (2) A Technology head does not also get the member block (tiles above cover their tasks). (3) The Finance block has no "deals ready to invoice" count: Finance still cannot open a deal before its first invoice (section 74 gap), so such a count would have no link. Resolve that gap, then add it. (4) Sales owners still do not see their expiring quotations in Needs you (section 75 decision 3); unchanged.
Tests: `tests/home.test.ts` (12); six mutants (member shown to head, Management gate loosened, open-stage filter dropped, threshold off by one, "show more" emptied, Administrator granted Sales) each failed. `npm test` 745/745; `check-home` passes. `tsc`: Prisma engine download is blocked in this sandbox, so the client could not be generated; the only errors in the new files are the usual implicit-any "client not generated" kind, none of any other kind.
**Not done:** gate check (each role's test user sees every pending action and nothing they cannot open) needs a database; click-through of Home as Sales, Sales head, Tech head, Tech member, Finance head, Management head.
**Next action:** build and click through Home per role; then slice 3.3 (sidebar regrouped by journey, search by client, deal number, project name or invoice number).

## 77. V3 slice 3.3: sidebar by journey, and deal search (2026-11-11, WRITTEN; PURE RULES TESTED; NOT RENDERED, QUERIES NOT RUN AGAINST A DB)

**Sidebar.** The menu moved out of `lib/shell.tsx` into pure `lib/nav.ts` (`navGroups(viewer, isHead, counts)`); the shell only draws it. Groups: (main) My work, Search, Tasks, My department; **Deals** (Leads, Pipeline summary, Sales quotations, Clients); **Delivery** (Handovers, Projects, Service requests, Technical assets, Incidents, Releases); **Money** (Sales invoices, Invoices & quotes, Expenses, Purchases, Vendors, Renewals, Document templates); **People** (Leave, Holidays, Directory, HR overview, Documents, Checklists); **Company** (Pulse, Hub, Applications, Service status, Notifications, Account settings); **Admin**. Every link kept the permission key it had; empty groups are dropped. Source-grep tests that read the menu from `lib/shell.tsx` now read `lib/nav.ts` (permissions, audit-log, apps-status, doc-template, backup-wiring, quotations, search), and the permissions catalogue checks scan `lib/nav.ts` too.
**Search.** The `leads` group is replaced by `deals` (it matched everything the leads group did, for the same people). `lib/deal-search.ts` `dealsWhere(viewer, q, canReadFinance)` is an OR of doors, each `access AND term`: lead door (Leads page filter; company, contact, email, phone, client name), handover door (Handovers filter; handover title), project door (Projects filter on the matched project; project name), invoice door (finance right and the deal has an invoice; invoice number, client, company). Deal number `D-XXXXXX` (what the deal page shows) matches the end of the id, only in that exact form, inside any door. A result shows the company name only to people who see it on the deal page (lead or invoice door), otherwise the handover title, like the deal page header. Result detail is deal number and stage only.
Tests: `tests/nav.test.ts` (8; includes no dead links for ten kinds of viewer, no duplicate links), `tests/deal-search.test.ts` (9). Mutants (finance door always on, handover/project access dropped, project term outside project access, company shown to everyone, lead access dropped, Clients/Releases/Admin shown to all, a wrong href) each failed; one survivor (deal number outside handover access) led to the last test. `npm test` 760/760; `check-home` passes. `tsc`: Prisma client could not be generated here (engine download blocked); new files show only the "client not generated" kinds.
**Decisions:** Service requests sit under Delivery; Checklists under People; Notifications stay under Company. Deal search matches a deal's company name for Finance only through the invoice door. The Finance-cannot-open-a-deal gap (section 74) still stands, so a Finance user finds only deals that already have an invoice.
**Not done:** rendering, active-link highlighting for `/deals/...` (the Leads link is not highlighted on a deal page), `/leads` list still exists beside deals, global search ranking.
**Next action:** build and click through every role's sidebar and a deal search per door (owner by company, receiver by project name, Finance by invoice number, anyone by `D-XXXXXX`); Phase 3 gate; then Phase 4.1 SLA settings, which replaces the 14-day stand-in for stalled deals.

## 78. V3 slice 4.1: SLA settings, `isStalled` (2026-11-11, WRITTEN; PURE RULES TESTED; PAGE NOT RENDERED, QUERIES NOT RUN AGAINST A DB)

Plan: `docs/V3-Phases.md` slice 4.1. **Phase 1 and Phase 3 gates are still not passed** (they need Postgres). No migration: the limits are `AppSetting` rows.

**Added**
- `lib/sla.ts` (pure): three limits, `ackHours` (default 24), `dealStageDays` (14), `projectUpdateDays` (7); keys `sla.ackHours`, `sla.dealStageDays`, `sla.projectUpdateDays`. `resolveSla(rows, env)`: saved value, then `HANDOVER_ACK_HOURS` (acknowledgement only), then default; a bad saved value is ignored. `parseSlaForm(group, raw)`: whole numbers only (hours 1-720, days 1-365), each group reads only its own fields. `isStalled(deal, now, settings)` (open stages only, at the limit counts), `isProjectUpdateOverdue` (Planning/Active; **nothing calls it until slice 4.2**), `ackCutoffFor`, `formatLimit`.
- `lib/sla-server.ts` `loadSla()`: one read of at most three rows. It throws on a failed read instead of falling back to defaults (a silently changed threshold would mislabel work).
- `/time-limits` (`app/time-limits/page.tsx`, `actions.ts`): Sales head sets the deal limit (`sales.sla.manage`), Technology head the acknowledgement and project-update limits (`tech.sla.manage`). Denied saves write an audit event and redirect home; saves are one transaction with a `sla.update` audit event holding from/to values; input is kept on a validation error. Sidebar link "Time limits" (Company group) for those two heads only. Audit prefix `sla` labelled.
- Wired: Home (stalled list and its "No activity for N days" note, Tech head overdue requests, Management count), My Work handover overdue flag, Handovers list and detail, Pipeline summary. `ackWindowHours()` remains only as the environment default inside `loadSla`; `STALLED_AFTER_DAYS` remains as the default argument of `stalledDeals`.

**Decisions**
1. **The page is `/time-limits`, not under `/admin` as the plan text says.** Everything under `app/admin` is Administrator-only and pinned by `tests/permissions.test.ts` and `tests/nav.test.ts` (RULES 2.7); a head could not open it there.
2. The deal clock is `Lead.lastActivityAt`; deals have no "entered this stage" timestamp. A real per-stage clock needs a column, left open.
3. The Administrator role alone changes none of these limits.
4. Fractions (minutes) are accepted when stored directly in `AppSetting`, so the slice 4.2 gate can run with minutes; the form never allows them.

**Verification (actual)**
- `npm test` here: 739 tests, 737 pass. The 2 failures are `tests/pdf.test.ts` and `tests/doc-logo.test.ts`: `Cannot find module '@pdf-lib/fontkit'` (no `node_modules` in this sandbox, unrelated to this slice). `node scripts/check-home.mjs` exits 0.
- New: `tests/sla.test.ts` (17). Six mutants each failed at least one test: boundary off by one, closed deals stalling, saved values ignored, saved source not reported, deal limit open to anyone, Home ignoring the setting. Two existing guards caught real design conflicts and the page was moved (decision 1); the audit-prefix guard led to the `sla` label.
- `tsc --noEmit`: not meaningful here (no `node_modules`, 9071 errors of the missing-module kind); `lib/sla.ts` shows none of its own.
- NOT run: `next build`, the page in a browser, `loadSla` or the save transaction against Postgres, any click-through as each head.

**Next action:** (1) on a machine with network: `npm ci && npm test && npm run lint && npm run build`, then open `/time-limits` as the Sales head and the Technology head, save, and see Home, Pipeline and a handover change. (2) Slice 4.2: escalation job (owner first, head after a second threshold, one notification per item per threshold, idempotency key), using `loadSla`, `isStalled`, `isProjectUpdateOverdue`. Still open: Phase 1 gate, Phase 3 gate, and the Finance-cannot-open-a-deal gap (section 74).

## 79. V3 slice 4.2: escalation job (2026-11-11, WRITTEN; PURE RULES AND THE GATE TESTED IN MEMORY; RUNNER NOT RUN AGAINST A DB; MIGRATION NOT APPLIED)

Plan: `docs/V3-Phases.md` slice 4.2. **Phase 1 and Phase 3 gates are still not passed.** This slice adds a migration (`20261222000000_escalations`, one new table, nothing altered).

**Added**
- `lib/escalation.ts` (pure): `levelReached`, `planEscalations(candidates, now, alreadySent)`, `escalationKey`, `escalationTitle`, `escalationLink`, `escalationIntervalMs`. Level 1 at the limit (from slice 4.1) -> the owner. Level 2 at `ESCALATION_FACTOR` (2) times the limit -> the head, only if the head is not the owner. If both are due and nothing was sent (job was down, limit lowered), the owner notice is planned first, then the head's. No active owner -> the heads get level 1 and level 2. No head -> only the owner.
- `Escalation` table (`prisma/schema.prisma`, migration): one row per `(kind, itemId, level, clockStart)` with a **unique index = the idempotency key**; CHECKs on kind (`handover`, `deal`, `project`) and level (1, 2); no foreign keys, so the history outlives the item. `clockStart` is the handover's `sentAt`, or the deal's / project's last activity, so new activity starts a new episode and a later stall may notify again.
- `lib/escalation-server.ts` `runEscalations(now)`: reads PENDING handovers past `ackHours`, open deals (NEW..PROPOSAL) past `dealStageDays`, Planning/Active projects past `projectUpdateDays` (last update = newer of `updatedAt` and the latest `ProjectEvent`), 300 per kind per run, narrow selects (ids, dates, owner, department; no client, title or name). Owner must be ACTIVE. Heads: active HEAD members of the receiving department (handover), the project's department (project), Sales & Marketing (deal). Each notice is written in ONE transaction: the `Escalation` row plus the `Notification` rows (type `escalation.<kind>.l<level>`, title says what is overdue and since when, link through `handoverId` / `leadId` / `projectId`). A unique violation (P2002) or a deleted item (P2003) is a skip; anything else is reported in `failed` and logged. A kind that fails to load does not stop the others; a failed settings read stops the run and is reported.
- `lib/escalation-worker.ts`, started from `instrumentation.ts` beside the mail worker: first pass after at most 30 s, then every `ESCALATION_INTERVAL_SECONDS` (default 300, clamped 5-3600); `ESCALATION_JOB=off` stops it; never overlaps itself. Both variables are in `docker-compose.yml` and `.env.example`. Notifications reach email through the existing outbox.

**Decisions**
1. Head threshold = 2 x the owner threshold, a constant, not a setting. Making it a fourth saved limit is small (one more field on `/time-limits`) if wanted.
2. A recipient is only ever linked to a page they can open: the receiver and the receiving department's head open the handover, the project owner and the department's head open the project, the lead owner and the Sales head open the lead (which redirects to the deal).
3. Titles carry no names, ids, amounts or client (RULES 3); the record has the detail.
4. The job never notifies about work on hold, won, delivered or closed, nor about CLARIFICATION_REQUESTED handovers (the sender owes the answer; not part of the plan).
5. No audit event per notice: the `Escalation` table is the record. Add one if the audit log should show them.

**Verification (actual)**
- `tests/escalation.test.ts` (16), including the slice gate in memory: with a 1-minute limit and the job running every 10 s for 10 minutes, a stalled handover gives exactly one owner notice (at the limit) and one head notice (at twice the limit). Seven mutants each failed at least one test: boundary off by one, idempotency dropped, owner also told as head, head told at the first threshold, clock start left out of the key, inactive owner told, record written outside the transaction. Two existing tests were corrected: `deal-links` lists the migrations after it (now includes this one), and `doc-template` read every model after DocTemplate as if it were DocTemplate (now cut to its own block).
- `npm test`: 755 tests, 753 pass; the 2 failures are `pdf.test.ts` and `doc-logo.test.ts` (`Cannot find module '@pdf-lib/fontkit'`, no `node_modules` here). `check-home` exits 0.
- `tsc`: not meaningful without `node_modules`; the new files show only missing-module, implicit-any-from-ungenerated-client and missing-`NodeJS` errors.
- NOT run: the migration, `runEscalations` against Postgres (nested `select` with `take: 1` on events, `createMany`, P2002 handling), the worker in a running server, `next build`, any email.

**Next action:** (1) on a machine with network and Docker: `npm ci && npx prisma migrate deploy && npm test && npm run lint && npm run build`. (2) Gate with real rows: set the three limits to minutes directly in `AppSetting` (the form refuses fractions; `resolveSla` accepts them), set `ESCALATION_INTERVAL_SECONDS=5`, create a handover, watch for one owner and one head notification, and confirm a second pass adds none. (3) Slice 4.3 (blockers: required reason on BLOCKED, project blocker note via `ProjectEvent`, shown on the deal's Delivery tab and in the Sales owner's My Work). Still open: Phase 1 and Phase 3 gates and the Finance-cannot-open-a-deal gap (section 74).

## 80. V3 slice 4.3: blockers (2026-11-11, WRITTEN; PURE RULES TESTED; PAGES NOT RENDERED, QUERIES NOT RUN AGAINST A DB; NO MIGRATION)

Plan: `docs/V3-Phases.md` slice 4.3. **Phase 1 and Phase 3 gates are still not passed**, and the slice 4.2 migration is still not applied. This slice adds **no migration**: a blocker is a line in an event table that already exists.

**Added**
- `lib/blockers.ts` (pure): `parseBlockerReason` (trimmed, blanks collapsed, 3-500 characters), `taskBlockedReason(status, latestStatusDetail)`, `currentProjectBlocker(events)` (newest of `blocker` / `blocker_cleared` decides, any row order), `decideProjectBlocker(viewer, project, "set" | "clear", reason, current)`, `blockerItems` (My Work), `blockedFor`.
- TASK: `updateStatus` (`app/tasks/actions.ts`) refuses BLOCKED without a reason; the reason is saved in the `status` TaskEvent (`detail.reason`). Leaving Blocked needs none. The task page shows a "Blocked: reason" banner, a reason field beside the status picker, and the reason in the history line. A task blocked before this slice shows "no reason was recorded".
- PROJECT: `setProjectBlocker` / `clearProjectBlocker` (`app/projects/actions.ts`, one shared `writeBlocker`): one transaction, one `ProjectEvent` (`type` `blocker` with the reason as `note`, or `blocker_cleared`), one audit event (`project.blocker.set` / `.clear`). Project page: red banner with age and who noted it, and a "Blocker" card (owner or department head, while Planning / Active / On hold). `projectEventText` reads "Blocked" / "Blocker cleared", so both timelines show it.
- DEAL: the Delivery tab has a "Blocked" card listing the project blocker note and the deal's BLOCKED tasks with their reasons (`lib/deal-page-server.ts` returns `blockers` and `projectIds`).
- MY WORK: the Sales owner gets one "Blocked delivery" item per open project blocked on a deal they own in DELIVERY, linking to `/deals/<id>?tab=delivery`. A blocked task assigned to anyone now shows its reason in My Work (`taskItems` takes an optional `blockedReason`). New `WorkKind` `blocker` (label in `lib/home-ui.tsx`).

**Decisions**
1. **Sales reads the project note, not the project.** The Sales owner cannot open the delivery project (`canAccessProject`), so the blocker is read from all the deal's projects, one line each, and shown to anyone who already gets the Delivery tab. The project's name and link appear only if the viewer may open it. This is the one line the delivery team writes for Sales.
2. **Task reasons stay with whoever can open the task.** The deal's blocked-task list uses `visibleTaskWhere`, like the Activity tab. Sales sees no Technology task reasons.
3. **Only the owner or the department head sets or clears the project blocker**, and only while delivery is open. Sales, members, the Administrator role alone and anyone else cannot.
4. **No notification.** The note is free text (RULES 3) and the plan names only the two places above. Add a generic "a project on your deal is blocked" notification if wanted, one per set, never the reason.
5. A project blocker does not change the project's status and does not stop the escalation job. It writes a `ProjectEvent`, which the job counts as a project update (section 79), so a blocked project stops escalating for `projectUpdateDays` after it is noted or changed. Say so if that is not wanted.
6. A project that was blocked and then moved to Completed, Maintenance or Cancelled shows no blocker anywhere (open projects only).

**Verification (actual)**
- `tests/blockers.test.ts` (10). Five mutants each failed at least one test: open-project check dropped, cleared event ignored, manage check dropped, task reason not enforced, My Work reading anyone's deals (not just the viewer's).
- `npm test` here: 765 tests, 763 pass. The 2 failures are the same as before: `tests/pdf.test.ts` and `tests/doc-logo.test.ts` (`Cannot find module '@pdf-lib/fontkit'`, no `node_modules` in this sandbox). `node scripts/check-home.mjs` exits 0.
- NOT run: `tsc` (no `node_modules`), `next build`, the task page, project page or deal Delivery tab in a browser, the nested `events ... take: 1` selects and the new transaction against Postgres, any click-through as owner, head, Sales owner or a Technology member.

**Next action:** (1) on a machine with network and Docker: `npm ci && npx prisma migrate deploy && npm test && npm run lint && npm run build`. (2) Click through: as a Technology member block a task without a reason (refused) and with one (shown on the task and the deal's Delivery tab if the viewer may open it); as the project owner mark the project blocked and see the Sales owner's Home list it and the deal's Delivery tab show it; clear it and see both disappear. (3) Slice 4.4 (reassignment: handover receiver while PENDING, project owner, ownership event and notice to old and new owner, offboarding hook in `lib/offboarding-server.ts`). Still open: Phase 1 and Phase 3 gates, the slice 4.2 migration, and the Finance-cannot-open-a-deal gap (section 74).

## 81. V3 slice 4.4: reassignment (2026-11-11, WRITTEN; PURE RULES TESTED; PAGES NOT RENDERED, TRANSACTIONS NOT RUN AGAINST A DB; NO MIGRATION)

Plan: `docs/V3-Phases.md` slice 4.4. **Completes Phase 4 as written.** Phase 1 and Phase 3 gates are still not passed, and the slice 4.2 migration is still not applied. No migration here.

**Added**
- `lib/reassign.ts` (pure): `decideReceiverChange`, `decideProjectOwnerChange`, history texts, `reassignRecipients`, `shouldTellNewPerson`, `openRecordRows`.
- HANDOVER receiver (`reassignReceiver`, `app/handovers/actions.ts`): only while PENDING; by the current receiver or a head of the receiving department (not the sender, not the Administrator role alone). New receiver: active, in the receiving department, not the sender (DB CHECK), not the current receiver. One transaction: write guarded on `status = PENDING` and the old receiver, a `receiver_changed` event naming both people, **`sentAt` reset** so the new person gets a full acknowledgement window, a `handover.received` notice to the new receiver, a `handover.reassigned` notice to the old one (not when they did it themselves), audit `handover.reassign`. Handover page: "Pass to someone else" card, its picker holds only people the action accepts.
- PROJECT owner (`reassignProjectOwner`, `app/projects/actions.ts`): by the owner or a head of the project's department, while Planning / Active / On hold / Maintenance; new owner active and in that department. Guarded write on owner and status, `owner_changed` history line naming both people, `project.assigned` / `project.reassigned` notices, audit `project.reassign`. Project page: "Change owner" card.
- LEAD owner: already existed (`reassignLead`, `LeadInteraction` OWNER); unchanged.
- OFFBOARDING hook (`offboardPerson`): moved deals now get a history line (`OFFBOARD_LEAD_TEXT`) and moved deals, projects and handovers notify the new person (not when the administrator is the new person); moved PENDING handovers restart the acknowledgement clock. The person's page lists the deals, handovers and projects that will move (`loadOpenRecords`, first 10, "and N more"), **by reference only** (D-XXXXXX, H-/P- plus last six characters of the id, department, stage or status): no client names, titles or amounts, because the Administrator role opens none of them (RULES 2.7). Collapsed by default under the offboarding card.

**Decisions**
1. Receiver changes while PENDING only, as the plan says: after a clarification request or acceptance a person is already working it.
2. The sender cannot choose or change the receiver. They can cancel and resend.
3. Resetting `sentAt` also starts a new escalation episode (section 79 keys on it): the old receiver's pending notices stay in history, the new receiver is escalated only after a full window. Intended.
4. The offboarding list is references only (see above). The plan said "listed for reassignment before access is removed"; the Administrator cannot reassign deals or handovers, so the list tells them what moves and the heads can hand any of it on afterwards. Offboarding still moves everything to the named person in one transaction, and is not blocked by this.
5. A deal's owner is not reassigned from the project or handover pages: that stays on the deal page.
6. A new notice type was added in each of two places (`handover.reassigned`, `project.reassigned`); types are free text, no whitelist needed changing.
7. One notice per moved record on offboarding (a person with 50 deals gets 50). Say if one summary notice is preferred.

**Verification (actual)**
- `tests/reassign.test.ts` (9). Five mutants each failed at least one test: PENDING check dropped, sender allowed as receiver, manage check dropped on project owner, acknowledgement clock not restarted on a manual change, not restarted on offboarding. One existing guard (`project-roles.test.ts`, no "Delivery owner" text on the project page) made me name the card "Change owner".
- `npm test` here: 774 tests, 772 pass; the 2 failures are `pdf.test.ts` and `doc-logo.test.ts` (`Cannot find module '@pdf-lib/fontkit'`, no `node_modules` here). `node scripts/check-home.mjs` exits 0.
- NOT run: `tsc` (no `node_modules`), `next build`, the new forms in a browser, any transaction against Postgres, the offboarding action end to end, any click-through as a receiver, a head or the Administrator.

**Next action:** (1) on a machine with network and Docker: `npm ci && npx prisma migrate deploy && npm test && npm run lint && npm run build`. (2) Click through: as the receiver pass a pending handover to a colleague (new person sees it in My Work, old one gets a notice, history shows both names); as a Technology head change a project's owner; offboard a test person who owns a deal, a project and a pending handover and check each record's history and the new person's notices. (3) Phase 4 gate with minutes in `AppSetting` (section 79 next action). (4) Phase 5: public enquiry form, assignment rules, management view. Still open: Phase 1 and Phase 3 gates, the slice 4.2 migration, the Finance-cannot-open-a-deal gap (section 74).

## 82. V3 slice 5.1: public enquiry form (2026-11-11, WRITTEN; PURE RULES AND THE SLICE GATE TESTED IN MEMORY; SERVER CODE NOT TYPE-CHECKED, NOT RUN AGAINST A DB; MIGRATION NOT APPLIED)

Plan: `docs/V3-Phases.md` slice 5.1. **First slice of Phase 5.** Phase 1 and Phase 3 gates are still not passed and the slice 4.2 migration is still not applied (so is this one: `20261223000000_enquiry_intake`).

**Added**
- `lib/enquiry.ts` (pure): zod validation (`validateEnquiry`), the signed form token (`issueFormToken` / `checkFormToken`), keyed hashes (`hashFor`), the visitor's bucket (`clientBucket`), the throttle numbers and rule (`LIMITS`, `throttleReason`), the owner rule (`chooseEnquiryOwner`), and `processEnquiry`, the whole decision over an `EnquiryStore` interface. `lib/enquiry-form-state.ts` holds the few import-free constants the browser needs.
- `lib/enquiry-server.ts`: the Prisma store, run in ONE `db.$transaction` behind `pg_advisory_xact_lock` per address, so simultaneous posts are counted one after another. Writes, together: the Lead (source "Website", created by the system user, `clientToken` `web-<nonce>`), an OWNER history line, a NOTE with the message, one `lead.enquiry` notice to the owner ("New website enquiry", no personal data), an `enquiry.submit` audit event, and the "accepted" attempt row.
- `app/enquiry/` (public): `page.tsx` (token issued per request, `force-dynamic`), `enquiry-form.tsx` (`useFormState`, keeps the visitor's input after an error), `actions.ts`, `thanks/page.tsx` (fixed address, nothing echoed), `error.tsx`, `loading.tsx` (the root `loading.tsx` would draw the signed-in shell).
- Schema + migration: `EnquiryAttempt` (`ipHash`, `emailHash`, `outcome`, `createdAt`). Keyed hashes only; CHECK on `outcome`; no existing data touched.
- `middleware.ts`: `enquiry` added to the exemptions. `Caddyfile`: `request_body` cap of 32 KB on `/enquiry*`. `lib/audit-log.ts`: label for the `enquiry` action prefix. `app/admin/users/actions.ts`: `setUserStatus`, `resetUserPassword` and `reactivatePerson` refuse the system account.

**How a post is handled (order matters)**
1. Token: forged, malformed or older than 12 hours -> "form expired" with a fresh token, nothing written. Under 3 seconds -> "sent too quickly", nothing written.
2. Address limit. A blocked request writes nothing, so a block does not extend itself and a flood cannot grow the table.
3. Honeypot filled -> redirect to the thanks page, no lead, attempt recorded (so a bot is cut off like any other flood).
4. Validation (zod). A mistake is an attempt too; the field with the problem is marked.
5. Per-email and overall limits, then the owner, then the writes. The same form posted twice creates one lead.

**Decisions (all UNCONFIRMED by stakeholders)**
1. **Fields.** Name, email and message are required; organisation and phone are optional. A blank organisation files the lead under the person's name (`Lead.organizationName` is required). The existing "email or phone" rule is stricter here: an enquiry without an email cannot be answered.
2. **The message lives in the lead history** as a NOTE by "Website enquiries" (the lead has no message column). It is visible to the owner and the Sales head only, like any lead.
3. **System account.** `website-enquiries@system.invalid`, created on first use, status DEACTIVATED, no password. Sign-in already refuses a non-active account, and the three admin actions above refuse it, so it cannot be reactivated or given a password from the UI. It still appears, as deactivated, in the Administrator's people list; it is not hidden.
4. **Owner = the active Sales head with the lowest user id.** A stand-in until slice 5.2 (round robin, pause, fixed owner per source). If there is no active Sales head the visitor is told to try later, nothing is stored, and one `enquiry.submit` / `failed` audit row says why.
5. **Limits:** 10 attempts per hour and 30 per day per address, 3 accepted per email per day, 60 accepted per hour overall. Numbers are guesses; they are constants in `lib/enquiry.ts`. Someone can use up another person's three per day by typing their email: accepted as the lesser evil.
6. **Address.** The LAST `X-Forwarded-For` entry (what Caddy saw; an earlier one can be forged). IPv6 counts per /64, IPv4-mapped as IPv4, anything unreadable shares one "unknown" bucket. **If the app is ever exposed without a proxy in front, the client can choose its own address and the per-address limit means nothing.**
7. **Request size.** Caddy caps the body at 32 KB; the action also refuses a Content-Length over 24 KB. Next's own server-action limit (6 MB, `next.config.mjs`) is global and cannot be set per route.
8. **A too-fast post is an error, not a fake success**, so a real person with autofill loses nothing. A honeypot hit is a fake success.
9. **Hash key = `NEXTAUTH_SECRET`.** Rotating it resets all counters and invalidates open forms (harmless).
10. **Middleware** exempts anything that STARTS with `enquiry` (same style as `login`). A test fails if another route or API folder starts that way.
11. Housekeeping: about 2 in 100 submissions delete attempt rows older than a week. No scheduled job.
12. No CAPTCHA, as the plan says; add one only if abuse appears.

**Verification (actual)**
- `tests/enquiry.test.ts` (39): validation, token forgery/expiry/too-fast, address bucketing, hashes, throttle limits, owner rule, and the slice gate in memory: 50 rapid submissions from one address give exactly 10 accepted, 40 refused, 10 notices and 10 attempt rows; a honeypot hit creates nothing; the same form twice creates one lead; no Sales head creates nothing. Source guards: middleware matcher (public vs guarded paths), no session code in public files, no visitor data in any redirect, Caddy body cap, advisory lock + one transaction, system account cannot sign in, notice title carries no personal data, table holds hashes only, form accessibility attributes, browser bundle imports only the import-free module.
- Eight mutants each failed at least one test: ip limit off by one, honeypot ignored, too-fast check dropped, first forwarded entry trusted, email limit dropped, no-owner still creates, blocked request recorded, token signature not compared.
- `npm test` here (zod borrowed from another folder): 813 tests, 811 pass. The 2 failures are the same as before (`pdf.test.ts`, `doc-logo.test.ts`, `Cannot find module '@pdf-lib/fontkit'`). `lib/enquiry.ts` and its test type-check clean under `strict`. `node scripts/check-home.mjs` exits 0.
- NOT run: `tsc` on the project (no `node_modules`; `enquiry-server.ts`, `actions.ts` and the form were read, not compiled), `next build`, the page in a browser, `useFormState` against Next 14.2.35 (I believe it is available from `react-dom` like `useFormStatus`, which this repo already uses), the transaction, the advisory lock and the migration against Postgres, Caddy with the new `request_body` block, the real forwarded-address header behind Caddy. The in-memory store mirrors the server store, but it is not the server store: duplicate-post handling and the counts are only proven there, not in SQL.

**Next action:** (1) on a machine with network and Docker: `npm ci && npx prisma migrate deploy && npm test && npm run lint && npm run build`. (2) Open `/enquiry` signed out; send one enquiry; check the Sales head gets "New website enquiry" in My Work and the lead shows the message under History, created by "Website enquiries". (3) Send 11 quickly from one machine (the 11th is refused with the "too many" text); fill the hidden field with browser dev tools (thanks page, no lead); reload the form and submit within 3 seconds (refused, nothing saved); double-click Send (one lead). (4) `curl -H 'X-Forwarded-For: 1.2.3.4' https://<host>/enquiry` through Caddy and confirm the address the app sees is the real one. (5) Slice 5.2 (assignment rules: round robin with a pointer in `AppSetting`, pause a member, fixed owner per source, Sales head fallback); it replaces `chooseEnquiryOwner`. Still open: Phase 1 and Phase 3 gates, the slice 4.2 migration, the Finance-cannot-open-a-deal gap (section 74).

## 83. V3 slice 5.2: assignment rules for website enquiries (2026-11-11, WRITTEN; PURE RULES AND THE ROTATION TESTED IN MEMORY; SERVER CODE AND PAGE NOT TYPE-CHECKED, NOT RUN AGAINST A DB; NO MIGRATION)

Plan: `docs/V3-Phases.md` slice 5.2. Replaces the stand-in owner rule of section 82. Phase 1 and Phase 3 gates, the slice 4.2 migration and the 5.1 migration are still not applied.

**Added**
- `lib/enquiry-assign.ts` (pure, no imports): `chooseOwner`, `chooseEnquiryOwner` (moved here), `checkRulesForm`, settings parsing. Order: (1) the fixed owner, if still an active, un-paused Sales member; (2) round robin over active, un-paused Sales members in user-id order, continuing after the last person who got one; (3) the Sales head with the lowest id, paused or not; (4) nobody, and the form refuses the enquiry as before.
- `lib/enquiry.ts`: `EnquiryStore.assignmentInput()` replaces `activeSalesHeadIds()`; `AcceptInput` carries the `Assignment`. `lib/enquiry-server.ts`: reads members, heads, the paused list, the fixed owner and the pointer; takes a second advisory lock (`enquiry:assign`, always after the per-address lock) so two enquiries never read the same pointer; saves the new pointer in the same transaction, and only for a round-robin choice. The audit event now says `assignedBy`.
- `/intake` (`app/intake/`, `lib/enquiry-assign-server.ts`): head of Sales only. Lists active Sales members with a "paused" box each, an optional fixed owner, and who gets the next enquiry. Built outside `/admin` like `/time-limits`. New right `sales.intake.manage` (Sales head), sidebar entry "Enquiry assignment" under Company, audit `enquiry.rules.update` (ids and before-values only, denied attempts logged).
- Settings are `AppSetting` rows: `intake.paused` (JSON list of user ids), `intake.fixed.Website`, `intake.pointer`. No migration.

**Decisions (UNCONFIRMED)**
1. Heads take part in the rotation like any member (the plan says "active Sales members").
2. A fixed owner who is paused, no longer in Sales or deactivated is skipped, not obeyed; the rotation then carries on.
3. Pausing everyone is allowed; the head then receives everything. A paused head is still the last resort.
4. "Fixed owner per source": only "Website" arrives automatically, so the page offers it for that source only. The key is per source (`intake.fixed.<source>`), so another intake path can reuse it.
5. The rotation order is user id, not name or join date. It is stable but looks arbitrary to a person; the page shows who is next.
6. A person who leaves or is paused is not remembered in the rotation; the pointer is only a place in the order.
7. A damaged setting reads as "not set"; it never breaks the public form.
8. Offboarding does not touch these settings; the person simply stops being an active member and drops out. A stale id left in the paused list is harmless.

**Verification (actual)**
- `tests/enquiry-assign.test.ts` (14): rotation order and wrap, pause skipping, pointer after a member leaves, fixed owner (and not moving the pointer), head fallback, none, duplicates, damaged settings, form checks, the right (head only; member, other heads and the Administrator role refused), sidebar, server order of checks on the page and action, lock order, pointer saved only on round robin. Gate in memory: 30 enquiries across 3 people with one paused halfway are shared 13 / 5 / 12 and none reach the paused person.
- Six mutants each failed at least one test: paused not skipped, no wrap, fixed owner ignoring pause, fixed owner moving the pointer, head fallback removed, paused-and-fixed allowed.
- `npm test` here: 826 tests, 824 pass; the 2 failures are `pdf.test.ts` and `doc-logo.test.ts` (`@pdf-lib/fontkit` missing). The pure files and their tests type-check under `strict`.
- NOT run: `tsc` on the project, `next build`, `/intake` in a browser, the queries, the settings writes or the two advisory locks against Postgres, a click-through as Sales head, member and Administrator.

**Next action:** (1) on a machine with network and Docker: `npm ci && npx prisma migrate deploy && npm test && npm run lint && npm run build`. (2) As Sales head open `/intake`; pause one person, save; send three enquiries from three browsers/addresses and see the owners rotate without the paused person; set a fixed owner and see it win; as a Sales member and as the Administrator open `/intake` (sent home). (3) Slice 5.3: management view (deals by stage, stalled deals, conversion by source, enquiry-to-project time; no invented numbers; no access to the records behind it).

## 84. V3 slice 5.3: management view (2026-11-12, WRITTEN; PURE RULES TESTED; QUERIES NOT RUN AGAINST A DB; PAGE NOT RENDERED; NO MIGRATION)

Plan: `docs/V3-Phases.md` slice 5.3. **Last slice of Phase 5.** Phase 1 and Phase 3 gates, the slice 4.2 migration and the 5.1 migration are still not applied.

**Added** (no new route, right, nav entry or migration: the existing Pipeline summary at `/pipeline` already had the right audience and the counts-only rule, so the new numbers went there)
- `lib/pipeline-insights.ts` (pure): `stalledCutoff` / `stalledByStage`, `firstStarts`, `medianOf`, `formatSpan`, `sourceLabel`, `conversionBySource`.
- `lib/pipeline-insights-server.ts`: `loadPipelineInsights(now, dealStageDays)`, three reads (stalled open deals grouped by stage; deals grouped by source and stage; projects that came from a deal, with the deal's creation time and source). Selects stage, source and timestamps only.
- `app/pipeline/page.tsx`: two tiles (Stalled deals, Enquiry to project), a "Stalled deals" table by open stage, a "Deals by source" table (deals, open, on hold or cancelled, won, lost, win rate, projects started, median time to project). "Deals by stage" already existed on the page.

**Decisions (UNCONFIRMED)**
1. **Same audience as before:** Sales head or Management head (`sales.pipeline.read`). No per-deal link, no names, owners, organisations or reasons; a test fails if the reader selects one.
2. **Stalled** uses the same limit and the same boundary as `isStalled` (a deal exactly N days quiet is stalled; `lastActivityAt <= now - N days`), read from `loadSla()`. Only open stages (New to Proposal); held deals are never stalled.
3. **Conversion by source** covers every deal ever created (not a 30-day window like the existing won/lost tile). Win rate = won / (won + lost), won includes Delivery and Completed (D10); open, on-hold and cancelled deals do not count against a source. `null` ("No data yet") until one deal has closed.
4. **Enquiry-to-project time** = deal creation to the FIRST project made from one of its handovers, as a median (with the count shown), per source and overall. "Enquiry" means the deal's creation, so it covers every source, not only the website form. The overall figure is the median of all deals, not of the per-source medians. A project dated before its deal is left out as a data error rather than shown as zero.
5. A source value outside the known list (only possible in an old record; creation validates it) is shown as "Other" so totals stay complete.
6. The projects read is unbounded (one small row per project). Fine at company size; add a cap if it grows.

**Verification (actual)**
- `tests/pipeline-insights.test.ts` (15): the stalled cut-off against `isStalled` at the exact boundary, stage rows, median, first-project-only and negative spans, span wording, empty input gives no numbers, column totals add up, win rate null until something closes, source order and "Other", overall median not average of medians, orphan project makes no row, access (Sales head and Management head yes; member, other head, Administrator no; check precedes the first query), no identifying field in the reader, no per-deal link, empty-state wording.
- Seven mutants each failed at least one test: negative spans kept, first project not preferred, paused counted as open, unknown source kept as is, stalled query `<` instead of `<=`, orphan projects in the overall median, owner id selected.
- `npm ci --ignore-scripts` worked here, so `npm test` ran in full: 879 tests, 879 pass (the two PDF tests that failed in earlier sessions pass now that dependencies are installed). `node scripts/check-home.mjs` exits 0.
- The three touched files and the test type-check clean against a hand-written typed stub of `db`. Full `tsc` was NOT possible: `prisma generate` cannot download its engine here (binaries.prisma.sh blocked), so the ~500 existing "implicit any" errors from the missing generated client remain in this environment.
- NOT run: `tsc` with the real generated client, `next build`, the page in a browser, the three queries against Postgres (`groupBy` on `source` + `stage`, `lastActivityAt` filter, the nested `handover.is.leadId` filter), a click-through as Sales head, Management head, a Sales member and the Administrator.

**Next action:** (1) on a machine with network and Docker: `npm ci && npx prisma migrate deploy && npm test && npm run lint && npm run build`. (2) As Sales head open `/pipeline`: with an empty database every new figure reads "No data yet" or 0 stalled with "No open deals"; create deals from two sources, win one, accept a handover and start its project, and check the source table and the median. Backdate a deal's `lastActivityAt` by the limit and see it counted as stalled. (3) Open it as a Sales member and as the Administrator (sent home). (4) Phase 5 gate (V3-Phases.md): submitted test enquiry reaches the owner's notifications, 50 rapid posts throttled, honeypot creates nothing. Still open: Phase 1, 3 and 4 gates, the slice 4.2 and 5.1 migrations, the Finance-cannot-open-a-deal gap (section 74).

## 85. First run against real Postgres (2026-11-12): migrations and the slice 5.3 queries

A Postgres server (the `pgserver` pip package, bundled Postgres binaries) was started in the sandbox; Prisma still cannot run there (engine download blocked), so this was plain SQL, not the app.

**Verified**
- All 47 migrations in `prisma/migrations` apply cleanly, in order, to an empty database. This includes `20261222000000_escalations` (slice 4.2) and `20261223000000_enquiry_intake` (slice 5.1), which had never been applied. (Applying to a copy of a production-shaped database is still not done.)
- The database enforces the lifecycle CHECKs as designed: a LOST lead without `lostReason` is refused; an ON_HOLD lead needs `closeReason` and `heldFromStage`; a handover with the same sender and receiver is refused.
- The SQL equivalent of the three slice 5.3 reads, on seeded rows: stalled grouping (a deal exactly 14 days quiet IS counted, a held deal and a fresh deal are not), deals grouped by source and stage, and the project-to-deal join (3.5 days for the seeded Website deal) all return what the pure rules expect. The column names and enum values the reader relies on exist.

**Not verified:** anything that goes through Prisma (the generated client, `groupBy`, nested `is` filters, transactions, advisory locks), `scripts/journey-smoke.mjs`, `next build`, the browser. Those still need a machine that can download the Prisma engine.

**Next action:** unchanged from section 84, plus: decide the Finance gap (section 74: let Finance read deals in COMPLETED, or add a deal link to `Notification`).


## 86. V3 slice 6.1: Finance reads completed deals, and meetings with Google Meet (2026-11-12, WRITTEN; PURE RULES + FAKE-GOOGLE TESTED; NOT RUN AGAINST POSTGRES, GOOGLE OR A BROWSER)

**Decision (closes the open item in section 84 / 74):** Finance (finance.records.read) may open a deal when it is COMPLETED even with no invoice yet (`FINANCE_VISIBLE_STAGE`, `lib/deal-access.ts`); earlier stages with no invoice stay closed, the lead door stays closed. `lib/deal-search.ts` mirrors it. The `deal.delivered` notification now stores `leadId`; `notificationPath` sends any `deal.*` type to `/deals/<id>`. Finance's My Work has a "raise the invoice" queue (`toInvoiceItems`, late after 3 days). Opening the deal marks the viewer's own notifications about it read.

**Meetings:** tables Meeting, MeetingParticipant, MeetingEvent, `Notification.meetingId` (migration `20261224000000_meetings`, additive, CHECKs for end after start, outcome required to complete, syncedVersion <= version). Rules in `lib/meetings.ts` (visibility: organizer and invited colleagues only; only the organizer manages; a colleague answers only for themselves; edit before the end, complete after the start, "not held" after the end, nothing closes automatically). Google in `lib/google-calendar.ts` (no SDK: service-account JWT with node:crypto, domain-wide delegation, event id derived from the meeting id so a retry finds the same event, `sendUpdates=all`). Worker `lib/meeting-worker.ts` started in `instrumentation.ts`: `runMeetingSync` (outbox by `version`/`syncedVersion`, claimed with a conditional update, back-off 1 min doubling to 1 h, 8 tries then the organizer is notified) and `runMeetingReminders` (once, `MEETING_REMINDER_MINUTES`). Every action that changes a meeting sets `syncStatus` PENDING and clears the attempt counters: that is what the worker reads. Pages `/meetings`, `/new`, `/[id]`, `/[id]/edit`; sidebar entry with a count of meetings needing an outcome; My Work items; Meetings card on the deal page (only meetings the viewer organises or is invited to). A held deal meeting adds a MEETING interaction and restarts the quiet-time clock.

**Verified here:** 869 tests, 867 pass (the 2 failures need `@pdf-lib/fontkit`, no node_modules). Google is tested against a fake fetch only.

**Not verified:** the migration SQL and the Prisma schema were not run through Prisma or Postgres in this session (no engine); no `next build`; no browser; nothing against real Google. Run `prisma migrate deploy`, `prisma validate`, `npm run build`, then DEPLOY.md "Meetings and Google Meet".

**Known gaps:** RSVPs given inside Google Calendar do not come back to the portal; a meeting outcome does not yet create a follow-up task; the form has no recurring meetings; no Finance escalation if a delivered deal stays un-invoiced.


## 87. Slice 7.1: salary maintenance, salary structure and payslips (2026-11-13, WRITTEN; PURE RULES + MIGRATION TESTED; PRISMA, BUILD AND BROWSER NOT RUN)

Requested as "salary maintenance and other things": built as one slice covering (1) per-person salary records with revision history, (2) salary structure (basic, allowance and deduction lines), (3) monthly payslips with publish / paid tracking, tied to approved Unpaid leave. Full description, rules and access table: `docs/SALARY.md`.

**Decisions made without stakeholders (all UNCONFIRMED):** HR head only manages, never for themselves; employees read only their own record and published/paid payslips; Administrator and Finance get nothing; payslip uses the revision in force on the 1st, no proration; loss of pay = gross x unpaid calendar days / days in month, half up; a paid payslip cannot be voided. This reverses the PRD "payroll out of scope" line only for record-keeping; PRD and README were edited to say so.

**Built:** `lib/salary.ts` (pure), `lib/salary-ui.tsx`, `app/salary/**` (overview, person, new revision, payroll month, payslip, actions), models `SalaryRevision`, `SalaryComponent`, `Payslip`, `Notification.payslipId`, migration `20261225000000_salary`, catalogue keys `hr.salary.manage` and `work.payslips.read`, sidebar entry (People group), audit labels, notification link and email select, `tests/salary.test.ts`. `tests/nav.test.ts`, `tests/permissions.test.ts` and `tests/deal-links.test.ts` were touched only to know about the new count, module and migration.

**Verified here:** 925 tests, all pass. All 49 migrations apply in order to an empty Postgres (pgserver, errors stop the run), and the new constraints were exercised with real rows: one live payslip per person and month, voided frees the month, figure identity, paid/void/published who-when checks, bad currency/kind/period refused, a person with salary history cannot be deleted, deleting a payslip removes its notifications.

**Not verified:** Prisma generate/validate and `tsc` over the pages and actions (engine download blocked, so the generated client is missing and most Prisma types show as `any`); `next build`; the browser; anything through Prisma (`createMany skipDuplicates` against the partial unique index, nested selects, transactions). Run `prisma validate`, `npm run lint`, `npm run build` first.

**Known gaps:** see "Not built" in `docs/SALARY.md`. The first HR head's own salary can only be handled by a second HR head.


## 88. Slice 7.2: presence tracking, last login and active/away status (2026-11-13, WRITTEN; PURE RULES + MIGRATION TEXT TESTED; PRISMA, BUILD, BROWSER AND REAL POSTGRES NOT RUN)

Requested as employee monitoring for a remote team: time online, last login, active status and away, "to see whether they are working or not". Built as portal-presence only. Full description, access table and limits: `docs/PRESENCE.md`.

**Decisions made without stakeholders (all UNCONFIRMED):** presence is measured only inside this portal (a heartbeat every 30 s saying `active` or `away`; no keystrokes, screenshots, other apps or location, and none can be added without changing the client); readers are any department head for their own department, the HR head and Management head for everyone, each person for themselves, the Administrator role alone for no one else (RULES 2.7); every view of someone else is audited (deduplicated per 10 minutes); day totals kept 180 days; a 90 s gap credits nothing; leave is marked but weekends and holidays are not.

**Built:** `lib/presence.ts` (pure: beat planning, status, access, day helpers), `lib/presence-server.ts` (recordBeat with a conditional-update claim so two tabs cannot double count, recordLogin, auditView, readTeam, readPerson), `lib/presence-client.tsx` (PresenceBeat, AutoRefresh), `lib/presence-ui.tsx`, `app/api/presence/route.ts`, `app/presence/page.tsx`, `app/presence/people/[id]/page.tsx`, models `PresenceStatus` and `PresenceDay`, migration `20261226000000_presence`, catalogue key `people.presence.read`, sidebar entry, audit category "Activity monitoring", `recordLogin` call in `lib/auth.ts`, `<PresenceBeat />` in `lib/shell.tsx`, `tests/presence.test.ts` (30). Touched existing tests only to know the new key and migration: `tests/permissions.test.ts` (heads now also hold `people.presence.read`), `tests/deal-links.test.ts`, `tests/salary.test.ts` (its migration-order assertion compared against "the last migration", which is no longer salary).

**Verified here:** 880 tests, 877 pass; the 3 failures (`doc-logo`, `pdf`: no `@pdf-lib/fontkit`; `enquiry`: no `zod`) need node_modules this sandbox lacks and are not related to this slice. `lib/presence.ts` and its test type-check clean apart from the missing generated Prisma client.

**Not verified:** `prisma generate/validate`, `tsc` over the route, server file and pages (no Prisma client, no Next types), `next build`, the migration SQL against Postgres, the beat in a real browser (idle detection, hidden-tab behaviour, background-tab timer throttling), anything through Prisma (`updateMany` claim on a null `lastSeenAt`, `upsert` with `increment`, nested selects).

**Risks to check first:** `updateMany({ where: { lastSeenAt: prev.lastSeenAt } })` with a null value must match `IS NULL` (it does in Prisma 5, unproven here); a browser that throttles background tabs below one beat per 90 s will show that person Offline rather than Away; `/presence` for a non-head redirects, so the sidebar link "My activity" is the same URL as "Team activity".

**Next action:** `npx prisma migrate deploy && npx prisma validate && npm run lint && npm run build && npm test`; sign in, leave the portal idle 6 minutes (status Away, then close the tab: Offline after 90 s), open two tabs and confirm the day's total is not doubled; as the HR head open `/presence`; as a Sales head confirm only Sales people appear and another department's id in the URL redirects; as the Administrator confirm nothing of others. Then decide: weekends and holidays, working hours per person, and a written notice to staff.

## 89. Leave balances: leave types, yearly quotas, carry-forward and adjustments (2026-12-11, WRITTEN; PURE RULES TESTED; TYPE-CHECKED; MIGRATION NOT APPLIED TO POSTGRES; NOT CLICKED IN A BROWSER)

First feature of the "missing features" round (user request 2026-12-11). Decisions from the user: leave types start EMPTY and an Administrator fills them in.

- `prisma/migrations/20261230000000_leave_balances` (additive): `LeavePolicy` (name unique and fixed, `annualDays` null = no limit, `carryForwardMax`, `active`, `sortOrder`) and `LeaveBalanceAdjustment` (signed days, year, reason; DB CHECK: never `userId = createdById`).
- `lib/leave-balance.ts` (pure): balances are never stored, they are worked out from quota + carry-forward + adjustments - APPROVED - PENDING. Days are split by calendar year. Carry-forward runs from the type's creation year, capped, never negative. Day count is a company setting (`AppSetting` `leave.dayCount`): calendar (old behaviour, default), Mon-Fri or Mon-Sat skipping company holidays. Payslips are NOT affected (salary still counts Unpaid calendar days).
- With no active type, the old fixed list (`LEAVE_TYPES`) is offered and nothing is limited: existing installs behave exactly as before until someone adds a type. Requests match a type by exact name, so old requests count if the type uses the same name.
- Enforced in `app/leave/actions.ts` inside each write transaction, under a per-person advisory lock (`checkBalance`): submit, approve, extension asked, extension approved. Return early / shorten / cancel / reject give days back by themselves.
- Pages: `/leave/types` (Administrator or HR head: `hr.leave_types.manage`), `/leave/balances` (HR head: `hr.leave_balances.manage`, everyone x every type, per year), `/leave/balances/[userId]` (the person or the HR head; adjustment form for the HR head, never self). Own balance on `/leave` and in the type picker on `/leave/new`; requester's balance on `/leave/[id]` for the approver and HR.
- Tests: `tests/leave-balance.test.ts` (16). `tests/permissions.test.ts` now names `hr.leave_types.manage` as the Administrator's one HR exception (configuration, not records).

**Not verified:** the migration against Postgres, the pages in a browser, `pg_advisory_xact_lock` under concurrent submits.
**Next action:** `npx prisma migrate deploy`; as the Administrator add Casual 12 / Sick 12 / Earned 15 (carry 30) / Unpaid (blank); as an employee request 13 Casual days (refused with the days left), then 2 (sent); as the HR head adjust someone -6 with a reason and see it on their page and notifications; approve a request after lowering its type's quota below what is used (refused).

## 90. Login security: lockout, optional two-step sign-in, forgot password (2026-12-11, WRITTEN; PURE RULES AND WIRING TESTED; TYPE-CHECKED; MIGRATION NOT APPLIED TO POSTGRES; NOT CLICKED IN A BROWSER)

User decision: two-step sign-in is OPTIONAL for everyone.

- Migration `20261231000000_login_security` (additive): User `totpSecretEnc` (sealed, lib/secret-box.ts), `totpEnabledAt`, `totpLastStep`, `totpRecoveryHashes`, `totpPendingEnc`; tables `LoginAttempt` (hashes of email and IP only) and `PasswordResetToken` (hash only).
- Lockout (`lib/login-guard.ts`, `lib/login-guard-server.ts`): 5 failed sign-ins for one email within 15 minutes lock it for 15 minutes after the last failure; 30 failures from one address in 15 minutes block that address. Checked in `authorize` BEFORE the password; a refusal while locked is not counted again (nobody can keep a colleague locked out forever). A wrong two-step code counts as a failure.
- Two-step (`lib/totp.ts`, RFC 6238, no library; QR via the `qrcode` package): set up in Account settings (scan, confirm with a code, 10 recovery codes shown once, only hashes kept). Codes cannot be reused (last step stored, guarded update). Turning off needs password + code. An Administrator can turn it off for someone who lost their phone (`/admin/users/[id]`, never self, audited, person notified). Google sign-in does not ask for the code (Google's own sign-in is the second factor there).
- Forgot password: public `/password-reset` (middleware exemption `password-reset`). Same reply for every address; 3 emails per account and 10 per address per hour; link works once for 30 minutes; only the newest link works; using it ends every sign-in (`passwordChangedAt`). Needs SMTP and APP_URL, otherwise the page says to ask an administrator.
- `lib/housekeeping-worker.ts`: a 15-minute background chore runner (started in instrumentation.ts); first job prunes sign-in attempts older than a day.
- Sealing key: the two-step secret uses the same key as the Google token (GOOGLE_TOKEN_KEY, else NEXTAUTH_SECRET). Changing that key breaks everyone's authenticator codes; recovery codes still work and an admin can reset.

**Next action:** apply the migration; sign in wrong 5 times (locked message, right password still refused for 15 minutes); set up two-step with a phone, sign out and in (code asked), use a recovery code once (works) and again (refused); ask for a reset link with SMTP set, use it, and confirm the old session is signed out and the link refuses a second use.

## 91. GST invoices (2026-12-11, WRITTEN; PURE RULES, PDF MODEL AND WIRING TESTED; TYPE-CHECKED; MIGRATION NOT APPLIED; NOT CLICKED IN A BROWSER)

User decision: GST is a switch that can be turned on or off.

- Migration `20270101000000_gst` (additive): DocTemplate `gstEnabled` (default false) + `gstStateCode`; Client `stateCode`; SalesInvoice `gstMode` (INTRA/INTER), `placeOfSupply`, `sellerGstin`, `buyerGstin`; `hsnSac` on invoice and quotation lines. CHECKs on codes and on the GST facts being all-or-nothing.
- `lib/gst.ts` (pure): state codes, GSTIN format + check character, HSN/SAC (4/6/8 digits), place of supply (buyer GSTIN's state, else client state, else company state), CGST/SGST split per line (odd paisa to SGST, always sums to the stored tax), rate-wise summary. Existing totals maths is unchanged.
- Switch on Document template (`saveGstSettings`): needs the template's tax number to be a valid GSTIN and a matching state. `templateFrom` exposes `tpl.gst` only while on AND valid.
- While on: invoice and quotation saves require INR and an HSN/SAC on every taxed line; the draft invoice stores the GST facts (also on quotation -> invoice conversion). Sent invoices keep their facts if settings change later.
- Shown on the invoice page, the print view ("Tax invoice", GSTINs, place of supply, HSN/SAC under each line, CGST/SGST or IGST rows, GST summary table) and the PDF (same, via `invoicePdf`).
- Clients: GSTIN checked for typos, state filled from it, new edit page `/clients/[id]` (Finance managers).
- Not done: e-invoicing (IRN/QR from the government portal), reverse charge, exports/SEZ, credit notes.

## 92. Payment reminders (2026-12-11, WRITTEN; PURE RULES AND WIRING TESTED; TYPE-CHECKED; MIGRATION NOT APPLIED; NO REAL EMAIL SENT)

- Migration `20270101000001_invoice_reminders` (additive): `InvoiceReminder` log, unique on (invoice, stage, channel); `Notification.salesInvoiceId`.
- `lib/invoice-reminders.ts` (pure): stages `before` (N days ahead, 0 = off), `due`, `overdue-1..max` every `repeatDays`; only SENT / PARTIALLY_PAID with money owed. Settings in AppSetting `invoices.reminders`; client emails start OFF.
- `lib/invoice-reminders-server.ts`: `runInvoiceReminders` runs in the housekeeping worker (every 15 minutes). The day after the due date the invoice's creator (or the Finance heads, if the creator left) gets one "An invoice is overdue" notification, always. Client emails only when switched on and SMTP is set; the row is claimed before sending, so a stage never goes twice; a down job sends only the CURRENT stage. Failures are recorded and shown, not retried.
- Invoice page: reminder log + "Email a reminder" (Finance managers, once a day by hand). Settings page `/sales-invoices/reminders`.

## 93. File attachments (2026-12-11, WRITTEN; RULES AND WIRING TESTED; TYPE-CHECKED; MIGRATION NOT APPLIED; NOT CLICKED IN A BROWSER)

- Migration `20270102000000_attachments` (additive): one `Attachment` table, polymorphic on (`parentType`, `parentId`) for task, project, service, expense, purchase. Bytes in the existing private document store (`DOCUMENTS_DIR`).
- `lib/attachments.ts` (pure): PDF/PNG/JPEG by content sniffing, 5 MB, 20 per item, cleaned file names; removal by the uploader only, and on expenses/purchases only while SUBMITTED (receipts are evidence once decided).
- `lib/attachments-server.ts` `parentAccess` applies the parent's own rule (canAccessTask, canAccessProject, canViewService, canViewExpense, canViewPurchase) on every upload, removal and download (`/api/attachments/[id]`, audited when denied). Missing and forbidden look the same.
- `AttachmentsCard` sits at the end of the side column on the five item pages. No notification on upload (deliberately quiet).
- Parents are never hard-deleted today, so no cascade is needed; if one ever is, delete its attachments too.

## 94. CSV export, bulk import, reports (2026-12-11, WRITTEN; PURE PARTS AND WIRING TESTED; TYPE-CHECKED; NO MIGRATION; NOT CLICKED IN A BROWSER)

- `lib/csv.ts`: RFC 4180 parse/write, formula-injection guard (= + - @ tab CR get an apostrophe), BOM for Excel, row/cell caps.
- Exports `/api/export/[kind]` (`lib/csv-export.ts`): tasks (visibleTaskWhere), leave (all for the HR head, else own), expenses (all for the Finance head, else own), sales invoices and clients (`finance.records.read`), people (admin). Same rules as the list pages; leave reasons and decision notes are never exported; every export is audited (`export.csv`). Department heads export only their OWN expenses/leave (not their department's) — simpler, and they still see them on screen.
- Import `/import` (`lib/csv-import.ts`, `app/import/actions.ts`): people (admin, max 200; random unknown password, the person uses "Forgot password?"), clients (Finance manager), holidays (`hr.holidays.manage`). "Check only" is ticked by default; any bad row = nothing created; existing records are never updated. Templates at `/api/import-template/[kind]`.
- Reports `/reports` (`lib/reports.ts`): tasks (open, overdue, done per month, per person) for everyone over what they can see; sales invoiced/collected per month + receivables aging (finance.records.read); expenses by category (Finance head); leave days by type (HR head, counted like leave balances). Never adds currencies together.

## 95. Recurring tasks, @mentions, timesheets, calendar (2026-12-11, WRITTEN; PURE PARTS AND WIRING TESTED; TYPE-CHECKED; MIGRATION NOT APPLIED; NOT CLICKED IN A BROWSER)

- Migration `20270103000000_work_tools` (additive): `TaskSchedule`, `Task.scheduleId`, `TimeEntry`.
- Recurring tasks (`lib/task-schedules.ts`, `/tasks/recurring`): daily / weekdays / weekly / monthly (anchor day, month-end fallback), every 1-12, created 0-30 days ahead by the housekeeping job with a guarded advance; missed runs create one task, not a burst. Owner chosen with the same `verifyAssignment` rule as one-off tasks; creator or the department head may pause, resume or delete. A schedule whose owner left is paused and the creator told.
- @mentions (`lib/mentions.ts`): in task comments, `@` + email local part. Only people who can already open the task are notified ("You were mentioned in a task comment"); ambiguous handles match nobody.
- Timesheets (`/timesheets`): log time per day, optionally on an open task you own or a project you are in; not in the future; days older than 60 days closed; max 24 h a day. Heads see members' weekly totals. Not yet in CSV export.
- Calendar (`/calendar`): month grid of your due tasks, your meetings, your leave, holidays; heads also see members' approved leave (no reasons).

## 96. Performance reviews, equipment, polls (2026-12-11, WRITTEN; PURE PARTS AND WIRING TESTED; TYPE-CHECKED; MIGRATION NOT APPLIED; NOT CLICKED IN A BROWSER)

- Migration `20270104000000_people_tools` (additive): ReviewCycle, PerformanceReview, Equipment, EquipmentEvent, Poll, PollOption, PollVote.
- Reviews (`lib/reviews.ts`, `/reviews`): HR head (`hr.reviews.manage`) creates and opens a cycle -> one review per active person; reviewer = head of primary department, else Management head, else HR head, never self. Self review (final) -> reviewer drafts, shares (final) -> person acknowledges with an optional comment. Draft never visible to the person; reviewer sees the self review only once submitted; HR head reads all except their own (views audited); admin has no access. Closing makes all read-only.
- Equipment (`lib/equipment.ts`, `/equipment`): `people.equipment.manage` = Administrator or Operations head (named exception in the admin test: a register, not an HR record). IN_STOCK/ASSIGNED/REPAIR/RETIRED with guarded transitions and history; holder notified; everyone sees their own items. Not yet linked into offboarding.
- Polls (`lib/polls.ts`, `/polls`): `content.polls.manage` (same people as hub authors). One final vote per person (unique key); anonymous by default (voter stored only to stop double votes, never shown); named polls show names to the creator only; results per `canSeeResults`.

## 97. Branding from the logo (2026-12-11, BUILT; SIGN-IN PAGE CHECKED IN A BROWSER, LIGHT AND DARK; INSIDE PAGES NOT CLICKED — NO DATABASE HERE)

- Source: `assets/template-logo.png`. Generated: `app/favicon.ico`, `app/icon.png` (512), `app/apple-icon.png` (180, white background), `assets/brand-mark.png` (round EP mark), `assets/logo.png` (full logo, trimmed). Middleware lets `icon.png` and `apple-icon.png` through before sign-in.
- `lib/brand.tsx`: `BrandMark` replaces the old "EP" square everywhere (sidebar, top bar, sign-in, enquiry, privacy); `LogoPlate` shows the full logo on a white plate on the sign-in and password-reset cards (its navy/grey lettering needs a light background in dark mode too).
- Palette = the logo's colours only: navy #04347E primary (buttons, links, sidebar), orange #EF6D2F secondary (focus ring, active marker, badges, selection; never text — #B84A14 when it must be text, #F58A55 on navy/dark), grey #37383D main text. New tokens `--accent`, `--accent-text`, `--accent-soft`. Dark mode: primary #2B5FB8, links #8FB3F0, accent #F58A55. All pairings AA-checked. Browser `theme-color` #04347E. Status colours (success/warning/danger/info) unchanged.

- Update (same day): the user supplied the EAKOS colour palette, which replaced the logo-derived colours. EAK Blue #0B3D91 primary,
  Slate Blue #1E3A8A hover/active, Light Blue #E6F0FF soft, EAK Orange #F57C00 accent (fills/marks only on light surfaces; text on it
  is Deep Navy; orange text on light = #C2410C), Deep Navy #0A1F44 sidebar + sign-in panel + theme-color, Charcoal #1F2937 text
  (light) / cards (dark), Cool Gray #6B7280 muted text + input borders, Light Gray #F3F4F6 muted surfaces, Success/Warning/Danger
  fills #16A34A/#F59E0B/#DC2626 with AA text shades (#15803D, #B45309, #DC2626). Dark mode: bg #0B1220, links and focus #F57C00.
  Focus ring is EAK Blue in light mode (orange is only 2.7:1 on white). Sign-in/enquiry side panel: Deep Navy with blue and orange
  glows and the full logo on a white plate (the logo circle is only 1.4:1 against Deep Navy); the card shows the logo only on
  narrow screens, where the panel is hidden.

## 98. Sign out everywhere (2026-12-23, WRITTEN; NOT CLICKED IN A BROWSER)

- `User.sessionsRevokedAt` (migration `20270106000000_session_revocation`, additive). A sign-in counts only if it began after both it and `passwordChangedAt` (`isSessionStale`).
- `activeSessionUser()` in `lib/auth.ts` is the one session check for pages and route handlers; the presence route does the same check itself. A test fails if other code calls `getServerSession`.
- People: Account settings. Administrators: the person page (not themselves). The password, two-step sign-in and linked Google account stay.

## 99. Services (2026-12-23, WRITTEN; NOT CLICKED IN A BROWSER)

- `lib/services/` holds operations shared by web actions and, later, Discord. A service takes the acting person, checks permission, validates its own input and writes change + history + notifications + audit in one transaction. Refusals are `ServiceError` (`code`, `message`, `field`); "missing" and "not yours" are both `NOT_FOUND`.
- `tasks.ts` is the first. Put new task rules there, never in `app/tasks/actions.ts` (a test enforces it).

## 100. Delivery queue for Discord (2026-12-23, WRITTEN; NOTHING USES IT YET)

- `NotificationDelivery` (migration `20270107000000_notification_delivery`): one copy per notification and channel. Email is separate and unchanged.
- `classifyNotification` fixes privacy in code. HR, pay and money: a generic text linking to the inbox. `account.*`: never sent. A new notification area is confidential until it is added to `BY_AREA`; a test asks for it.
- `deliverPending(channel, send)` claims with a guarded update, recovers claims after 5 minutes and checks at send time that the person is active and has not read it.

## 101. Discord account linking (2026-12-23, WRITTEN; FAKE DISCORD ONLY; NOT CLICKED IN A BROWSER)

- `DiscordUserLink` (one account each way) and `DiscordLinkState` (10 minutes, single use, hashed state, sealed verifier), migration `20270108000000_discord_link`. A link is identity only: permissions always come from EAK OS.
- Flow: Account settings -> Discord consent (`identify`, PKCE) -> callback -> membership of the company server checked by the bot -> link saved. The user token is revoked at once and never stored.
- `removeDiscordLink` also cancels waiting Discord messages; it runs when someone is deactivated or offboarded.
- Off unless `DISCORD_APPLICATION_ID`, `DISCORD_CLIENT_SECRET`, `DISCORD_BOT_TOKEN` and `DISCORD_GUILD_ID` are all set.

## 102. Discord direct messages (2026-12-23, WRITTEN; FAKE DISCORD ONLY)

- Every 15 seconds `queueDiscordDms` queues new unread notifications of linked people (from after they linked, last 24 hours), then `deliverPending` sends them. Code that creates notifications does not change.
- Off unless `DISCORD_JOB=on` and all Discord settings are present. Each person has a switch (`dmEnabled`, migration `20270109000000_discord_dm`).
- A wrong bot token or a rate limit pauses sending and loses nothing. "Does not accept messages" fails at once. Discord's answers are never stored or logged.

## 103. UI/UX Phases 7-9, deploy hardening, Create menu (2026-12-23, DEPLOYED UP TO PR #40; TESTED; TYPE-CHECKED; NOT CLICKED IN A BROWSER)

- Details per phase are in `docs/UI-UX-AUDIT.md` section 12. In short: consistency sweep (7), Home streaming and Combobox (7b), deploy of the commit's own image with automatic rollback (8), streaming on deal, Pipeline, HR and Department plus withdrawing a leave extension (9), Create menu in the top bar (`createActions` in `lib/nav.ts`, PR #40).
- PRs #34, #36 and #37 were merged into branches that had already gone into `main`, so `main` did not get them. #34 arrived with PR #39. **Next 15 / React 19 (#36) and zod 4 (#37) are still NOT in `main`** (parked in the local branch `upgrade/next-15-main`, not verified). Always target `main` directly.

## 104. Task acknowledgement (2026-12-23, WRITTEN, NOT MERGED; RULES AND WIRING TESTED; MIGRATION NOT APPLIED TO A DATABASE HERE; NOT CLICKED IN A BROWSER)

- Migration `20270105000000_task_acknowledge` (additive): `Task.ackRequired` (default false), `Task.acknowledgedAt`. Older tasks keep `ackRequired = false`: they are not asked about and not shown as confirmed.
- Rules in `lib/task-ack.ts`. `ackOnAssign` must be spread into EVERY write that gives a task an owner (task form, lead follow-up, project task, recurring tasks, reassign); `tests/task-ack.test.ts` checks this.
- UI: confirm card on the task, "Seen by owner" in Details, "Not confirmed" view on `/tasks`, "New: confirm you have seen it" in My work. The creator and the last assigner are notified (`task.acknowledged`).
- Not included: reminders for unconfirmed tasks, declining a task, review and evidence steps (rest of D-7).
- Known gap against `WORKFLOWS.md` section 1: cancelling a task does not ask for a reason yet; blocking does.

## 105. Discord commands (2026-12-23, WRITTEN; FAKE DISCORD ONLY)

- `POST /api/discord/interactions`, outside the sign-in; every request must carry Discord's Ed25519 signature. `/help /mytasks /task /blocker /deadline /project /approval`, plus "I have seen it" and "Something is stopping me" under a new task. Answers are visible only to the person who asked.
- Who someone is comes from the link; what they may do is read fresh from EAK OS. Discord roles are never used. Writes go only through `lib/services` (a test enforces it).
- `DiscordInteraction` (migration `20270110000000_discord_interactions`): claimed with a 30-second lease, answer stored. A repeat gets the stored answer; a crash is taken over. Any new command that writes must be harmless to run twice.
- Slower than 2 seconds: "working on it", then the answer.

## 106. Discord administrator page (2026-12-23, WRITTEN; NOT CLICKED IN A BROWSER)

- `/admin/integrations/discord`, administrators only. It shows whether each setting is present, never its value, and never the text of a message.
- "Add or update commands" replaces the whole list on the company server, so it is safe to press again; press it after the command list in `lib/discord-commands.ts` changes.

## 107. Task review (2026-12-23, WRITTEN; NOT CLICKED IN A BROWSER)

- Optional reviewer per task (`lib/task-review.ts`). It must be someone who can already open the task: its creator or a head of its department, never the owner. The database refuses an owner as reviewer too.
- With a reviewer, "Done" is reached only through approval. A new owner starts the review again. When a reviewer leaves the company, waiting tasks go back to their owner and people are told.
- Notes are kept in `TaskEvent` (`review_requested`, `review_changes`, `review_approved`), never in a notification.
- Use `OPEN_STATUSES` or `isOpenTask` from `lib/tasks.ts`; never write the list out again.
- Before going back to an image without `IN_REVIEW`: set those tasks to `IN_PROGRESS` first (SQL in the migration).

## 108. One way to make a task (2026-12-23)

- `insertTask` (`lib/services/tasks.ts`) is the only place that creates a task row; a test enforces it. Callers decide permission first and write their own audit row.
- `tests/db/schema-drift.test.ts` compares the migrated database with `schema.prisma`. When a migration sets a delete rule, write the same `onDelete` in the schema.

## 109. Reading confirmations in the hub (2026-12-23, WRITTEN; NOT CLICKED IN A BROWSER)

- `ContentItem.ackFromVersion` is the oldest version whose confirmation still counts; empty means nobody is asked. `ContentAcknowledgement` rows are never edited or removed.
- Asking and seeing who has not confirmed need the right to publish that item (`canAskToConfirm`). The person confirms the version on their screen; if it changed meanwhile, they read it again.

## 110. Decision register (2026-12-23, WRITTEN; NOT CLICKED IN A BROWSER)

- `/decisions` (`lib/decisions.ts`). Scope is COMPANY, DEPARTMENT or PROJECT (a CHECK constraint keeps it consistent). Recording needs the authority that already exists there: publish company-wide, head the department, or manage the project.
- No edit and no delete, on purpose; a test enforces it. `replacesId` is unique, so a decision is replaced once and always in the same place.
- A linked meeting is shown only to people who can open that meeting.

## 111. Project delivery (2026-12-23, WRITTEN; NOT CLICKED IN A BROWSER)

- `lib/project-delivery.ts`: health is stated by the manager, never calculated. Allowed deliverable steps are one table (`deliverableSteps`), used by the page and the service.
- Every step is a `ProjectEvent` with its note. Notifications never say what the risk or problem is.
- The service touches the project row before adding anything, so nothing slips in while the project is being completed.

## 112. Feasibility checks (2026-12-23, WRITTEN; NOT CLICKED IN A BROWSER)

- `lib/feasibility.ts`: `handoverStop` is the only gate, used by the deal page and `createHandover`. Winning a deal does not mean it is feasible.
- The newest check per team that was not withdrawn counts, so withdrawing a second question does not erase an earlier "no".
- A CHECK constraint refuses an answer from the person who asked. A partial unique index allows one open question per deal and team.
- `/feasibility` never loads the deal. Keep it that way: those heads cannot open leads.

## 113. CRM stages and deal forecast (2026-12-23, WRITTEN; NOT CLICKED IN A BROWSER)

- `QUOTING_STAGES` (`lib/lead-stages.ts`) is the one list of stages in which a quotation can be made or accepted. Use it, do not repeat the names.
- Researching, Meeting and Negotiation can each be passed over. A revised quotation during Negotiation does not move the deal back.
- `lib/deal-forecast.ts`: an estimate in minor units, up to 20,000,000.00. Currencies are never added together. Do not show it on `/pipeline` (counts only) without a decision.
- Older images cannot read the new stage values. The rollback statement is in `docs/IMPLEMENTATION_PROGRESS.md`.

## 114. Requests for approval (2026-12-23, WRITTEN; NOT CLICKED IN A BROWSER)

- `lib/approval-requests.ts` is for NEW kinds of request only. Do not move leave, expenses or purchases into it without a separate migration plan.
- `ApprovalStep.requesterId` repeats the request's requester. A composite foreign key keeps the copy right, and a CHECK then refuses self-approval in the database.
- `requestsToDecideWhere` is the one filter for the count, the list and `/approvals`.
- Deciding and withdrawing both update the request row first, so they cannot both succeed.

## 115. Smaller and waiting tasks (2026-12-23, WRITTEN; NOT CLICKED IN A BROWSER)

- `lib/task-links.ts`: `parentId` and `TaskDependency` never affect access. Do not add them to `visibleTaskWhere` or `canAccessTask`.
- A task's own row is locked before its open parts are counted, and adding or reopening a part locks the larger task first, so neither slips past the other.
- Adding a "waits for" link takes one advisory lock, because two opposite links at the same moment would make a circle.

## 116. Work updates (2026-12-23, WRITTEN; NOT TRIED IN DISCORD OR A BROWSER)

- `lib/work-updates.ts`: voluntary, one per person and day, readable by the author and their department heads. Do not add reminders or a "missing" list without a decision.
- `/report` opens a form with today's text already in it. Both ways save through `saveUpdate`, which takes neither a person nor a date.

## 117. Decisions on the project page and in search (2026-12-24, WRITTEN; NOT OPENED IN A BROWSER)

- `lib/project-decisions-ui.tsx` and the `decisions` search group both AND `visibleDecisionWhere` first. The project page shows only decisions that have not been replaced; search shows both and labels the replaced ones.

## 118. Task start date (2026-12-24, WRITTEN; NOT OPENED IN A BROWSER)

- `Task.startAt`: optional, never after `dueAt`, checked in `planned()` in `lib/services/tasks.ts`. `editTask` without `startAt` keeps it; an empty string clears it. Nothing is blocked or hidden before that day.
