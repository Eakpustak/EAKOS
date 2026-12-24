# EAKOS — Implementation Progress

One entry per piece of work under the Master Implementation Directive. "Done" means its exit criteria hold, not that code was written. Report and decisions: `IMPLEMENTATION_BASELINE.md` Part A. Older history: `MEMORY.md`, `UI-UX-AUDIT.md`.

## Phase 0 — Baseline and reliability: IN PROGRESS

| Exit criterion | State |
|---|---|
| Repository verified, report written | Done |
| Windows test failures fixed | Done in PR #32 (line endings and paths) |
| Migration state verified | From empty: done, in CI. On production: inferred only. On a restored production copy: **not done** |
| PostgreSQL integration tests | PR #43 |
| Production checks documented | Done (`EAKOS-PLAN.md` §2); **not run**, needs authorisation |
| Backup and restore reviewed | Scripts and tests read; a restore drill has **not** been run |

### PostgreSQL tests (PR #43)
- **Files:** `tests/db/*`, `.github/workflows/test.yml`, `package.json` (`test:db`), docs.
- **Database changes:** none.
- **Tests run:** first CI run 8 of 10. All 60 migrations applied; the two failures were test data that broke a leave check constraint. Corrected; the PR shows the current result.
- **Limits:** cannot run on the dev machine (no Docker access). Nothing covers server actions or pages yet.
- **Rollback:** revert the PR. The app is unaffected.

### Fix: withdraw leave extension (PR #42)
- **Status:** done. Deployed 2026-12-23 as `2df1c8e`; not clicked in production.
- **Cause:** the action stored no note; the check `LeaveChange_reject_chk` requires one. Shipped in #39 without a database test.
- **Files:** `app/leave/actions.ts`, `lib/leave-change.ts`, `app/leave/[id]/page.tsx`, test. **Database changes:** none.
- **Rollback:** revert the PR.

## Phase 1 — Security and service foundation: IN PROGRESS

### Production releases started by a person (PR #44)
- **Status:** merged. The merge ran the tests and started no deploy. Steps: `DEPLOY.md`, "Releasing to production". First used 2026-12-23 for `cb91dd5`.
- **Rollback:** revert the PR.

### Security headers (PR #45)
- **Status:** done. Released 2026-12-23 as `cb91dd5`. Content policy is report-only.
- **Tests:** full suite; sign-in, enquiry, privacy and password-reset opened in Chromium. Signed-in pages not checked.
- **Rollback:** revert the PR.

### Sign out everywhere
- **Status:** done. Released 2026-12-23 as `cb91dd5`; not clicked in production.
- **Files:** `lib/account.ts`, `lib/auth.ts`, `lib/sessions-server.ts`, `app/settings/*`, `app/admin/users/*`, `app/api/google/*`, `app/api/presence/route.ts`.
- **Database changes:** `20270106000000_session_revocation`: one additive, empty column.
- **Tests:** typecheck; full suite 1103 of 1103; `tests/db/sessions.test.ts` passes in CI.
- **Limits:** screens not opened in a browser (they need a database).
- **Rollback:** the previous image runs on the new schema.

