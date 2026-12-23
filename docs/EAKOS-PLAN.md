# EAKOS — Verified Baseline, Architecture and Implementation Plan

- Date: 2026-12-21
- Basis: repository `Eakpustak/EAKOS`, branch `main`, commit `e6de455`, 141 commits, working tree clean apart from this planning document.
- Status: **Phase 0 deliverable. No application code, schema, configuration or deployment was changed.**
- Supersedes the first-pass audit written earlier the same day (its figures are corrected in §1.1).
- Target domain: `https://eakos.eakpustak.com` (the earlier brief said `office.eakpustak.com`; this plan uses the new one).

**Evidence levels used throughout**

| Tag | Meaning |
|---|---|
| **[repo]** | Verified by reading or running code in this repository |
| **[run]** | Verified by running a command here (see §20) |
| **[doc]** | Stated in project documentation, not independently verified |
| **[prod?]** | About production; **not verified** — production was not accessed |

---

## Contents

1. Verified baseline
2. Production verification checklist
3. Target architecture
4. Service-layer design
5. Database design and migrations
6. Permission model and matrix
7. Navigation structure
8. Dashboards
9. Discord integration architecture
10. API design
11. Source control: GitHub vs GitLab
12. Documentation: Company Hub vs BookStack
13. Notifications and the delivery outbox
14. Security review
15. Testing strategy
16. Infrastructure impact
17. Migration, deployment and rollback plan
18. Phased roadmap with exit criteria
19. Decision register
20. Verification evidence for this report
21. Assumptions

---

## 1. Verified baseline

### 1.1 Facts **[repo]**

| Item | Value |
|---|---|
| Framework | Next.js 14.2.35 App Router, React 18.3, TypeScript 5.5 |
| ORM / DB | Prisma 5.22, PostgreSQL 16 (one database) |
| Auth | NextAuth 4.24 — JWT sessions (12 h), credentials (bcrypt), "Continue with Google" (single-use ticket), optional TOTP with recovery codes, account + IP lockout, forced password change, session invalidated on password change |
| Size | 54 top-level app areas, 129 pages, 16 API route handlers, 45 server-action files with 146 exported actions |
| Schema | **84 models, 45 enums** (the first pass said "~95 models" — wrong) |
| Migrations | **60** migration folders (first pass said 61; it had counted `migration_lock.toml`) |
| Tests | 90 test files, 1,072 tests (`node:test` via `tsx`) |
| Dependencies | 12 runtime packages — deliberately small |
| Styling | Hand-written CSS with tokens (`app/globals.css`), light/dark themes, Lucide icons, bundled Inter/Manrope |
| Workers | 4 in-process `setInterval` workers from `instrumentation.ts`: mail outbox, escalation, meeting sync/reminders, housekeeping |
| CI/CD | GitHub Actions: typecheck → tests → build → push `ghcr.io/eakpustak/eakos:{latest,sha}` → SSH deploy → wait for healthy |
| Remote | `github.com/Eakpustak/EAKOS` |

### 1.2 Where business logic lives **[repo]**

| Measure | Count |
|---|---|
| `$transaction` calls inside `app/**` (server actions) | **130** |
| `$transaction` calls inside `lib/**` | 7 |
| Places that create notifications | **82** call sites in 28 files |
| Places that write audit events | 192 |

Business rules that are *pure* are already in `lib/` and well tested. Business *workflows* (permission + transaction + events + notifications) mostly live in server actions. A second entry point such as Discord cannot reuse them. This is the main structural change in Phase 1.

### 1.3 Module inventory and status

Status: **Working** = rules tested, typechecked and built here; DB behaviour unproven in-repo. **Partial** = exists but misses brief requirements. **Missing** = nothing exists.

| Area | Existing modules (routes) | Status vs brief |
|---|---|---|
| Shell | Collapsible journey-grouped sidebar, command palette, notifications, search, themes, mobile | Partial — no quick-create, breadcrumbs inconsistent, no header search box |
| Home | Role-aware "My work", department page for heads, pulse | Partial — no founder control centre, no workload view |
| Organisation | `/directory`, `/admin/users`, `/department`, presence, offboarding | Partial — no manager, employment type, department profile/KPIs |
| Tasks | `/tasks`, recurring, comments, events, attachments, @mentions, blockers, reassignment, escalation, calendar, timesheets | Partial — see §5 task migration |
| Handovers | `/handovers` accept / clarify / reject, deadlines, escalation | Working |
| Projects | `/projects` lifecycle, members + roles, milestones, events, meetings, pulse | Partial — no risks, change requests, deliverables, acceptance, health |
| CRM | `/leads` → `/deals/[id]`, `/pipeline`, `/intake`, `/enquiry` (public), `/clients`, `/quotations` | Partial — missing 3 stages, opportunity value, feasibility gate |
| HR | `/leave` (+types, balances, changes), `/holidays`, `/checklists`, `/documents`, `/salary`, `/reviews`, `/equipment`, `/hr` | Partial — no attendance, training, policy acknowledgement, employee requests |
| Finance | `/expenses`, `/purchases`, `/vendors`, `/renewals`, `/invoices`, `/sales-invoices` (GST, reminders, PDF), `/document-templates` | Working — keep |
| Engineering | `/assets`, `/incidents` (+Uptime Kuma), `/releases`, `/status` | Partial — no source-control link (GitHub mirror removed by decision) |
| Company | `/hub` (announcements, policies, SOPs, versions, audiences), `/pulse`, `/polls`, `/meetings`, `/apps` | Partial — no acknowledgement tracking, no decision register |
| Approvals | `/approvals` over leave, leave changes, expense approve/pay, purchase approve/order | Partial — no generic engine, no multi-step |
| Reports | `/reports`, CSV export, `/import` | Partial — no department/workload/turnaround reports, no PDF reports |
| Admin | users, access catalogue, audit, backups, email, Google, project roles | Partial — no roles, departments admin, integrations page |
| Discord | — | Missing |
| BookStack | — | Missing |

### 1.4 Incomplete or unverified features

