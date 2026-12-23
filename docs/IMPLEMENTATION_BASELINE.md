# EAKOS — Implementation Baseline (Phase 0)

- Date: 2026-12-21
- Branch: `docs/eakos-redesign-plan`, based on `main` at `e6de455` (unchanged on origin when checked).
- Companion: `docs/EAKOS-PLAN.md` holds the architecture, migrations, permission matrix, Discord design and decision register. This file records **what is verified today** and the order of work.
- Scope of change in Phase 0: repository line-ending configuration and three test files. **No application code, schema, migration, configuration or deployment changed.**

Evidence tags: **[run]** command run here · **[repo]** read in code · **[doc]** project docs only · **[prod?]** production, not inspected.

> **Refreshed 2026-12-23 against `main` at `301de79` for the Master Implementation Directive. Read Part A first.** Part B is the original baseline at `e6de455`; where they differ, Part A is right.

---

# Part A — Phase 0 report (2026-12-23)

## A1. Architecture: confirmed, with corrections

The directive's target (one Next.js app, one PostgreSQL, in-process workers, services shared by web and Discord) matches `EAKOS-PLAN.md` §3-4 and the code. Corrections:

| Earlier statement | Now |
|---|---|
| Baseline is commit `e6de455` | `main` is `301de79`: UI phases 7 to 9, deploy hardening and the Create menu came after **[repo]** |
| 1,072 tests in 90 files | 1,098 in 95 files **[run]**; 129 pages, 16 route handlers, 153 server actions, 84 models, 60 migrations **[repo]** |
| Nothing is tested against PostgreSQL | All 60 migrations apply to an empty `postgres:16` **[run in CI]**. `tests/db` covers visibility, unique keys, guarded updates, recurring tasks and the email outbox; results in `IMPLEMENTATION_PROGRESS.md` |
| Production migrations "likely, unproven" | Very likely applied: the container runs `prisma migrate deploy` before it starts and stops if one fails, and today's deploys became healthy **[inferred from the deploy log; not queried]** |
| Stack is Next 14 / React 18 | True on `main`. The upgrades in PRs #36 and #37 were merged into other branches and never reached it |
| No quick create, no rollback in the deploy workflow | Both exist now (#40, #38) |
| Discord: "a known interaction id: do nothing" (plan §9.2 step 5) | **Rejected by the directive (11.5).** Replaced by the recoverable states in A6 |

Business workflows still live in server actions (131 `$transaction` calls in `app/`, 7 in `lib/`). That is the main structural gap before Discord.

**A lesson from this phase:** "Withdraw extension" (#39) passed 1,094 tests and failed every time in production, because a database check required a note. Tests that read source text cannot find this. New write paths need a test in `tests/db`.

**Schema difference found by the replay:** seven optional foreign keys (`CaseItem.doneById`, `Incident.assetId` and `assigneeId`, `PeopleCase.closedById`, `PurchaseRequest.vendorId`, `Release.deployerId`, `Renewal.vendorId`) are `ON DELETE RESTRICT` in the database, while `schema.prisma` implies `SET NULL`. The database is the stricter one, so nothing is at risk today. The schema should say `onDelete: Restrict`, or a generated migration would silently weaken them.

## A2. Must be preserved

The list in Part B §4 stands. Added since: leave extension withdrawal, Home and section streaming, the searchable pickers, the Create menu, deploy by commit image with automatic rollback.

## A3. Proposed features that can reuse what exists

| Directive | Reuse |
|---|---|
| Task blockers, reassignment and activity history, attachments, comments | `lib/blockers.ts`, `lib/reassign.ts`, `TaskEvent`, `Attachment`; evidence can be an attachment with a purpose |
| Task acknowledgement | Written in draft PR #41 as a timestamp, not a status |
| Project milestones, members, activity, blockers | `Milestone`, `ProjectMember`, `ProjectEvent`, `lib/blockers.ts` |
| CRM meeting history, quotations, lost reason, follow-up date | `Meeting`, `Quotation`, `Lead.lostReason`, `Lead.nextFollowUpAt` |
| Lead to project conversion | Accepting a lead handover already starts the project (`lib/workflow-server.ts`) |
| Leave, expense, purchase approvals | Stay as they are; `/approvals` already shows them in one queue |
| Global search, quick create, navigation | `/search`, command palette, `createActions` |
| Session revocation | `requireUser()` already compares the sign-in time with `passwordChangedAt`; a "signed out everywhere" time extends the same check |
| Discord account linking | The Google link flow (state, PKCE, single use) and `lib/secret-box.ts` |
| Delivery outbox, rate limits | Claim, release and retry rules of `lib/notification-email.ts`; `LoginAttempt` counters |
| Department ownership (Omm, Nilesh, Faheem, Yash) | `HEAD` memberships: data, no code change |

## A4. Genuinely missing

- **Tasks:** review step, evidence, collaborators, dependencies, subtasks, start date, deadline-change history.
- **Projects:** scope, requirements, risks, deliverables, change requests, client acceptance, a direct client link.
- **CRM:** Researching, Meeting and Negotiation stages; value; expected close date; feasibility gate.
- **Organisation:** stored roles and scoped grants, Founder and Advisor roles (with expiry), department management.
- **Company:** decision register, content acknowledgement, generic approval engine.
- **Dashboards:** founder and advisor.
- **Integrations:** `lib/services`, delivery table, all of Discord, GitHub links, BookStack links.
- **Security:** headers and CSP from the app, required MFA, sign out everywhere.
- **Testing:** API-level and browser tests.

## A5. Migration plan (additive; one PR each)

Every migration must pass the CI replay from empty. Before production it must also run on a restored production copy, which needs you (A8, item 3).

| Order | Migration | Contents | Changes from `EAKOS-PLAN.md` §5 |
|---|---|---|---|
| 1 | `task_acknowledge` (PR #41) | `Task.ackRequired`, `acknowledgedAt` | No `ACKNOWLEDGED` status: a task can be acknowledged and blocked at once, so it is a fact with a time |
| 2 | `session_revocation` | `User.sessionsRevokedAt` | A time, matching `passwordChangedAt`, not a version number |
| 3 | `notification_delivery` | `NotificationDelivery` (plan §13) with a classification column | Discord only at first. Email stays on its working outbox until Discord is proven |
| 4 | `discord` | Link, link state, channel mapping, interaction | Interaction gains state, lease and result (A6) |
| 5 | `task_status_values`, then `task_review` | `BACKLOG`, `IN_REVIEW`; reviewer, evidence, collaborators, dependencies, subtasks | Enum values ship alone, before use |
| 6 | `project_delivery`, `crm_pipeline` | As plan M4 and M5 | `Won` never implies feasibility was approved |
| 7 | `roles_and_grants` | As plan M1, with `expiresAt`, `grantedById`, `revokedAt` | Needs the equivalence test and your approval of every difference |
| 8 | `approval_engine`, `company_comms` | As plan M6 and M9 | New request types only |

Rollback for all: the previous image runs on the newer schema. Enum values stay but are unused.

## A6. Discord: security and failure recovery

Plan §9 stands (HTTP interactions, Ed25519 with Node's own crypto, no Gateway, no stored user token, fixed classifications). What the directive changes:

1. **Recoverable interactions.** `DiscordInteraction(id, state, leaseUntil, attempts, result)` with states RECEIVED, PROCESSING, COMPLETED, RETRY, FAILED.
   - Claim: a guarded update to PROCESSING, only from RECEIVED or RETRY, or from PROCESSING with an expired lease.
   - The business write and COMPLETED commit in **one transaction**, so a crash leaves neither. A second delivery of a COMPLETED id returns the stored result and runs nothing.
   - The interaction id is also the service's idempotency key.
2. **Three-second limit.** Verify, record, and answer or defer first. If the work cannot finish while the token is valid, reply with an EAKOS link.
3. **Approvals are read-only in Discord** for the first version.
4. **Channel privacy is checked, not assumed:** the real channel permissions are read before a department message is sent.
5. **DMs disabled:** the failure stays visible in EAKOS; the in-app notification and email still arrive.
6. **Off by default:** with empty settings no route, worker or page does anything.

## A7. Order of work

1. Merge the withdraw-extension fix (PR #42), then this phase.
2. Security upgrade: Next 15 and zod 4 (decision 1).
3. Security headers and report-only CSP; sign out everywhere.
4. `lib/services` for tasks with the shared notification function; no behaviour change; tests in `tests/db`.
5. Delivery table and worker, then Discord linking, then `/help` and `/mytasks`, then `/task`, `/blocker` and the Acknowledge button.
6. Task review and evidence; then projects and the CRM feasibility gate.
7. Roles and grants, founder and advisor dashboards, required MFA.
8. Decision register, approval engine, GitHub and BookStack links, hardening.

Discord comes before the rest of the task work because the directive marks it high priority and it needs only the task service. This moves part of directive Phase 5 ahead of Phase 3 (decision 5).

## A8. Decisions for you

**Settled by the directive:** GitHub stays (D-5). Hub and BookStack split (D-6). Discord linking optional at first (D-10). Personal and HR information never in shared channels (D-11). Advisors get only explicit, expiring grants (D-3). Existing approvals are not migrated (D-8).

| # | Decision | Recommendation | If not decided |
|---|---|---|---|
| 1 | Upgrade to Next 15 / React 19 / zod 4? The directive says Next 14 | **Yes, next.** GitHub shows 31 open alerts: 3 critical and 12 high. It fixes all but the 4 postcss ones, which need a separate override. It touches every page, so it needs a browser check | Known critical issues stay in production |
| 2 | Every merge to `main` deploys, but production needs your approval. How do we separate them? | Require an approval on the deploy job (a GitHub environment), so merging is safe | Each merge waits for you to approve a deploy |
| 3 | Where can migrations be rehearsed on a restored production copy? | Your own machine, or a short-lived VM; never the production VM | Migrations are proven only from empty |
| 4 | What may Founders see? | Company-wide work, projects and pipeline; not salary, HR files or restricted finance (D-2) | No founder dashboard |
| 5 | Discord before task review and CRM? | Yes, for the reason in A7 | Phases run in the directive's order |
| 6 | Discord application and a **test** server | You create both; secrets go in the server's `.env` only, never in chat or the repository | Code can be written and tested with a fake, not proven |
| 7 | Attendance (D-13), and the BookStack address | Leave both out until needed | Not built |

---

# Part B — Original baseline (2026-12-21, commit `e6de455`)

## 1. Checks run

Windows 11, Node 24.14, no database. Production not accessed.

| Check | Before Phase 0 | After Phase 0 |
|---|---|---|
| `npx prisma validate` | valid | valid **[run]** |
| `npx prisma generate` | OK | OK **[run]** |
| `npm run lint` (= `tsc --noEmit`; the repo has no ESLint) | 0 errors | 0 errors **[run]** |
| `npm test` | 1,066 pass / **6 fail** / 1,072 | **1,072 pass / 0 fail** **[run]** |
| `npm run build` (dummy `DATABASE_URL`, as CI) | pass | pass **[run]** |
| Tests against PostgreSQL | none exist | none exist |
| Browser tests | none exist | none exist |

Note: `npx prisma format --check` reports the schema is not in Prisma's canonical formatting (cosmetic; left alone — reformatting would touch ~900 lines for no behaviour change).

## 2. The six Windows test failures — causes and fixes

| Test | Cause | Fix |
|---|---|---|
| `login-security` forgot password and `doc-template` migration/schema (both read source files as text) | Git `core.autocrlf=true` checked files out with CRLF; tests match `\n` | `.gitattributes`: `* text=auto eol=lf`. The repository was already LF (renormalisation changed no content), so CI is unaffected |
| `submit-button` allow-list | Paths built with `path.join` use `\` on Windows; allow-list keys use `/` | Normalise to `/` in the test |
| `backup-script` ×2 | GNU tar in Git Bash reads `C:\…` as a remote host `C` | Test sets `TAR_OPTIONS=--force-local` on Windows only. `scripts/backup.sh` unchanged |
| `pdf` text render | `pdftotext` on Windows writes in the console code page, mangling `—` | Test passes `-enc UTF-8` (same output on Linux) |

Existing Windows clones need one refresh to pick up LF: `git rm --cached -r . ; git reset --hard` (only on a clean tree).

## 3. Verified architecture **[repo]**

Next.js 14.2.35 App Router · React 18.3 · TypeScript 5.5 · Prisma 5.22 · PostgreSQL 16 · NextAuth 4.24 (JWT 12 h, credentials + Google ticket, optional TOTP, lockout) · zod for validation · 12 runtime dependencies · hand-written CSS with tokens, light/dark.

| Measure | Value |
|---|---|
| Pages / API route handlers | 129 / 16 |
| Server-action files / exported actions | 45 / 146 |
| Prisma models / enums / migrations | 84 / 45 / 60 |
| Test files / tests | 90 / 1,072 (rule-level and source "wiring" tests) |
| `$transaction` in `app/**` vs `lib/**` | 130 vs 7 — workflows live in server actions |
| Notification create sites | 82 in 28 files |
| Audit write sites | 192 |

Workers (in-process, started by `instrumentation.ts`): mail, escalation, meeting sync/reminders, housekeeping (recurring tasks). **All four claim work with guarded `updateMany` or unique idempotency rows** (`lib/notification-email.ts`, `lib/escalation-server.ts`, `lib/meeting-sync-server.ts`, `lib/task-schedules-server.ts`), so a second instance would not double-send; this corrects the earlier plan's caution (§1.7 D4 there).

CI/CD **[repo]**: PRs run typecheck, tests and build. **Every push to `main` builds, publishes `ghcr.io/eakpustak/eakos:{latest,sha}` and deploys to production** — there is no `paths-ignore`, so even a docs-only merge redeploys. Deploy waits for the container health check; `update.sh` (manual path) adds backup + auto-rollback.

## 4. Existing functionality to preserve

Authentication and all its protections; `lib/permissions.ts` catalogue and every record filter (`visibleTaskWhere`, `visibleProjectWhere`, lead, content, document filters); tasks with one accountable owner, comments, events, attachments, mentions, recurring tasks, blockers, reassignment, escalation; handovers with accept/clarify/reject; projects with members, milestones, events; leads/deals with lifecycle, intake rotation, quotations, clients, pipeline insights; leave (types, balances, changes), holidays, checklists, restricted documents, salary/payslips, reviews, equipment; expenses, purchases, vendors, renewals, GST invoices, reminders, templates, PDFs; Hub, Pulse, polls, meetings with Google Meet; approvals queue; notifications + email outbox; audit log; search; CSV export/import; backups, restore, verify-restore.

## 5. Mapped workflows (where the code is)

| Workflow | Entry | Rules | Notes |
|---|---|---|---|
| Task create/status/comment | `app/tasks/actions.ts` | `lib/tasks.ts`, `lib/assignment*.ts`, `lib/blockers.ts`, `lib/reassign.ts` | Statuses `TODO, IN_PROGRESS, BLOCKED, DONE, CANCELLED`; no acknowledgement or review |
| Handover | `app/handovers/actions.ts` | `lib/handovers.ts`, `lib/workflow*.ts` | Accepting a lead handover starts the project |
| Project lifecycle | `app/projects/actions.ts` | `lib/projects.ts`, `lib/workflow-server.ts` | Statuses `PLANNING, ACTIVE, ON_HOLD, COMPLETED, MAINTENANCE, CANCELLED` |
| Lead → deal → won → delivery | `app/leads/actions.ts`, `/deals/[id]` | `lib/leads.ts`, `lib/lead-stages.ts`, `lib/deal-*.ts` | Stages `NEW, CONTACTED, QUALIFIED, PROPOSAL, ON_HOLD, WON, DELIVERY, COMPLETED, LOST, CANCELLED`; `lostReason` exists; no value or feasibility gate |
| Approvals | `app/approvals/page.tsx` | `lib/approvals-server.ts`, `lib/dashboard.ts` | Queues: leave, leave change, expense approve/pay, purchase approve/order; self-approval blocked in each module |
| Notifications | 82 call sites | `lib/notification-*.ts`, `lib/mail*.ts` | Email outbox columns on `Notification` |

## 6. Confirmed defects

| # | Defect | Status |
|---|---|---|
| B1 | Six tests fail on Windows checkouts | **Fixed in this phase** (§2) |
| B2 | `DEPLOY.md` describes Caddy and Ubuntu 22/24; compose has no Caddy; production said to be Nginx on Ubuntu 26.04 | Open — docs fix after production check |
| B3 | `docs/MEMORY.md` header contradicts its later sections | Open — rewrite header in Phase 1 |
| B4 | Name drift "EAK PUSTAK Workspace" vs "EAKOS" | Open — cosmetic |
| B5 | Docs-only merges to `main` redeploy production | Open — propose `paths-ignore: ['docs/**', '*.md']` (needs approval: it changes CI/CD) |

## 7. Unverified functionality

- Everything that touches PostgreSQL: no test in the repo runs a query. `docs/MEMORY.md` §§89–96 **[doc]** record leave balances, login security, GST, reminders, attachments, CSV/import, recurring tasks, timesheets, calendar, reviews, equipment and polls as "migration not applied; not clicked in a browser". Production probably applied them at container start **[prod?]**.
- UI behaviour: no browser test exists; only the sign-in page was checked in a browser **[doc]**.
- Production: health, image, migration status, Nginx headers, TLS, disk/RAM, backups **[prod?]** — checklist in `EAKOS-PLAN.md` §2.

## 8. Assumptions from the earlier audit that could not be confirmed

| Assumption | Status |
|---|---|
| Production uses Nginx on Ubuntu 26.04 | Stated by you; nothing in the repo configures Nginx |
| Production deploy dir `/home/ubuntu/EAKOS` | Workflow default only; may be overridden by a repo variable |
| Production has all 60 migrations | Likely, unproven |
| Security headers reach browsers | Unknown — app sends none; depends on Nginx |
| Single app instance | Compose defines one; workers are claim-safe anyway |
| BookStack exists | Not referenced anywhere in the repo |

## 9. Database risks

1. `Notification` carries 18 nullable foreign keys plus email-outbox columns — do not add Discord columns; use a delivery table.
2. Postgres enum values cannot be dropped, and `ADD VALUE` must ship in its own migration before use.
3. Permissions depend on department **slugs** — rename display names only.
4. 60 hand-written migrations have never been replayed in CI against Postgres — Phase 1 adds that.

## 10. Security risks (detail: `EAKOS-PLAN.md` §14)

No security headers or CSP from the app; MFA optional for privileged users; no per-session revocation; rate limiting only on sign-in, password reset and enquiry. GitHub reports **37 Dependabot alerts on `main` (4 critical, 13 high)** — not yet triaged; recommended as the first Phase 1 item.

## 11. Recommended implementation order

1. **Phase 1a — dependency alerts:** triage the 37 Dependabot alerts; upgrade within Next 14 / Prisma 5 where possible; run the full suite and build.
2. **Phase 1b — Postgres test harness:** CI `postgres:16` service, replay all migrations from empty, first DB-backed tests for tasks.
3. **Phase 1c — services for tasks:** extract `lib/services/{actor,errors,notifications,tasks}.ts` with no behaviour change; regression tests.
4. **Phase 1d — headers and MFA:** app-level security headers, CSP report-only, MFA for privileged roles (needs D-2 roles defined).
5. **Phase 1e — roles and grants:** M1 + permission equivalence test; switch only after you approve every diff.
6. Then Phase 3 tasks workflow, Phase 5 outbox + Discord — Discord depends on 1b, 1c and the delivery table.

Exit condition for Phase 0: met — baseline verified and recorded, no functionality removed, full suite green on Windows. Linux is expected to stay green (the repository content is byte-identical) and is confirmed when CI runs on the pull request.
