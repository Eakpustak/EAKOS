# EAKOS V3 — Implementation Phases
## EAK PUSTAK Workspace

Read `docs/V3.md` first. Each phase ships on its own, leaves the app usable, and must pass its gate before the next starts. Follow the repo's existing pattern: pure rules in `lib/*.ts`, server actions in `app/**/actions.ts` that call them and write inside `db.$transaction`, one `tsx --test` file per rule set in `tests/`, a Prisma migration per schema change, and `docs/MEMORY.md` updated after every slice.

Sizes are relative: S = hours, M = a day or two, L = several days.

## Before Phase 1: verify the baseline

NOTHING in this repo is recorded as run against a live database (see `docs/MEMORY.md`). Before changing workflow code:

1. `npm run lint`, `npm test`, `npm run build` all pass.
2. Apply all migrations to a scratch Postgres (`docker-compose.yml`) and click through lead → handover → project → quotation → invoice once, noting anything that already fails.
3. Record the result in `docs/MEMORY.md`. Fix existing breakage first or list it as known.

## Phase 1 — Workflow foundation

Goal: the records are linked and transitions are enforced centrally. No new screens yet.

### Slice 1.1 — Link the records (S–M)

- Migration `…_v3_deal_links`: `Lead.clientId`, `Quotation.leadId`, `SalesInvoice.leadId`, `SalesInvoice.projectId`, all nullable, indexed, `onDelete: SetNull`.
- Update `prisma/schema.prisma` relations (`Client.leads`, `Lead.quotations`, `Lead.invoices`, `Project.invoices`).
- Quotation form (`app/quotations/new`, `lib/quotation-ui.tsx`): accept `?leadId=`; prefill client from the lead and set `leadId` on save. If the lead has no `clientId`, create or match a Client by `nameKey` (the existing unique key) in the same transaction and store it on the lead.
- Sales invoice form: accept `?leadId=`/`?projectId=`; when created from an accepted quotation, copy `leadId` from it.
- Do not backfill old rows automatically. Optionally add a Sales-head tool to link an old quotation to a lead by hand.
- Tests: `tests/deal-links.test.ts` for prefill and client-matching rules.

### Slice 1.2 — Lifecycle stages (M)

- Separate migration adding `LeadStage` values `DELIVERY`, `COMPLETED`, `ON_HOLD`, `CANCELLED`, plus `heldFromStage` and `closeReason`. Postgres enum additions need their own migration file; copy the approach of `20261217000000_project_status_values`.
- Extend the CHECK constraint so LOST, CANCELLED and ON_HOLD all require a reason.
- `lib/leads.ts`: extend `LEAD_STAGES`, `STAGE_LABEL`, `OPEN_STAGES`, `allowedNextStages`, `decideStage`. DELIVERY and COMPLETED are **system-set only**: the manual stage form must not offer them.
- `lib/pipeline.ts`: `winRatePercent` and stage breakdown must count WON, DELIVERY and COMPLETED as won (D10). Check every place that tests `stage === "WON"` (`grep -rn '"WON"' app lib`).
- Tighten `HANDOVER_STAGES` to WON if D9 is accepted; update `tests/lead-handovers.test.ts`.
- Tests: extend `tests/leads.test.ts` and `tests/pipeline.test.ts`.

### Slice 1.3 — Central workflow service (M–L)

- New `lib/workflow.ts`, pure and database-free, in the style of `decide()` in `lib/handovers.ts`:
  - `type Transition = { id, from: stage[], allowedBy(viewer, ctx), precondition(ctx), effects(ctx) }`
  - `decideTransition(id, viewer, ctx): { ok: true, effects } | { ok: false, code, message }`
  - `effects` is a description (stage change, events to write, notifications to send, records to create); it does not touch the database.
- New `lib/workflow-server.ts`: `applyEffects(tx, effects)` writes them inside the caller's transaction. Actions stay thin: load → `decideTransition` → `db.$transaction(applyEffects)`.
- Move the existing stage rules out of `decideStage` into the table, keeping its tests green, then add the rows from `docs/V3.md` §4.2.
- Tests: `tests/workflow.test.ts`: for every transition, the allowed actor in the right state succeeds; wrong actor, wrong state and missing reason are each rejected.

### Slice 1.4 — Accept creates the project (M)

