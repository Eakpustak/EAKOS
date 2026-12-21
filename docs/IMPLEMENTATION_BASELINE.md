# EAKOS — Implementation Baseline (Phase 0)

- Date: 2026-12-21
- Branch: `docs/eakos-redesign-plan`, based on `main` at `e6de455` (unchanged on origin when checked).
- Companion: `docs/EAKOS-PLAN.md` holds the architecture, migrations, permission matrix, Discord design and decision register. This file records **what is verified today** and the order of work.
- Scope of change in Phase 0: repository line-ending configuration and three test files. **No application code, schema, migration, configuration or deployment changed.**

Evidence tags: **[run]** command run here · **[repo]** read in code · **[doc]** project docs only · **[prod?]** production, not inspected.

---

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