### Task service
- **Status:** done (PR #47). Released 2026-12-23 as `1592c89`. No change for users is intended: same rules, same messages.
- **Files:** `lib/services/errors.ts`, `notifications.ts`, `tasks.ts`; `app/tasks/actions.ts` now only reads the form, calls the service and redirects.
- **Database changes:** none.
- **Tests:** `tests/db/task-service.test.ts` (permissions, history, notifications, races) in CI; `tests/services.test.ts` keeps web and Discord code out of services.
- **Limits:** tasks are also created from leads, projects and recurring schedules; those still write directly and move later. Pages not opened in a browser.
- **Rollback:** revert the PR.

### Required two-step sign-in
- **Status:** written, not merged. Switched off until someone sets `TWO_STEP_REQUIRED` on the server.
- **What changes:** the server can require two-step sign-in from administrators (`admins`), or from administrators and department heads (`heads`). Someone it covers can open only Account settings until they have set it up, and cannot turn it off.
- **Files:** `lib/two-step.ts`, `lib/auth.ts`, `app/settings/*`, `docker-compose.yml`, `DEPLOY.md`.
- **Database changes:** none.
- **Tests:** `tests/two-step-required.test.ts`.
- **Limits:** not opened in a browser. Read the steps in `DEPLOY.md` before switching it on.
- **Rollback:** set it to `off`, or the previous image.

## Phase 5 — Discord and notifications: groundwork

### Delivery queue
- **Status:** done (PR #48). Released 2026-12-23 as `1592c89`. The Discord direct messages below use it.
- **Files:** `lib/delivery-policy.ts` (privacy classes, retry rules), `lib/delivery-server.ts` (queue, claim, recover, retry).
- **Database changes:** `20270107000000_notification_delivery`: one new table, no change to existing ones. Email keeps its own outbox.
- **Tests:** `tests/delivery-policy.test.ts`; `tests/db/delivery.test.ts` (two workers, crash recovery, rate limit, people who left) in CI.
- **Limits:** sending is at least once: a crash between sending and recording can repeat a message. Channel messages need a later migration.
- **Rollback:** the previous image ignores the table.

### Discord account linking
- **Status:** done (PR #49). Released 2026-12-23 as `1592c89`. Off until four settings are filled in (`DEPLOY.md`).
- **Files:** `lib/discord-api.ts`, `lib/services/discord-link.ts`, `app/api/discord/link/*`, Account settings, `app/admin/users/actions.ts`, `.env.example`, `docker-compose.yml`.
- **Database changes:** `20270108000000_discord_link`: two new tables.
- **Tests:** `tests/discord-link.test.ts` and `tests/db/discord-link.test.ts`, both with a fake Discord.
- **Limits:** never run against the real Discord; screens not opened in a browser. Administrators cannot yet see or remove links except by removing access.
- **Rollback:** empty the settings, or the previous image, which ignores the tables.

### Discord direct messages
- **Status:** done (PR #50). Released 2026-12-23 as `1592c89`. Off unless `DISCORD_JOB=on` and Discord is set up.
- **Files:** `lib/discord-dm.ts` (queue, send), `lib/discord-worker.ts`, `instrumentation.ts`, a switch in Account settings.
- **Database changes:** `20270109000000_discord_dm`: two columns on `DiscordUserLink`.
- **Tests:** `tests/discord-dm.test.ts`; `tests/db/discord-dm.test.ts` (sent once with two servers, nobody unlinked or gone, no pay or HR detail).
- **Limits:** never run against the real Discord; screens not opened in a browser. Failed messages are visible only in the database: the administrator page comes later.
- **Rollback:** `DISCORD_JOB=off` and restart, or the previous image.

### Discord commands and buttons
- **Status:** written, not merged. Off until `DISCORD_PUBLIC_KEY` is set. Commands are registered from the administrator page.
- **Files:** `lib/discord-interactions.ts` (protocol, repeats, time limit), `lib/discord-commands.ts`, `app/api/discord/interactions/route.ts`, buttons in `lib/discord-dm.ts`.
- **Database changes:** `20270110000000_discord_interactions`: one new table, rows kept for a day.
- **Tests:** `tests/discord-interactions.test.ts` (real signatures), `tests/db/discord-commands.test.ts` (repeats, crash halfway, permissions).
- **Limits:** never run against the real Discord. Approving stays in EAK OS.
- **Rollback:** empty `DISCORD_PUBLIC_KEY` and restart, or the previous image.

### Discord administrator page
- **Status:** written, not merged. `/admin/integrations/discord`: what is switched on, check connection, add or update commands, linked people, messages that failed with "Try again".
- **Files:** `app/admin/integrations/discord/*`, `lib/discord-api.ts` (`discordAdminApi`), `unlinkDiscordFor`, `deliveryOverview`, `lib/nav.ts`.
- **Database changes:** none.
- **Tests:** `tests/discord-link.test.ts`, `tests/db/discord-link.test.ts`.
- **Limits:** no channel messages yet. Page not opened in a browser.
- **Rollback:** revert the PR.

### Work updates and `/report`
- **Status:** written, not merged.
- **What changes:** anyone can write one short update a day on `/updates` or with `/report` in Discord: what got done, what is next, what is in the way. It can be changed until the day ends. It is voluntary: nobody is reminded, and nothing lists who did not write one.
- **Access:** the author and the heads of their departments, like timesheets.
- **Files:** `lib/work-updates.ts`, `lib/services/updates.ts`, `app/updates/*`, `lib/discord-commands.ts`.
- **Database changes:** `20270120000000_work_updates`: one new table.
- **Tests:** `tests/work-updates.test.ts`, `tests/db/work-updates.test.ts`.
- **Limits:** not opened in a browser and not tried with the real Discord. The commands must be registered again on the Discord administrator page for `/report` to appear.
- **Rollback:** previous image; the table is ignored.

## Phase 3 — Operational accountability: IN PROGRESS

### Task acknowledgement (PR #41)
- **Status:** written, not merged. Whoever is given a task confirms they have seen it; old tasks are not asked about.
- **Files:** `lib/task-ack.ts`, `lib/services/tasks.ts`, `app/tasks/*`, leads, projects and recurring tasks, `lib/my-work*.ts`, `lib/task-ui.tsx`.
- **Database changes:** `20270105000000_task_acknowledge` (two additive columns).
- **Tests:** `tests/task-ack.test.ts`; `tests/db/task-service.test.ts` in CI.
- **Limits:** screens not opened in a browser.
- **Rollback:** the previous image runs on the new schema.

### Task review and reasons for cancelling
- **Status:** written, not merged.
- **What changes:** the creator or a head of the department can ask for a review. The owner then sends the task with a note (what is finished, where to see it), and it is done only when the reviewer approves. Cancelling a task needs a reason. Tasks without a reviewer work as before.
- **Files:** `lib/task-review.ts`, `lib/services/tasks.ts`, `app/tasks/*`, My Work, offboarding. Every list of open task statuses now comes from `lib/tasks.ts`.
- **Database changes:** `20270111000000_task_status_in_review` (one new status), `20270112000000_task_review` (`Task.reviewerId` and two checks: never the owner, and never in review without a reviewer).
- **Tests:** `tests/task-review.test.ts`, `tests/db/task-review.test.ts`.
- **Limits:** the page has not been opened in a browser. Not built: Backlog (every task has an owner today, so it needs a meaning first) and collaborators.
- **Rollback:** older images do not know the new status. First run `UPDATE "Task" SET "status" = 'IN_PROGRESS' WHERE "status" = 'IN_REVIEW';`, then start the previous image.

### One way to make a task, and a schema check
- **Status:** written, not merged.
- **What changes:** tasks from leads, projects and recurring schedules are made by `insertTask` in `lib/services/tasks.ts`, like all others. When someone leaves, the new owner of their tasks is told and asked to confirm. Seven foreign keys in `schema.prisma` now say what the database already does (`Restrict`).
- **Database changes:** none.
- **Tests:** `tests/db/task-sources.test.ts`; `tests/db/schema-drift.test.ts` fails if the migrations and the schema differ.
- **Limits:** who may create a lead or project task is still decided in those modules.
- **Rollback:** revert the PR.

### "I have read this" for hub items
- **Status:** written, not merged.
- **What changes:** whoever may publish a hub item can ask its audience to confirm they read it. People see it in My Work and confirm on the page. The publisher sees how many confirmed and who has not. A small correction does not ask again; "Ask again" does.
- **Files:** `lib/content-ack.ts`, `lib/services/content.ts`, `app/hub/*`, My Work.
- **Database changes:** `20270113000000_content_acknowledgement`: one column on `ContentItem`, one new table.
- **Tests:** `tests/content-ack.test.ts`, `tests/db/content-ack.test.ts`.
- **Limits:** the page has not been opened in a browser. No reminder is sent to people who do not confirm.
- **Rollback:** previous image; the column and table are unused by it.

### Decision register
- **Status:** written, not merged.
- **What changes:** `/decisions`: what was decided, by whom, when and why. Each one is for the whole company, a department or a project, and only those people read it. Decisions cannot be edited or deleted; a new one replaces an old one. A completed meeting links to "Record a decision".
- **Files:** `lib/decisions.ts`, `lib/services/decisions.ts`, `app/decisions/*`, `lib/nav.ts`.
- **Database changes:** `20270114000000_decision_register`: one new table.
- **Tests:** `tests/decisions.test.ts`, `tests/db/decisions.test.ts`.
- **Limits:** pages have not been opened in a browser. Nobody is notified. (Shown on the project page and in search since the entry "Decisions on the project page and in search".)
- **Rollback:** previous image; the table is unused by it.

### Project health, risks and deliverables
- **Status:** written, not merged.
- **What changes:** on a project, the manager says how it is going (on track, at risk, off track) and why. Anyone on the project can raise a risk; its owner or a manager closes it with an outcome. Deliverables are planned, delivered, then accepted, recording who accepted and how. A project with deliverables is completed only when each is accepted or dropped.
- **Files:** `lib/project-delivery.ts`, `lib/services/project-delivery.ts`, `lib/project-delivery-ui.tsx`, `app/projects/*`.
- **Database changes:** `20270115000000_project_delivery`: three columns on `Project`, two new tables.
- **Tests:** `tests/project-delivery.test.ts`, `tests/db/project-delivery.test.ts`.
- **Limits:** the page has not been opened in a browser. Risks owned by someone who leaves stay with them until a manager closes them.
- **Rollback:** previous image; it does not use the new columns or tables.

### Feasibility checks on deals
- **Status:** written, not merged.
- **What changes:** from Qualified until it is handed over, Sales can ask Operations or Engineering whether a deal can be delivered. The head of that department answers on `/feasibility`. An unanswered or negative check stops the delivery handover. The person who asked can never answer.
- **Privacy:** Operations and Engineering see only the text Sales wrote for them, not the deal, client or price.
- **Files:** `lib/feasibility.ts`, `lib/services/feasibility.ts`, `app/feasibility/*`, the deal page's Delivery tab, `app/handovers/actions.ts`.
- **Database changes:** `20270116000000_feasibility_checks`: one new table.
- **Tests:** `tests/feasibility.test.ts`, `tests/db/feasibility.test.ts`.
- **Limits:** not opened in a browser. A handover already sent is not affected by a later answer.
- **Rollback:** previous image; the table is ignored, and handovers are no longer stopped.
- **Decided 2026-12-24:** every deal needs a yes from Operations or Engineering before it is handed over. This also applies to deals already won but not handed over. A team without a department head cannot be asked.

### CRM stages and deal forecast
- **Status:** written, not merged.
- **What changes:** three optional stages, Researching, Meeting and Negotiation. The shorter path (New, Contacted, Qualified, Proposal, Won) still works. A quotation can be made and accepted in Meeting and Negotiation too. The deal's owner or the Sales head can record an expected value, currency and close date until the deal is won. The leads list shows the total per currency.
- **Privacy:** only people who can open the lead see the amount. The management pipeline summary stays counts only, and the audit log has no amount.
- **Files:** `lib/lead-stages.ts`, `lib/workflow.ts`, `lib/deal-forecast.ts`, `lib/services/deals.ts`, the deal and leads pages.
- **Database changes:** `20270117000000_lead_stages_added` (three enum values), `20270117000001_lead_forecast` (three columns on `Lead`).
- **Tests:** `tests/deal-forecast.test.ts`, `tests/db/deal-forecast.test.ts`, and the existing pipeline tests extended.
- **Limits:** not opened in a browser. The value is an estimate and is not linked to quotations.
- **Rollback:** the previous image cannot read the new stages, so move those leads first:
  `UPDATE "Lead" SET "stage" = CASE "stage" WHEN 'RESEARCHING' THEN 'NEW' WHEN 'MEETING' THEN 'QUALIFIED' ELSE 'PROPOSAL' END::"LeadStage" WHERE "stage" IN ('RESEARCHING', 'MEETING', 'NEGOTIATION');`
  and the same for `"heldFromStage"`.

### Requests for approval
- **Status:** written, not merged.
- **What changes:** anyone can ask for approval on `/requests` (hiring, access, a change to a project, discount, deployment, new vendor, or something else). They name one to three department heads, who decide in order. One rejection ends the request and needs a reason. The person who asked can withdraw it. Waiting requests also appear on `/approvals`, My Work and in the `/approval` Discord count.
- **Unchanged:** leave, expenses and purchases keep their own tables, rules and pages.
- **Self-approval:** refused by the service and by the database, whatever the person's role.
- **Privacy:** only the person who asked and the named approvers can read a request. For a change to a project, its members see the title and the result.
- **Files:** `lib/approval-requests.ts`, `lib/services/approvals.ts`, `app/requests/*`, `app/approvals/page.tsx`, `lib/dashboard.ts`, `lib/approvals-server.ts`.
- **Database changes:** `20270118000000_approval_requests`: two new tables.
- **Tests:** `tests/approval-requests.test.ts`, `tests/db/approval-requests.test.ts`.
- **Limits:** not opened in a browser. An approval is a recorded decision; nothing is carried out automatically. If an approver leaves, the request has to be withdrawn and sent again.
- **Rollback:** previous image; the tables are ignored.
- **Decision needed:** who must approve which kind of request? Until that is decided, the person who asks chooses the approvers.

### Smaller tasks, waiting tasks and due-date history
- **Status:** written, not merged.
- **What changes:** an open task can be split into smaller tasks, one level deep. It is finished, cancelled or approved only after they are. A task can be marked as waiting for others; its owner is told when the last one ends. Each change of due date is kept with both dates.
- **Access:** unchanged. A link gives nobody access to the other task, and its title is hidden from people who cannot open it.
- **Files:** `lib/task-links.ts`, `lib/services/task-links.ts`, `lib/services/tasks.ts`, `lib/task-links-ui.tsx`, `app/tasks/*`.
- **Database changes:** `20270119000000_task_structure`: one column on `Task`, one new table.
- **Tests:** `tests/task-links.test.ts`, `tests/db/task-links.test.ts`.
- **Limits:** not opened in a browser. A smaller task does not copy the project or deal of the larger one. Waiting is information, not a lock.
- **Rollback:** previous image; it ignores the links.
- **Decision needed:** helpers on a task. They would let more people open it, so it has to be agreed what a helper may do (suggested: read, comment, attach files and log time, but not change the status, owner or dates).

### Decisions on the project page and in search
- **Status:** written, not merged.
- **What changes:** a project page lists the latest decisions that still hold for that project, with a link to record one for people who manage it. Search has a Decisions group (title and decision text).
- **Access:** both use `visibleDecisionWhere`, the register's own filter.
- **Files:** `lib/project-decisions-ui.tsx`, `lib/search.ts`, `lib/search-data.ts`, `app/projects/[id]/page.tsx`, `app/decisions/new/page.tsx`.
- **Database changes:** none.
- **Tests:** `tests/search.test.ts`, `tests/db/decisions.test.ts`.
- **Limits:** not opened in a browser.
- **Rollback:** previous image.

### Task start date
- **Status:** written, not merged.
- **What changes:** a task can have a start date, set when it is made or edited by its creator. It cannot be after the due date. Changes appear in the task's history. It is a plan, not a lock: work may begin earlier.
- **Files:** `lib/services/tasks.ts`, `app/tasks/new/page.tsx`, `app/tasks/[id]/page.tsx`, `app/tasks/actions.ts`.
- **Database changes:** `20270121000000_task_start_date`: one optional column. Existing tasks have none.
- **Tests:** `tests/db/task-links.test.ts`.
- **Limits:** not opened in a browser. Not on `/task` in Discord, recurring tasks or the task list.
- **Rollback:** previous image; the column is ignored.

### Task helpers
- **Status:** written, not merged.
- **What changes:** the creator of a task or the head of its department can add up to 10 helpers from that department. A helper can open the task, comment, attach files and log time. They cannot change its status, owner, reviewer or dates. Helpers find these tasks under Tasks, Helping, and can take themselves off.
- **Access:** `canAccessTask` is unchanged, so anything not opened to helpers on purpose refuses them. Leaving the department ends the access.
- **Files:** `lib/task-helpers.ts`, `lib/services/task-helpers.ts`, `lib/task-helpers-ui.tsx`, `app/tasks/helper-actions.ts`.
- **Database changes:** `20270122000000_task_helpers`: one new table.
- **Tests:** `tests/db/task-helpers.test.ts`.
- **Limits:** not opened in a browser. A task without a department cannot have helpers. Helpers are not told about every comment, only when mentioned.
- **Rollback:** previous image; the table is ignored and helpers lose access.

### Company overview for founders and advisors
- **Status:** written, not merged. Nobody has access until an administrator gives it.
- **What changes:** a read-only page, `/company`, with open work per department (numbers only), projects in progress and open deals. Administrators give access on `/admin/company-access`, never to themselves.
- **Founders** see all three areas, including client names and expected values. **Advisors** see only the areas chosen for them, always have an end date, never see client names or deal values, and each visit is recorded.
- **Not shown to either:** salaries, HR files, expenses, invoices, task titles.
- **Access:** no existing rule changed. A founder still cannot open a task, project or deal they are not part of. Access is read on every request and ends when someone is offboarded.
- **Files:** `lib/company-access.ts`, `lib/services/company-access.ts`, `lib/company-view-server.ts`, `app/company`, `app/admin/company-access`.
- **Database changes:** `20270123000000_company_access`: one new table.
- **Tests:** `tests/company-access.test.ts`, `tests/db/company-access.test.ts`.
- **Limits:** not opened in a browser. An advisor needs an account, and an account without a department still opens what every employee can, such as the directory and the hub.
- **Rollback:** previous image; the table is ignored and the page is gone.

## Parked

Nothing is parked. The Next 15 / React 19 / zod 4 upgrade is on branch `upgrade/next-15-security`: written, not merged, and it needs a click through every area in a browser before a release. No migration; roll back with the previous image.

## Waiting for a decision

See `IMPLEMENTATION_BASELINE.md` A8 for the first list. Added since:

| Question | How it works until then |
|---|---|
| Who must approve which kind of request? | The person asking chooses from the department heads |
| May browser tests be added to the checks? They change a workflow file | Screens are checked by hand |