- Extract the transaction body of `createProject` (`app/projects/actions.ts`) into `createProjectFromHandover(tx, handover, actor)` in `lib/workflow-server.ts`.
- In `actOnHandover` (`app/handovers/actions.ts`), when `act === "accept"` and `h.leadId` is set, call it **inside the existing transaction**, after the conditional `updateMany` succeeds. Same transaction also: set the lead to DELIVERY, add the lead timeline note, write project, handover and audit events, and queue the Sales notification.
- Idempotency: keep the unique `Project.handoverId`; if `P2002` fires, treat the project as already created and show it.
- Keep `/projects/new?handoverId=` working for handovers without a lead.
- The project owner defaults to the receiver; let the receiver pick another active member of the delivering department on the accept screen (optional field).
- Tests: accept as receiver creates exactly one project; a second accept is rejected; sender cannot accept; wrong-department user cannot accept.

### Slice 1.5 — Project completion and invoice hooks (S–M)

- `changeProjectStatus`: on COMPLETED, if the project came from a lead, move the lead to COMPLETED and notify Finance (use the Finance department head and members with invoice permission).
- Invoice created or issued with a `leadId`: no stage change; the deal's derived financial status updates on read.
- `lib/deal-finance.ts`: `financialStatus(invoices)` → none, invoiced, partially paid, paid. Pure, tested.

### Gate for Phase 1

An end-to-end test of the journey, plus all unit tests green:

`Enquiry → Qualification → Quotation → Acceptance → Handover → Project → Invoice → Closure`

Run it two ways: pure-logic test through `lib/workflow.ts` (fits the current `npm test`), and a scripted run against the scratch Postgres (`scripts/journey-smoke.mjs`). This will be the first database-backed check in the repo, so keep it a script rather than part of `npm test`. No record is created by hand between steps. Do not start Phase 2 until this passes.

Risks
- Enum migrations cannot run inside a transaction on older Postgres; keep them separate.
- Any code that assumes stages end at WON or LOST (pipeline totals, lists, home widgets, search) must be found and updated.
- Notification volume: reuse the existing types; do not add a notification per event.

## Phase 2 — Deal workspace

Goal: one page per deal. Display and act on existing records; do not copy module logic.

### Slice 2.1 — Timeline reader (M)

- `lib/deal-timeline.ts`: merge `LeadInteraction`, `HandoverEvent`, `ProjectEvent`, `QuotationEvent`, `SalesInvoiceEvent` for one lead into `{ at, kind, actor, title, detail, href, source }`, newest first. Reach handover and project events through `Handover.leadId`; quotation and invoice events through the new `leadId`.
- Filter each source by its own permission (`docs/V3.md` §6). Pure formatting is tested; the query function is a thin wrapper.
- Check indexes on each event table's `(parentId, createdAt)`; add any missing.

### Slice 2.2 — Deal page (M–L)

- Route `/deals/[id]`; redirect `/leads/[id]` to it. Keep existing lead actions working.
- Header: name, deal number, stage chip, Sales owner, delivery owner, next action.
- Stage bar: Lead, Quote, Handover, Project, Invoice, each showing done, current or locked.
- Tabs: Overview, Timeline, Scope and Documents, Delivery, Financials, Activity. Each tab embeds existing components (quotation card, handover card, project summary, invoice list).
- `canAccessDeal(user, deal)` in `lib/leads.ts` or `lib/workflow.ts` (union of lead, handover, project and invoice access).
- Every screen handles loading, empty, error and unauthorized (RULES §4); add `loading.tsx` and `error.tsx` as other routes do.

### Slice 2.3 — Next-action banner (S–M)

- `nextAction(deal)` in `lib/workflow.ts`, returning `{ owner, label, href, waitingSince }`: e.g. "Tech lead: accept delivery request, waiting 2 days", "Finance: raise invoice".
- One rule per state; unit-tested.

Gate: open any V2-created lead and any new one; both render without error and show the right next action. A Technology receiver and a Finance user each see only what their permissions allow.

## Phase 3 — My Workspace

Goal: users start from what needs them.

### Slice 3.1 — My Work aggregator (M)

- `lib/my-work.ts`: returns `{ key, kind, title, detail, href, dueAt, overdue }[]` for the viewer, from: handovers awaiting me, clarification answered, follow-ups due or overdue (`followUpState`), tasks assigned to me, approvals waiting (expenses, leave, purchases), quotes expiring, invoices overdue, incidents assigned. The existing `Reminder` type in `lib/notification-center.ts` is the model.
- Each item links to the record **and** the action. Sorted: overdue, due today, then newest.