- `docs/MEMORY.md` sections 89–96 (leave balances, login security, GST, payment reminders, attachments, CSV/import, recurring tasks/mentions/timesheets/calendar, reviews/equipment/polls) are recorded as **"migration not applied; not clicked in a browser"** **[doc]**. Deploys run `prisma migrate deploy` on start, so production probably has them **[prod?]**.
- No test in the repository exercises Postgres or a browser **[repo]**.

### 1.5 Known bugs and defects

| # | Defect | Evidence |
|---|---|---|
| B1 | 6 tests fail on Windows checkouts: source-text tests assume LF line endings and `/` separators; git's `core.autocrlf` converts to CRLF | **[run]** §20 |
| B2 | `DEPLOY.md` describes Caddy auto-HTTPS and Ubuntu 22/24; compose runs no Caddy; production uses Nginx on Ubuntu 26.04 **[prod?]** | **[repo]** |
| B3 | `docs/MEMORY.md` header says nothing has run against a database, contradicting later sections | **[repo]** |
| B4 | Product named "EAK PUSTAK Workspace" in README/package, "EAKOS" everywhere else | **[repo]** |

No functional application bug was confirmed. That is a statement about this audit's reach (no database here), not a clean bill of health.

### 1.6 Security findings — summary (detail in §14)

Strong: lockout, TOTP replay guard, Google sign-in with state + nonce + PKCE in signed cookies, permission-checked downloads with sandbox CSP, MIME sniffing and 5 MB upload limit, CSV formula escaping, no raw-SQL-unsafe calls, only two static `dangerouslySetInnerHTML`, record-level filters reused by search and export, Kuma webhook secret checked before body parse.

Gaps: no security headers or CSP from the application (only in an unused `Caddyfile`); MFA optional for admins; no per-session revocation; rate limiting only on sign-in, password reset and the enquiry form.

### 1.7 Database risks

| Risk | Detail |
|---|---|
| D1 Overloaded `Notification` | 18 nullable foreign keys plus email-outbox columns on one row; adding Discord as more columns would compound it |
| D2 Enum changes | Postgres cannot drop enum values; `ADD VALUE` cannot be used in the same transaction that adds it |
| D3 Slug-coupled permissions | `lib/dept-rules.ts` matches department slugs; renaming a slug silently changes access |
| D4 Single-instance workers | Workers assume one app container; mail and escalation already claim rows safely, others must be checked before scaling |
| D5 Unproven migrations | Recent migrations were never run against a production-shaped dataset in-repo |

### 1.8 Infrastructure constraints