### Slice 3.2 — Role-aware home (M)

- `app/page.tsx`: lead with My Work, then a role block (Sales: my deals and follow-ups; Sales head: team pipeline and stalled deals; Tech lead: incoming handovers; Tech member: tasks and blockers; Finance: invoices ready and overdue; Management: overview).
- Keep `scripts/check-home.mjs` and `tests/home-page.test.ts` passing; `npm run build` runs the former.

### Slice 3.3 — Sidebar and search (S–M)

- Regroup navigation by journey: Deals, Delivery, Money, People, Admin. Find the nav list in the shell component (search for where `/handovers` and `/quotations` links are declared). Keep permission-aware hiding.
- Extend global search (`app/search`, `lib/lead-search.ts`) so a deal is found by client, deal number, project name or invoice number, filtered by access.

Gate: for each role, a test user sees every pending action on Home and none they cannot access. No dead links.

## Phase 4 — Automation and accountability

Goal: stalled work becomes visible and escalates.

### Slice 4.1 — SLA settings (S–M)

- Store thresholds in `AppSetting`: handover acknowledgement hours (already `ackWindowHours()`), days a deal may sit in a stage, days an accepted handover may wait for a project update. Page for the Sales head and Technology head at `/time-limits` (built outside `app/admin`, which is Administrator-only; see MEMORY section 78).
- `lib/sla.ts`: pure `isStalled(deal, now, settings)`; tested with fixed dates.

### Slice 4.2 — Escalation job (M)

- Background check alongside the existing `lib/mail-worker.ts` / `instrumentation.ts` pattern: finds stalled items, notifies the owner first, then the head after a second threshold. One notification per item per threshold (idempotency key), never repeated every run.
- Notifications link to the record and say what is overdue and since when.

### Slice 4.3 — Blockers (S–M)

- Reuse task `BLOCKED` with a required reason; add a project-level blocker note via `ProjectEvent`. Show blockers on the deal's Delivery tab and in the Sales owner's My Work.

### Slice 4.4 — Reassignment (M)

- Reassign lead owner (exists), handover receiver while PENDING, project owner. Each writes an ownership event and notifies old and new owner; history is preserved.
- Hook into the offboarding flow (`lib/offboarding-server.ts`) so a departing person's open deals, handovers and projects are listed for reassignment before access is removed.

Gate: with thresholds set to minutes in a test setup, a stalled handover produces exactly one owner notification and one head escalation.

## Phase 5 — External intake and insight

Goal: enquiries arrive on their own; management sees how the funnel performs.

### Slice 5.1 — Public enquiry form (M–L)

- Public route `/enquiry` (allow it in `middleware.ts`). Fields: name, organisation, email, phone, message. Server action creates a Lead with source "Website".
- `Lead.createdById` is required: create a system user "Website enquiries" (inactive for login) to own the creation, and assign the real owner by rule.
- Protection: honeypot field, minimum fill time, per-IP and per-email rate limit stored in the database (the app may run on one container, but do not rely on memory), request size limit, server-side validation with `zod`. Consider a CAPTCHA only if abuse appears.
- Confirmation page; no data echoed back. Nothing in the URL.

### Slice 5.2 — Assignment rules (S–M)

- Round-robin across active Sales members, pointer in `AppSetting`; Sales head can pause a member or fix an owner for a source. Falls back to the Sales head if nobody is eligible.

### Slice 5.3 — Management view (M)

- Read-only overview: deals by stage, stalled deals, conversion by source, enquiry-to-project time. No fabricated numbers; empty states say "no data yet". Does not grant access to underlying records.

Gate: a submitted test enquiry appears for the assigned owner within the notification flow; 50 rapid submissions from one address are throttled; a honeypot hit creates nothing.

## After each slice

- `npm run lint && npm test` pass.
- New migration applies cleanly on a copy of the production-shaped database.
- `docs/MEMORY.md` updated: what changed, what was verified, what was not.
- Check one V2-created record of each kind still opens.

## Suggested order of work

1.1 → 1.2 → 1.3 → 1.4 → 1.5 → Gate 1 → 2.1 → 2.2 → 2.3 → 3.1 → 3.2 → 3.3 → 4.x → 5.x.

If time is short, stop after Phase 2 or 3: Phase 1 plus the deal page removes most of the "not seamless" pain. Phases 4 and 5 add accountability and intake on top of a foundation that already works.