Single resource-constrained VM **[prod?]**, Docker Compose with `db`, `app`, `backup`; app on `127.0.0.1:3000` behind Nginx **[prod?]**; documents on a local volume; nightly verified backups to the same disk (off-site copy is the operator's job **[doc]**).

### 1.9 Must be preserved

Authentication (incl. TOTP, Google, lockout), every permission rule in `lib/permissions.ts` and the record filters, handovers, leave/expense/purchase approval data and flows, finance modules and invoice numbering, audit log, backups/restore/verify scripts, `update.sh` auto-rollback, email outbox, the CI gate before deploy.

---

## 2. Production verification checklist (read-only)

Nothing here restarts or changes anything. To be run by you, or by me only with explicit authorisation.

```bash
cd /home/ubuntu/EAKOS                          # DEPLOY_DIR default in deploy.yml
git log -1 --oneline; git status --short       # deployed checkout
sudo docker compose ps                          # health of db, app, backup
sudo docker inspect --format '{{.Config.Image}} {{.Image}}' $(sudo docker compose ps -q app)
sudo docker compose exec -T app npx prisma migrate status
cat backups/status.json; ls -lt backups | head
sudo nginx -T | sed -n '/server_name/,/}/p'     # server blocks, TLS, headers
curl -sI https://eakos.eakpustak.com | sed -n '1,20p'   # live headers
curl -s https://eakos.eakpustak.com/api/health
df -h /; free -m; uptime; sudo docker stats --no-stream
sudo docker compose logs --since 24h app | grep -Ei 'error|failed|\[mail\]|\[escalation\]' | tail -50
```

Record the outcome in `docs/MEMORY.md`. Then do the restore drill on a separate machine or a separate compose project: `./verify-restore.sh` against last night's dump.

---

## 3. Target architecture

Modular monolith, one Postgres, one Compose stack, no new services.

```text
            Browser                         Discord (external)              GitHub (external)
               │                              │  ▲                             │
               ▼                              │  │ REST (bot token)            │ webhooks / API
        Nginx  TLS + headers                  │  │                             │
               │                              ▼  │                             ▼
┌──────────────┴───────────────── Next.js app (one container, :3000) ──────────────────────────────┐
│  Pages + server actions      /api/discord/interactions   /api/discord/link/*   /api/scm/webhook  │
│          │                          │  (Ed25519 verified)       │ (OAuth+PKCE)        │ (HMAC)    │
│          └────────────┬─────────────┴────────────────────────────┴─────────────────────┘          │
│                       ▼                                                                           │
│        lib/services/*   ← actor + input → validate → authorise (can() + record filter)            │
│                           → transaction { write, events, audit, notifications.emit → outbox }     │
│                       │                                                                           │
│        Workers (in-process): mail · discord · escalation · meetings · housekeeping                │
└───────────────────────┼───────────────────────────────────────────────────────────────────────────┘
                        ▼
                  PostgreSQL 16  (business tables + NotificationDelivery outbox + audit)
```

Discord and GitHub/GitLab are reached only through the outbox and webhooks. If either is down, deliveries wait in Postgres and nothing in EAKOS blocks.

---

## 4. Service-layer design

### 4.1 Shape

```text
lib/services/
  actor.ts          Actor type (user id, memberships, roles, grants); actorFromSession(); actorFromDiscord()
  errors.ts         NotFound | Forbidden | Invalid(field errors) | Conflict
  tasks.ts          create, acknowledge, updateStatus, reportBlocker, submitForReview, review, reassign, comment
  projects.ts       create, update, setStatus, addRisk, addChangeRequest
  crm.ts            createLead, updateStage, recordInteraction, requestFeasibility, markWon
  approvals.ts      request, decide, cancel, queueFor
  notifications.ts  emit(event, tx)
```

Every function: `fn(actor: Actor, input: unknown, opts?: { idempotencyKey?: string })`.

1. Validate with zod (existing dependency).
2. Load the record **through the existing visibility filter** (`visibleTaskWhere` etc.). Missing and forbidden both return `NotFound`, as today.
3. Check the action permission with `can()` / existing record rules.
4. One `$transaction`: write, append domain event (`TaskEvent`, …), audit event, `notifications.emit()` (in-app row + delivery rows).
5. Return a plain result. No redirects, no `FormData`, no Next imports — so Discord and tests can call it.

Server actions become: read `FormData` → `actorFromSession()` → service → map errors to form state → `revalidatePath`/redirect.

### 4.2 Extraction order and method

Module by module, behind existing tests, starting with what Discord needs: **tasks → approvals → projects → CRM**, then the rest opportunistically. Each extraction PR: no behaviour change, the existing wiring tests updated to point at the service, plus new DB-backed tests for that service (§15).

### 4.3 Idempotency

Discord retries and double-clicks are handled by an `idempotencyKey` (the Discord interaction id). `Task.clientToken` already exists for web double-submit; the same mechanism is generalised.

---

## 5. Database design and migrations

All additive. Nothing dropped. Each migration is its own PR, tested on a restored production copy first.

| # | Migration | Tables / columns | Rollback |
|---|---|---|---|
| M1 | `roles_and_grants` | `Role(key, name, system)`, `RolePermission(roleId, permissionKey)`, `UserRole(userId, roleId, scopeType COMPANY/DEPARTMENT, scopeId)`; `User.employmentType` (FULL_TIME, PART_TIME, INTERN, CONTRACTOR, ADVISOR), `User.managerId` | Drop new tables/columns; `can()` falls back to current code |
| M2 | `department_profile` | `Department.description`, `responsibilities`, `active`, `sortOrder`; **names** updated, **slugs unchanged** | Restore old names |
| M3a | `task_status_values` | `ALTER TYPE "TaskStatus" ADD VALUE 'BACKLOG','ACKNOWLEDGED','IN_REVIEW'` (own migration — D2) | Values stay unused |
| M3b | `task_accountability` | `Task.key` (unique, e.g. `ENG-42`) + `DepartmentSequence`, `startAt`, `estimateMinutes`, `parentId`, `reviewerId`, `requiresReview`, `requiresEvidence`, `acknowledgedAt`, `confidential`; `TaskCollaborator`, `TaskDependency`, `TaskEvidence`, `TaskDueChange` | Drop columns/tables; data in `TaskEvent` retained |
| M4 | `project_delivery` | `ProjectStatus` + `NOT_STARTED`; `Project.health` (ON_TRACK, AT_RISK, OFF_TRACK) + `healthNote`, `clientId`, `scope`, `acceptanceStatus`, `startAt`; `ProjectRisk`, `ChangeRequest`, `Deliverable` | As above |
| M5 | `crm_pipeline` | `LeadStage` + `RESEARCHING`, `MEETING`, `NEGOTIATION`; `Lead.valueMinor`, `currency`, `expectedCloseOn`; `FeasibilityCheck(leadId, kind OPERATIONS/ENGINEERING, status, decidedById, note)` | As above |
| M6 | `approval_engine` | `ApprovalPolicy(type, steps json, allowSelf false)`, `ApprovalRequest(type, subjectType, subjectId, requesterId, reason, status)`, `ApprovalStep(requestId, order, approverUserId?, approverRoleKey?, decision, comment, decidedAt)`, `ApprovalEvent` | Drop; legacy approvals untouched |
| M7 | `notification_delivery` | `NotificationDelivery` (§13), `NotificationPreference(userId, eventType, channel, enabled)`; backfill EMAIL rows from existing columns | Drop; mail worker keeps reading old columns until switched |
| M8 | `discord` | `DiscordSettings` (guild id, enabled), `DiscordUserLink(userId unique, discordUserId unique, linkedAt, verifiedGuildAt)`, `DiscordChannelMapping(eventType, departmentId?, projectId?, channelId, audience)`, `DiscordInteraction(id = interaction id PK, userId, command, outcome, createdAt)`, `DiscordLinkState(stateHash, userId, verifierEnc, expiresAt)` | Drop |
| M9 | `company_comms` | `ContentAcknowledgement(contentId, userId, at)`, `ContentItem.requiresAck`, `Decision(title, context, decidedById, meetingId?, projectId?, decidedAt, status)` | Drop |
| M10 | `hr_additions` | `TrainingRecord`, `EmployeeRequest`, `PolicyAcknowledgement` (or reuse M9), `AttendanceDay` *(only if D-13 approves attendance)* | Drop |
| M11 | `scm_links` *(after D-5)* | `ScmRepository(provider, externalId, url, projectId?)`, `ScmLink(taskId, kind ISSUE/PR/MR, externalId, url, state, updatedAt)`, cached pipeline/release status | Drop |
| M12 | `knowledge_links` *(after D-6)* | `KnowledgeLink(title, url, source HUB/BOOKSTACK, externalId?, departmentId?, projectId?, taskId?)` | Drop |

Indexes: every foreign key; `(status, nextAttemptAt)` on deliveries; `(assigneeId, status)` already exists on tasks; `(departmentId, key)` unique for task keys. `CHECK` constraints follow the existing style (length limits, single-reference rules).

---

## 6. Permission model and matrix

### 6.1 Model

- The **permission catalogue stays in code** (`lib/permissions.ts`): keys, labels, sensitivity flags. Code defines *what can be granted*.
- **Roles and grants move to data** (M1): which roles a person holds and at what scope.
- `can(actor, key, scope?)` = today's predicate **OR** a stored grant for that key at a matching scope. Sensitive keys (`hr.salary.*`, `hr.documents.*`, `finance.records.manage`, `admin.*`) are flagged `explicitOnly`: role templates may not include them except the role they belong to (HR head, Finance head, Super Admin).
- Record-level rules (`visibleTaskWhere`, etc.) stay in code and gain role inputs (e.g. Founder → company-wide non-confidential tasks).
- **Equivalence gate:** before switching, a test computes `grantedKeys()` old vs new for every seeded persona and fails on any difference; a script does the same against a restored production copy and prints per-person diffs.

### 6.2 Roles (defaults)

| Role | How assigned | Notes |
|---|---|---|
| Super Administrator | Existing `systemRole = ADMIN` | Users, roles, integrations, audit. **No business data by default** (existing rule RULES 2.7). MFA required |
| Founder | `UserRole(FOUNDER, COMPANY)` for Omm, Nilesh, Faheem, Yash | Company-wide operational read; no HR-confidential/finance-restricted data unless they also head HR/Finance. MFA required |
| Department Head | Existing HEAD membership | Unchanged behaviour |
| Department Manager | `UserRole(MANAGER, DEPARTMENT)` | Head-like for tasks, reviews and workload in that department; no leave/expense approval unless granted |
| Employee | Default | Unchanged |
| Intern | `employmentType = INTERN` | Can create tasks for self, cannot assign to others, no exports, no CRM read-all, no finance |
| Advisor | `employmentType = ADVISOR` + explicit grants | Nothing by default except their own profile; read-only grants per report/area |

### 6.3 Matrix

✔ all · D own department/scope · O own or assigned records · R read-only · G explicit grant only · ✖ none

| Capability | Super Admin | Founder | Dept Head | Dept Manager | Employee | Intern | Advisor |
|---|---|---|---|---|---|---|---|
| Users, roles, departments, integrations | ✔ | G | ✖ | ✖ | ✖ | ✖ | ✖ |
| Audit log | ✔ | G | ✖ | ✖ | ✖ | ✖ | ✖ |
| Company dashboard, company reports | ✖ | ✔ | D | D | ✖ | ✖ | G (R) |
| Tasks — read | O | ✔ non-confidential | D | D | O | O | G (R) |
| Tasks — create / assign | O | ✔ | D | D | own dept | self only | ✖ |
| Task completion review | ✖ | ✔ | D | D | if named reviewer | ✖ | ✖ |
| Projects — read | O | ✔ | D + member | D + member | member | member | G (R) |
| Projects — manage | ✖ | ✔ | D | D | ✖ | ✖ | ✖ |
| Handovers | O | R all | D | D | O | O | ✖ |
| CRM — own leads | ✖ | R all | Sales: ✔ | Sales: D | Sales: O | Sales: O | G (R) |
| Pipeline summary | ✖ | ✔ | Sales, Mgmt | ✖ | ✖ | ✖ | G |
| Feasibility sign-off | ✖ | ✔ | Ops / Eng | Ops / Eng | ✖ | ✖ | ✖ |
| Directory (non-sensitive) | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✖ |
| Salary, IDs, private documents, disciplinary | ✖ | **✖** (G by HR head) | HR head only | ✖ | own only | own only | ✖ |
| Leave approve | ✖ | ✖ unless head | D, never own | G | ✖ | ✖ | ✖ |
| Expenses / purchases approve | ✖ | per policy | D, never own | G | ✖ | ✖ | ✖ |
| Finance records manage | ✖ | ✖ unless Finance head | Finance | ✖ | ✖ | ✖ | ✖ |
| Generic approvals decide | ✖ | per policy | per policy | per policy | if named | ✖ | ✖ |
| Engineering overview | ✖ | ✔ | Eng | Eng | Eng member | Eng member R | G |
| CSV/PDF export | ✖ | ✔ (filtered) | D | D | own lists | ✖ | G |
| Discord integration settings | ✔ | ✖ | ✖ | ✖ | ✖ | ✖ | ✖ |

Self-approval is blocked in every approval path regardless of role (existing rule, extended to M6).

---

## 7. Navigation structure

Regroups `lib/nav.ts`; every item keeps its permission key; empty groups disappear.

```text
Header: Search box (⌘K palette) · Quick create (+ Task / Lead / Project / Request / Meeting) · Notifications · Profile
Home              Personal · Company (Founders) · Department (Heads/Managers)
My Work           My tasks · Assigned by me · Pending review · Calendar · Timesheet · Approvals*
Operations        Projects · Handovers · Meetings & decisions · Service requests
Sales             Pipeline · Leads · Clients · Quotations · Follow-ups
Engineering       Overview · Releases · Incidents · Technical assets · Repositories*
People            Directory · Leave · Holidays · Attendance* · Onboarding/Offboarding · Reviews · Training · Equipment · Salary*
Finance           Expenses · Purchases · Sales invoices · Invoices & quotes · Vendors · Renewals · Templates
Company           Announcements · Pulse · Polls · Knowledge · Policies
Reports           Company · Departments · Projects · Sales · Workload · Approvals
Administration    Users & roles · Departments · Permissions · Integrations · Audit · Backups · Settings
(* shown only when relevant or permitted)
```

Breadcrumbs on every detail page from a single route map; consistent empty, loading (`loading.tsx` exists for most) and error states.

---

## 8. Dashboards

All widgets are queries over existing or planned tables, each through the viewer's visibility filter. No static numbers.

| Dashboard | Widgets → source |
|---|---|
| Founder | Active projects / at-risk (`Project.status`, `health`) · Overdue tasks by department (`Task.dueAt`, status) · Pending approvals company-wide (counts only) · Pipeline value by stage (`Lead.stage`, `valueMinor`) · Active clients (`Client`) · Delivery deadlines and milestones (`Milestone`, `Project.dueAt`) · Workload (open tasks per person, estimate sum) · Blockers (`Task` BLOCKED + blocker events) · Decisions awaiting (`Decision` status OPEN, approvals at founder step) · Activity feed (`TaskEvent`, `ProjectEvent`, `HandoverEvent`) · Outstanding commitments (handovers awaiting, overdue milestones) |
| Department head / manager | Same, scoped to department; team assignments; pending reviews (`IN_REVIEW` where reviewer in team); resource load |
| Employee | Existing My Work (extended with Acknowledge, In Review, collaborator tasks), announcements needing acknowledgement |
| Advisor | Only the report tiles they hold grants for |

Every tile links to the filtered list that produced its number (existing rule: a count never disagrees with its list).

---

## 9. Discord integration architecture

### 9.1 Components

| Piece | Implementation |
|---|---|
| Inbound | `POST /api/discord/interactions` — HTTP Interactions, no Gateway |
| Outbound | Discord REST API from a `discord` worker reading `NotificationDelivery` |
| Linking | `GET /api/discord/link/start` and `/callback` — OAuth2 Authorization Code + PKCE, scope `identify` only |
| Command registration | Admin button calls `PUT /applications/{id}/guilds/{guild}/commands` (guild-scoped, instant) |
| Signature | Node's built-in `crypto.verify` with Ed25519 — **no new dependency** |

### 9.2 Interaction handling

1. Read the **raw body** (`await req.text()`), size cap.
2. Verify `X-Signature-Ed25519` over `timestamp + body` with `DISCORD_PUBLIC_KEY`; reject if invalid (401) or timestamp older than 5 minutes.
3. `PING` → `PONG`.
4. Reject if `guild_id` is not the configured guild (DMs allowed only for linked users).
5. Record and claim `DiscordInteraction(id)` with a lease. *(Changed 2026-12-23: the first version dropped duplicates and could lose an operation that crashed. See `IMPLEMENTATION_BASELINE.md` A6.)*
6. Resolve `user.id` → `DiscordUserLink` → EAKOS user; refuse if unlinked, not ACTIVE, or offboarded.
7. Build `actorFromDiscord()` with current memberships and grants (never Discord roles).
8. Call the service; anything that may exceed ~2 s replies type 5 (deferred) and finishes via the follow-up webhook.
9. Audit event `discord.<command>` with outcome.
10. Reply **ephemeral** unless the command is explicitly public.

Rate limit per Discord user (e.g. 20 interactions/minute) in Postgres-backed counters, the same pattern as `LoginAttempt`.

### 9.3 Commands

| Command | Behaviour | Service |
|---|---|---|
| `/help` | Lists commands available to *this* user | — |
| `/mytasks` | Open tasks assigned to the user, ephemeral, with buttons | `tasks.list(actor, mine)` |
| `/task` | Modal (title, description, due, priority); assignee picker limited to people the actor may assign to | `tasks.create` |
| `/blocker` | Pick one of my tasks/projects → modal → blocker recorded | `tasks.reportBlocker` |
| `/deadline` | Next 14 days of my deadlines and milestones | `tasks.list`, `projects.milestones` |
| `/project` | Autocomplete limited to visible projects → status summary | `projects.get` |
| `/approval` | My pending decisions (counts + links; approve/reject in the web app for v1) | `approvals.queueFor` |
| `/report` | Modal: done / next / blockers → stored as a work update (`TaskEvent` or `DailyUpdate`) | `updates.submit` |

Buttons on task notifications: **View task** (link), **Open EAKOS** (link), **Acknowledge** and **Report blocker** (interactions; `custom_id = "task:ack:<taskId>"`, permissions re-checked on click).

### 9.4 Account linking

- From EAKOS Account settings only (authenticated session). State + PKCE verifier stored hashed/sealed in `DiscordLinkState`, single use, 10-minute expiry — same design as the existing Google connect flow.
- Callback exchanges the code, calls `GET /users/@me` once, **discards the access token** (not stored).
- Guild membership verified by the bot: `GET /guilds/{guild}/members/{user}`. Not a member → link refused.
- `discordUserId` unique (one Discord account ↔ one EAKOS user). Relinking requires unlinking first; both are audited.
- Offboarding or deactivation removes the link automatically.

### 9.5 Notification privacy model

Every event type has a fixed **classification** in code that mappings cannot override:

| Class | Examples | Allowed destinations |
|---|---|---|
| PUBLIC | Company announcement, release, project created | Mapped channel or DM |
| DEPARTMENT | Project status change, blocker, incident | Mapped department/project channel or DM |
| PERSONAL | Task assigned/acknowledged/overdue, approval requested/decided, meeting reminder | DM only (or a private channel that only that person can read — not supported in v1) |
| CONFIDENTIAL | Leave, salary, payslip, HR documents, reviews, expenses | DM with a **generic text + link** only, never details |
| NEVER | Password reset, security codes | Never sent to Discord |

### 9.6 Bot permissions

View Channel, Send Messages, Send Messages in Threads, Embed Links, plus `applications.commands`. No Administrator, no privileged intents, no message content. The admin page checks permissions in every mapped channel (`GET /channels/{id}` plus the bot's computed permissions) and flags gaps.

### 9.7 Admin page (`/admin/integrations/discord`)

Status (configured, enabled, last successful call), bot identity, guild, command registration, channel mappings (dropdown from the guild's channel list, never typed IDs), user links (who is linked, unlink), event subscriptions and defaults, delivery log with filters, failed deliveries with Retry, health (backlog size, oldest pending, last error), kill switch.

### 9.8 Environment variables (server-only)

`DISCORD_APPLICATION_ID`, `DISCORD_PUBLIC_KEY`, `DISCORD_BOT_TOKEN`, `DISCORD_CLIENT_SECRET`, `DISCORD_REDIRECT_URI` (defaults to `${APP_URL}/api/discord/link/callback`), `DISCORD_GUILD_ID`, `DISCORD_JOB` (on/off). Added to `.env.example` and `docker-compose.yml` with the existing `${VAR:-}` pattern. The integration is fully disabled when they are empty.

### 9.9 Acceptance tests (mapped to §15)

Each item in brief §16.11 becomes a named test: link flow (mocked Discord OAuth), unlinked user refused, task-assigned delivery row created with correct class, acknowledge updates Postgres, acknowledging another's task refused, `/blocker` creates a record, duplicate interaction id is a no-op, Discord 5xx/429 leaves EAKOS transaction committed and delivery in RETRY, manual retry, HR events never produce a channel delivery, audit rows exist for each action, bad signature → 401.

---

## 10. API design

Internal UI keeps server actions (thin wrappers). New route handlers only where an external system calls in.

| Method + path | Purpose | Authentication | Limits |
|---|---|---|---|
| `POST /api/discord/interactions` | Commands, buttons, modals | Ed25519 + timestamp; then linked user + `can()` | Body ≤ 64 KB; per-user rate limit |
| `GET /api/discord/link/start` | Begin linking | EAKOS session | — |
| `GET /api/discord/link/callback` | Finish linking | Session + state + PKCE | Single-use state |
| `POST /api/scm/webhook` *(after D-5)* | PR/MR, issue, pipeline, release events | HMAC (GitHub) or secret token (GitLab), constant-time compare | Body cap, rate limit |
| `GET /api/reports/[kind].pdf` | PDF report | Session + report permission | Row caps as CSV |
| `GET /api/export/[kind]` (extend) | New CSV kinds | Existing per-kind gate, audited | Existing caps |
| `GET /api/health` (extend) | Add `workers` heartbeat ages and outbox backlog counts — no record data | Public | — |

No general public REST API is proposed; nothing needs one yet.

---

## 11. Source control: GitHub vs GitLab (Decision D-5)

| | GitHub | GitLab |
|---|---|---|
| Where code is today | ✔ `Eakpustak/EAKOS`, Actions CI, GHCR images, deploy workflow | ✖ — would need repo + CI + registry migration |
| Integration effort | Webhooks + REST; an earlier mirror existed (removed by decision `20261216000000`) and can inform design | Similar API surface; nothing exists |
| Cost | Free tier sufficient for a small team | Free SaaS or self-hosted (self-hosted needs ≥4 GB RAM — unsuitable for this VM) |
| Risk | Low | Migration of CI/CD and secrets; downtime of deploy pipeline |

**Recommendation:** stay on GitHub and build a **read-only link layer** (PRs, issues, checks, releases linked to tasks/projects). Do not migrate to GitLab unless there is a business reason not visible in the repository. Either way, the earlier "no source-control integration" decision is reversed only with your explicit approval.

---

## 12. Documentation: Company Hub vs BookStack (Decision D-6)

The Hub already has announcements, policies, SOPs, versions and audiences — it is the right home for **things people must read and acknowledge** (policies, handbook, announcements). BookStack is better at **long-form, structured technical documentation** (engineering, infrastructure, client implementation guides).

**Recommendation — deliberate split:** Hub = policies, handbook, announcements, HR SOPs (needs audiences + acknowledgement + permission model). BookStack = engineering, infrastructure, project and implementation docs. EAKOS stores `KnowledgeLink` rows to BookStack pages from departments, projects, tasks and onboarding checklists. No document migration until BookStack's URL and content are reviewed. API search integration is optional later.

---

## 13. Notifications and the delivery outbox

### 13.1 Table

```text
NotificationDelivery
  id, notificationId → Notification (nullable for channel broadcasts), eventId, eventType,
  channel (EMAIL | DISCORD_DM | DISCORD_CHANNEL), recipientUserId?, targetChannelId?,
  status (PENDING | PROCESSING | DELIVERED | RETRY | FAILED | CANCELLED),
  attempts, nextAttemptAt, claimedAt, lastError (truncated, no secrets), dedupeKey UNIQUE,
  createdAt, deliveredAt
  @@index([status, nextAttemptAt])
```

### 13.2 Rules (copied from the proven mail worker patterns)

- Claim with a guarded `updateMany(where status in (PENDING, RETRY) and nextAttemptAt <= now) → PROCESSING`; only rows whose update count is 1 are sent.
- `PROCESSING` older than 5 minutes returns to `RETRY` (abandoned claim recovery).
- Backoff 1, 5, 15, 60, 240 minutes; max 6 attempts → `FAILED`; manual Retry resets to `PENDING`.
- Discord `429`: honour `retry_after` and the bucket headers; global pause on global limit.
- `dedupeKey = eventType:subjectId:recipient:channel[:bucket]` — a second emit is a no-op, so reminders cannot loop.
- Deliveries are written in the same transaction as the business change; sending happens after commit. A Discord or SMTP failure can never roll back the business record.
- Kill switches: `DISCORD_JOB=off`, existing SMTP-empty behaviour.

### 13.3 Migration of the email outbox (Decision D-9)

1. M7 creates the table and backfills EMAIL rows for notifications still `PENDING`.
2. `notifications.emit()` writes both the old columns and the delivery row (dual-write) for one release.
3. Mail worker switches to the delivery table; old columns read-only.
4. A later, separately approved migration drops the old columns.

---

## 14. Security review

| # | Area | Current state **[repo]** | Action | Phase |
|---|---|---|---|---|
| S1 | Security headers | Only in unused `Caddyfile`; app sends none; Nginx config unknown **[prod?]** | Add `headers()` in `next.config.mjs` (HSTS, nosniff, frame-ancestors none, referrer, permissions-policy) so they don't depend on the proxy; verify with `curl -I` | 1 |
| S2 | CSP | None for pages | Start `Content-Security-Policy-Report-Only`; Next 14 inline hydration scripts need a per-request nonce from middleware (or `'unsafe-inline'` for scripts as a documented interim); the theme script gets a hash. Enforce only after a browser run shows no violations | 1 → 6 |
| S3 | MFA | Optional for everyone | Require TOTP for Super Admin, Founders, HR and Finance heads; grace period with banner | 1 |
| S4 | Sessions | JWT 12 h; revocation only via password change/deactivation | `User.sessionVersion` in token; "sign out everywhere"; bump on role change | 1 |
| S5 | Rate limiting | Sign-in, password reset, enquiry | Discord interactions, SCM webhook, exports (Postgres counters, no Redis) | 1, 5 |
| S6 | CSRF | Next server actions check Origin; Google flows use state + PKCE | Keep; Discord linking reuses the pattern | — |
| S7 | XSS | React escaping; two static `dangerouslySetInnerHTML` (theme script, server-generated QR SVG) | Keep; add lint test forbidding new uses | 1 |
| S8 | SQL injection | Prisma only; no `$queryRawUnsafe` | Keep; test forbidding `Unsafe` | 1 |
| S9 | IDOR/BOLA | Every detail load goes through visibility filters; missing = forbidden | Services enforce the same; DB-backed tests per module | 1, 3 |
| S10 | Uploads | MIME sniffing, 5 MB, 20 per parent, stored outside web root, downloads permission-checked | Keep; add evidence uploads through the same path | 3 |
| S11 | Secrets | Server-only env; Google token sealed (`secret-box`) | Discord token env-only; never logged; `lastError` scrubbed | 5 |
| S12 | Webhooks | Kuma: shared secret before body parse | Constant-time comparison check; same for SCM | 5 |
| S13 | Audit | 192 audit call sites | Services audit every state change; Discord actions audited with source | 1+ |
| S14 | Backups | Nightly verified dump + documents; restore + verify scripts | Off-site copy and a restore drill each phase | 0, 6 |
| S15 | Database access | App connects as the owner role `eakos` | Optional: separate migration role vs runtime role with least privilege | 6 |

---

## 15. Testing strategy

| Layer | Today | Plan |
|---|---|---|
| Rule / unit | 1,072 tests, `node:test` | Keep; fix CRLF fragility (`.gitattributes: * text=auto eol=lf`) |
| Database integration | None | `tests/db/*.test.ts` run against a real Postgres: CI `services: postgres:16`, `prisma migrate deploy`, each test in a transaction rolled back or a truncated schema. Covers services, migrations (apply all from empty + apply on a seeded snapshot), outbox claiming |
| API | None | Call route handlers directly with `Request` objects: Discord signature valid/invalid/stale, duplicate id, unlinked user, cross-user acknowledge, webhooks, file access, exports |
| End-to-end | None | Playwright in CI only (not on the VM): login, dashboard, assign → acknowledge → review → complete, blocker, project creation, CRM won → feasibility → handover → project, approval, HR restriction, Discord link (mocked Discord) |
| Security | Rule-level | Persona matrix tests: each role × each sensitive resource × list/detail/search/export/Discord |
| Permission equivalence | — | Old vs new `grantedKeys()` per persona (gate for M1) |

Reports will always state which layer a test belongs to; nothing is reported as passed unless it ran.

---

## 16. Infrastructure impact

| Change | Impact |
|---|---|
| Discord | No new process: one route handler + one in-process worker; outbound HTTPS to `discord.com` only |
| Outbox tables | Small; delivered rows pruned after 90 days by housekeeping |
| Postgres in CI, Playwright | CI runner only; nothing on the VM |
| Headers / CSP | Config only |
| Memory | Expected negligible; measure `docker stats` before/after each phase |
| Domain `eakos.eakpustak.com` | `.env DOMAIN`, Nginx server block + certificate, Google OAuth redirect URIs, Discord redirect URI — changed together; old host 301-redirects |

Not introduced: Redis, RabbitMQ, Kubernetes, extra databases, a Gateway bot process, a chat server.

---

## 17. Migration, deployment and rollback plan

**Every deploy that includes a migration:**

1. **Staging rehearsal:** restore last night's dump into a separate compose project; run the new image; `prisma migrate deploy`; run DB tests + smoke journey; time the migration.
2. **Backup:** `update.sh` takes a pre-deploy backup (existing); confirm `backups/status.json` is fresh.
3. **Deploy:** push to `main` → CI gate → image `:<sha>` → deploy → health wait (existing).
4. **Verify:** `/api/health`, `prisma migrate status`, click the changed flows, check worker logs.
5. **Rollback:**
   - App-only problem: redeploy previous image tag `ghcr.io/eakpustak/eakos:<previous sha>`. Additive migrations are compatible with the previous code.
   - Data problem: `./restore.sh backups/<pre-deploy>.sql.gz` (it saves the current DB first), then previous image.
   - Enum values: cannot be dropped; they remain unused after rollback (harmless). Data remaps (e.g. backfills) ship with a reverse SQL script.

Production is not touched by me without your explicit authorisation per action.

---

## 18. Phased roadmap with exit criteria

| Phase | Scope | Exit criteria (all must hold) |
|---|---|---|
| **0 Baseline** | This report; production checklist run; staging restore; `.gitattributes` eol fix; DB-test harness in CI | Production facts recorded; restore drill succeeds; CI runs a Postgres test |
| **1 Foundation** | Service layer for tasks, approvals, projects, CRM; `notifications.emit`; M1 roles + equivalence gate; S1, S3, S4, S5, S7, S8; CSP report-only | Zero permission diffs on prod copy; all existing tests green; DB tests for each extracted service |
| **2 Interface** | Shell: header search, quick-create, breadcrumbs, nav regroup; design-token cleanup; dashboards framework | Playwright smoke passes in light + dark, mobile + desktop; no business-logic changes in diff |
| **3 Operations** | M3 tasks (acknowledge, review, evidence, collaborators, subtasks, dependencies, keys, Kanban, views); M4 projects; M6 approval engine + adapters; M9 decisions + acknowledgements; founder + department dashboards | E2E: assign → ack → review → complete; self-review blocked; legacy approvals unchanged |
| **4 Business** | M5 CRM + feasibility gate; M10 HR additions; department management (M2); reports + PDF; finance reports | E2E: won deal → feasibility → handover → project; HR persona tests |
| **5 Integrations** | M7 outbox; Discord linking → outbound → commands → buttons/modals → admin page; SCM (after D-5); knowledge links (after D-6) | All §9.9 tests; a real Discord test server run with screenshots/logs as evidence |
| **6 Hardening** | CSP enforce; security tests; performance (query timings on prod-size data); accessibility pass; restore + rollback drills; docs (deploy, Discord config, backup, rollback, known issues) | Production readiness report signed off by you |

---

## 19. Decision register

Business/organisational decisions (marked **B**) need your answer. Technical defaults (marked **T**) proceed as recommended unless you object.

### D-1 Department naming and Management / Finance & Administration (B)
- **Current:** six departments; slugs drive permissions (`management`, `technology`, `human-resources`, `sales-and-marketing`, `operations`, `finance-and-administration`).
- **Options:** (a) rename display names only and keep all six; (b) merge Finance into Operations; (c) hide unused departments.
- **Recommendation:** (a) — Technology→**Engineering**, Human Resources→**People & HR**, Sales & Marketing→**Sales**; keep Management (company publishing, pipeline view) and Finance & Administration (invoices, expense payout) and assign each a head.
- **Risks:** a slug rename would silently change access — not proposed.
- **Migration:** M2, name-only update; reversible.

### D-2 Founder role model (B)
- **Current:** no Founder concept; each founder would simply be a department head.
- **Options:** (a) Founder = company-wide operational read + approval participant; (b) Founder = super-user.
- **Recommendation:** (a). Founders see all projects, non-confidential tasks, pipeline, workload, approvals counts; **not** salary, private HR documents, reviews or restricted finance unless they head that department or the HR head grants it.
- **Risks:** founders may expect full access; the confidentiality boundary must be agreed among them.
- **Migration:** M1 role + `Task.confidential`.

### D-3 Advisor permissions (B)
- **Current:** no advisor concept.
- **Recommendation:** nothing by default; Super Admin grants read-only report areas per advisor, with an expiry date; every advisor access audited.
- **Risks:** too-broad grants; mitigated by `explicitOnly` sensitive keys.
- **Migration:** M1.

### D-4 Configurable RBAC vs fixed defaults (T)
- **Current:** fixed code predicates, admin can view the catalogue only.
- **Options:** fully configurable; fixed; **hybrid**.
- **Recommendation:** hybrid — catalogue in code, roles and grants in data, sensitive keys explicit-only, equivalence gate before switch-over. Admin editing of role templates comes after one stable release.
- **Risks:** misconfiguration; mitigated by audit log and "effective permissions" view per person.
- **Migration:** M1.

### D-5 GitHub vs GitLab (B)
- See §11. **Recommendation:** GitHub, read-only link layer. **Waiting for your decision; nothing will be built before it.**

### D-6 Company Hub vs BookStack (B)
- See §12. **Recommendation:** deliberate split; links first. Need: BookStack URL and whether it is running.

### D-7 Task status migration (T, with business visibility)
- **Current:** `TODO, IN_PROGRESS, BLOCKED, DONE, CANCELLED`; `assigneeId` required.
- **Recommendation:** add `BACKLOG`, `ACKNOWLEDGED`, `IN_REVIEW`. **No existing row is rewritten:** `TODO` is displayed as "Assigned", `DONE` as "Completed". `acknowledgedAt` stays null for old tasks (shown as "assigned before acknowledgement existed" rather than faking an acknowledgement). Backlog tasks still have an accountable owner (creator or department head) — the "one owner" rule never breaks. Review/evidence requirements apply only to tasks created after the switch, or when set explicitly.
- **Risks:** Postgres enum values can't be removed; values added in their own migration.
- **Migration:** M3a, M3b.

### D-8 Generic approval engine (T)
- **Recommendation:** new engine (M6) for new request types (hiring, access, scope change, discount, deployment, vendor onboarding, custom); existing leave, expense and purchase tables and flows stay as they are and appear in one queue through adapters. Multi-step policies by approver user or role-at-scope; self-approval always blocked.
- **Risks:** two engines co-exist; acceptable, avoids migrating live approval data.

### D-9 NotificationDelivery migration (T)
- See §13.3 — dual-write for one release, then switch; old columns dropped only with later approval.

### D-10 Discord linking and membership policy (B)
- **Recommendation:** linking required for any Discord use; must be a member of the one configured guild; one Discord account per EAKOS user; link removed on offboarding; Discord roles never grant EAKOS permissions. Is linking **mandatory** for all employees, or optional? Recommendation: optional at first, mandatory after a month.

### D-11 Discord notification privacy (B)
- See §9.5. **Recommendation:** personal and confidential events by DM only, confidential as generic text + link; HR channel receives no individual HR details either. Confirm.

### D-12 Production migration and rollback (T)
- See §17. Needs from you: authorisation to run the read-only checklist (§2) or its output; a staging location (a second compose project on the VM is too heavy — recommend a local machine or a small temporary VM).

### D-13 Attendance (B) — additional
- **Current:** presence heartbeat (last seen, active/away), not attendance.
- **Options:** (a) daily check-in/check-out; (b) derive from presence; (c) leave-only (no attendance).
- **Recommendation:** decide whether attendance is a real HR need; if yes, (a) with explicit employee visibility and a privacy note. Not built until decided.

### D-14 Domain change (B) — additional
- Confirm `eakos.eakpustak.com` replaces `office.eakpustak.com` and whether the current host must keep redirecting.

---

## 20. Verification evidence for this report

Run on Windows 11, Node 24, 2026-12-21, no database available.

| Command | Result |
|---|---|
| `git status`, `git log`, counts | Clean except this document; commit `e6de455`; counts in §1.1 |
| `npm ci`, `npx prisma generate` | OK |
| `npm run lint` (`tsc --noEmit`) | Pass, 0 errors |
| `npm test` | 1,066 pass, 6 fail of 1,072 — the 6 are CRLF/path artefacts of this Windows checkout (B1), e.g. `tests/login-security.test.ts:152` expects `\n` |
| `npm run build` (dummy `DATABASE_URL`, as in CI) | Pass — includes `scripts/check-home.mjs`, `prisma generate`, `next build`; 0 errors |

Not run: anything against PostgreSQL, a browser, the production host.

---

## 21. Assumptions

- One application container in production (workers are not multi-instance safe beyond mail/escalation).
- Production DEPLOY_DIR is the workflow default `/home/ubuntu/EAKOS` **[prod?]**.
- Discord server is a single guild owned by the company.
- Company time zone stays `Asia/Kolkata` (`APP_TZ`).
- Team size is small (tens of users), so Postgres-backed rate limits and outbox are sufficient.
