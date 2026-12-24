# UI / UX and Workflow Audit — Fix Plan

- **Date:** 2026-11-29
- **Scope:** every shared UI component (`lib/*.tsx`), `app/globals.css`, the app shell and navigation, the home page, forms and lists across the 109 pages, CI/CD (`.github/workflows/*`, `Dockerfile`, `docker-compose.yml`), and the business workflows in `docs/WORKFLOWS.md`.
- **Method:** I read the code by hand and ran greps across the repo. I checked against `docs/DESIGN.md` (the design system the project already chose), WCAG 2.2 AA, the *ui-ux-pro-max* rule set (accessibility, touch, layout, forms, navigation) and the *vercel-react-best-practices* rules (data-fetching waterfalls, bundles).
- **Status:** Phases 0–5 are merged into `main`. Phase 6 is on `ui-ux-phase-6`, and Phase 6b is on `ui-ux-phase-6b`, stacked on it (see *§12 Progress log*). The later phases are still plans.

> **Design direction: keep it, refine it.** `docs/DESIGN.md` already has a sound set of tokens. They are semantic, checked for AA contrast in both themes, and use Manrope with Inter. Most of the problems below are about how consistently the system is applied, how pages are put together, and performance. The visual identity is not the problem. **I do not recommend a re-skin.** The plan tightens what exists.

---

## 0. Summary

| Area | Critical | High | Medium | Low |
|---|---|---|---|---|
| Accessibility | 1 | 4 | 3 | 1 |
| Touch / mobile | 1 | 2 | 1 | – |
| Performance (perceived UX) | 1 | 2 | 1 | – |
| Navigation / IA | – | 3 | 2 | – |
| Forms and feedback | – | 3 | 2 | – |
| Consistency / design system | – | 1 | 3 | 2 |
| CI/CD workflows | 2 | 3 | 2 | – |
| Business workflow UX | – | 3 | 3 | – |

IDs are used below so we can approve or skip items one at a time (for example "do P1, skip N4").

---

## 1. Performance that users feel

### P1 — The Shell runs 10 sequential DB queries on every page · **Critical**
`lib/shell.tsx:22-37`. `Shell` wraps 101 pages. It `await`s `notification.count`, `handover.count`, `caseItem.count`, `serviceRequest.count`, `renewal.findMany`, `incident.count`, `pulseUpdate.count`, `employeeDocument.count`, `salaryRevision.count` and `meeting.count` **one after another**. Every page navigation pays about 10 round-trips before any HTML is sent.
**Fix:** run them all in one `Promise.all`, as `app/page.tsx` already does. Wrap them in React `cache()` so a page that needs the same count (the home page needs `unread`) reuses it. Expected gain is roughly 5–10× less shell latency.

### P2 — The home page loads in a waterfall and fetches some data twice · **High**
`app/page.tsx:41-108`. There are 5 sequential `await` rounds (myWork/home → counts → queues → widgets → pulse → admin → overdueByDept), plus the Shell's 10. `notification.count(unread)` runs in both the Shell and the page.
**Fix:**
- Combine the rounds into one or two `Promise.all` groups.
- Move the slow, low-priority sections (Pulse, Company, Holidays, Recent activity, Admin workload) into async server components inside `<Suspense>` with skeleton fallbacks. The header and "My work" then stream first.

### P3 — No streaming anywhere · **High**
`<Suspense>` is used in 0 pages, and 118 files are `force-dynamic`. Every page blocks until its slowest query finishes. `loading.tsx` covers the route change, but not partial content.
**Fix:** use `<Suspense>` for secondary panels on the heavy pages: home, `deals/[id]` (530 lines), `pipeline`, `hr`, `department`.

### P4 — 19 routes have no `loading.tsx` and/or `error.tsx` · ~~Medium~~ **No change needed**
> *Corrected during Phase 2:* routes without their own files inherit `app/loading.tsx` and `app/error.tsx`, which are byte-identical to the per-route copies. The user sees no difference, so no files were added.

Missing: `apps, clients, department, directory, documents, document-templates, meetings, notifications, presence, pulse, quotations, releases, salary, sales-invoices, search, status, time-limits` (and `login` and `privacy`, which is fine for those two). These pages fall back to the root skeleton and error screen, so the layout jumps.
**Fix:** add the standard pair, copied from `app/tasks/loading.tsx` and `error.tsx`.

---

## 2. Accessibility (WCAG 2.2 AA)

### A1 — Form inputs are 14.5 px, so iOS Safari zooms in on every field · **Critical (mobile)**
`app/globals.css`: `body { font: 14.5px/1.55 }` and `input, select, textarea { font: inherit }`. iOS zooms the page whenever a focused field's font is below 16 px. Every form is affected (289 `<Field>` uses).
**Fix:** `@media (max-width: 52rem) { input, select, textarea { font-size: 16px; } }`. Desktop density stays the same.

### A2 — Field hints and errors are not linked to their inputs · **High**
`lib/ui.tsx:89-99`. `Field` renders `<span id="{id}-hint">`, but the child `<input>` never gets `aria-describedby`. Only 4 files use `aria-describedby` and 5 use `aria-invalid`. Screen-reader users never hear the hint or the error.
**Fix:**
- `Field` takes an `error?: string` prop.
- It renders `<p id="{id}-err" role="alert">` under the field.
- It clones the child (or exposes a `describedBy` helper) to set `aria-describedby` and `aria-invalid`.

### A3 — Errors appear only at the top of the page · **High**
Every server action uses `back(path, "error", msg)` (see `app/tasks/actions.ts:13`). It redirects with `?error=…`, and `<Flash>` shows the message above the form. On a long form the user does not see which field failed (ui-ux-pro-max: *error near field*).
**Fix:** return `{ fieldErrors }` through `useFormState` (as `app/enquiry/enquiry-form.tsx` already does) and show them through the new `Field error` prop. Keep `Flash` for errors that apply to the whole form. Roll it out gradually: Tasks → Leads → Leave → Expenses → Purchases first.

### A4 — The mobile drawer does not move or trap focus · **High**
`lib/shell-client.tsx:58-94`. When the drawer opens, focus stays on the hamburger, and Tab moves into the hidden `<main>` behind the scrim.
**Fix:**
- On open, focus the first nav link.
- Set `inert` on `.content-col` while the drawer is open.
- Escape already returns focus to the toggle; keep that.

### A5 — The disabled Pager buttons are dimmed twice · **High**
`lib/list-ui.tsx:41-43`. The inline `style={{opacity:.5}}` combines with `.btn[aria-disabled="true"] { opacity:.55 }`, giving about 0.27 effective opacity. That fails 3:1 non-text contrast and is hard to read.
**Fix:** remove the inline style and rely on the CSS rule.

### A6 — Toasts may not be announced · **Medium**
`lib/toast.tsx`. The `role="status"` node mounts already containing its text. Many screen readers announce live-region *changes* only.
**Fix:** render an empty, persistent `.toasts[aria-live=polite]` region in the shell and put the message into it.

### A7 — 93 of 109 pages have no `<title>` of their own · **Medium**
Only 16 files export `metadata` or `generateMetadata`. Browser tabs, history and screen-reader page announcements all read "EAK PUSTAK Workspace".
**Fix:** add `metadata` to every static page and `generateMetadata` to every `[id]` page (record name).

### A8 — Small text on muted surfaces · **Medium**
There are 9 rules under 0.75 rem (about 10.9 px), for example `.nav-label .68rem`, `.icon-btn .dot .65rem` and `.avatar.sm .62rem`.
**Fix:** set a 0.75 rem (12 px) minimum for any text that carries meaning. Avatar initials are `aria-hidden`, so they may stay smaller.

### A9 — An `<img>` without `alt` · ~~Low~~ **False positive**
> *Corrected during Phase 3:* the `alt` is on the next line (`alt={`${t.companyName} logo`}`). A single-line grep missed it.

`lib/doc-template-ui.tsx:13` (the template logo).
**Fix:** use `alt="{company} logo"`, or `alt=""` if the image is decorative next to a visible name.

---

## 3. Touch and mobile

### T1 — Touch targets are below 44 × 44 px · **Critical (mobile)**
`.icon-btn` is 2.25 rem (36 px), `button.sm` is 1.9 rem (30 px) and the topbar avatar link is 2 rem (32 px). These include the hamburger, theme, search, notifications and every row action.
**Fix:** on coarse pointers (`@media (pointer: coarse)`), use 44 px minimum height and width for `.icon-btn`, `button.sm`, `.btn.sm` and `a.avatar`. Desktop density stays the same.

### T2 — Row actions are cramped on mobile · **High**
`.row-actions` uses a 0.4 rem gap. With `sm` buttons, tapping the wrong one is easy (for example Approve next to Reject).
**Fix:** use a gap of at least 8 px on coarse pointers. Separate destructive actions visually (they already use `ConfirmSubmit`).

### T3 — 4 on-screen tables are not responsive · **Medium**
41 of the 50 tables use `table.responsive`. Five of the other nine are print, email or preview tables, and those should stay as they are. The four left scroll sideways on phones: `app/holidays/page.tsx`, `lib/salary-ui.tsx`, `lib/sales-invoice-ui.tsx` and `app/salary/payslips/[id]/page.tsx`.
**Fix:** for each of the four, either add `className="responsive"` with `data-label` on each cell, or wrap it in `.table-scroll` with a visible scroll hint. The holiday calendar grid should use `.table-scroll`.

### T4 — No safe-area padding · **Medium**
The fixed drawer and the `.toasts` can sit under the iPhone home indicator.
**Fix:** use `padding-bottom: env(safe-area-inset-bottom)` on `.sidebar` (mobile) and `.toasts`.

---

## 4. Navigation and information architecture

### N1 — The sidebar is too long · **High**
`lib/nav.ts` gives an admin about 45 links across 7 groups, all expanded, so the sidebar always scrolls.
**Fix:**
- Make each group a native `<details>`, collapsible, with its open or closed state remembered in `localStorage`.
- The group that holds the current route always opens.
- Show "Admin" collapsed by default.

### N2 — Some labels overlap and confuse · **High**
The nav has "Sales quotations", "Sales invoices" **and** "Invoices & quotes" (`/quotations`, `/sales-invoices`, `/invoices`). It also has "Clients" and "Directory" with the same icon. Users cannot tell where to go.
**Fix:**
- Rename `/invoices` to "Finance records (legacy)", or merge it into the new documents. **This needs a product decision.**
- Write one help line under each.

### N3 — Several items share an icon · **Medium**
- `invoices` → 4 items
- `settings` → 3 items (Time limits, Enquiry assignment, Account settings)
- `people` → 2
- `monitoring` → 2 (Team activity, Service status)
- `expenses` → 2 (Expenses, Salary)

**Fix:** give each its own Lucide icon: `FileSignature` for quotations, `Timer` for time limits, `Inbox` for enquiry assignment, `Contact` for clients, `Wallet` for salary, `Gauge` for status, and `LayoutTemplate` for templates.

### N4 — Search is a page, not a command palette · **High**
`/search` is a full page reached from the topbar. A workspace this size needs ⌘K / Ctrl-K.
**Fix:** build a light client `<dialog>` palette. It jumps to nav items (filtered by permission, reusing `navGroups`) and falls back to a full `/search?q=`. Do not add a heavy dependency.

### N5 — Notifications and Settings appear in both the topbar and the sidebar · **Medium**
**Fix:** keep them in the topbar (they already have badge and avatar), drop them from the sidebar's "Company" group, and shorten the list.

---

## 5. Forms and feedback

### F1 — Form values travel in the URL after an error · **High (privacy + UX)**
`app/tasks/actions.ts:39-46` (and the same pattern elsewhere) redirects with `title`, `description` (up to 5000 chars) and more in the query string. That text lands in browser history, server and proxy logs, and the Caddy access log, and long text can exceed URL limits.
**Fix:** the `useFormState` migration (A3) removes this. The values stay in the form and the server returns errors only.

### F2 — The "Required" legend sits at the bottom · **Medium**
`app/tasks/new/page.tsx:75`. "* Required" appears after the submit button.
**Fix:** move it above the fields, or rely on `required` plus a visible "(optional)" on optional fields, which is the usual convention.

### F3 — Inline styles bypass the design system · **Medium**
275 `style={{…}}` across the app. The worst files are `documents/[id]` (12), `deals/[id]` (9), `checklists/[id]` (9), `settings` (7) and `admin/users/[id]` (7). Most are margins.
**Fix:** add utility classes (`.mt-1/.mt-2/.mb-1`, `.muted`, `.gap-sm`) and replace the inline styles. That keeps spacing on one scale.

### F4 — Hard-coded colours outside the tokens · **Low**
`.auth-aside` (login, 7 hex values), `.invoice-*` (print), `#fff` in nav hover. Print colours are fine. The login aside should use `--sb-*` tokens so it follows any future rebrand.

### F5 — Feedback for destructive actions · **Medium**
`ConfirmSubmit` is good. Check that every delete, cancel, reject or offboard action uses it.
**Fix:** grep for buttons named `delete|remove|reject|cancel|archive|disable` that do not use `ConfirmSubmit`, and convert them.

---

## 6. Consistency and design-system gaps

| ID | Gap | Fix |
|---|---|---|
| D1 | The `DESIGN.md` §5 inventory lists *Tabs, Combobox, Date range, Dropdown/Action menu, Avatar group* that do not exist yet. The people picker is the only combobox. | Build only what pages need: **ActionMenu** (to tidy crowded `.row-actions`) and an accessible **Combobox** that replaces long `<select>` lists of people and clients. |
| D2 | Two spacing systems: rem in CSS and ad-hoc inline px/rem. | Add `--space-1…6` tokens and use them in new utilities (ties into F3). |
| D3 | One easing curve and duration for everything (`.12s`). | Add `--dur-fast:120ms; --dur-med:180ms; --ease-out`, make exits shorter than entrances, and keep the `prefers-reduced-motion` guard. |
| D4 | Empty states vary: some have an action, some only text. | Rule: every list's empty state has a primary action when the viewer is allowed to create. |
| D5 | `Pager` shows only Previous / Next. | Add "first" and "last" for long lists, and keep `aria-current` on the current page. |
| D6 | Dark mode `--primary` (#2563EB) on `--surface` (#172033) button fill: the white text is fine, but focus rings use `--focus` #60A5FA. Already OK. | **No change.** Recorded here so nobody "fixes" it. |

---

## 7. CI/CD workflows (`.github/workflows`)

### W1 — Deploy runs without tests, typecheck or build checks · **Critical**
`deploy.yml` runs on every push to `main` and goes straight to build-and-push and then production. `test.yml` runs only on `pull_request`, and direct pushes to main (like `f38f9e6 Update globals.css`) skip it completely.
**Fix:** add a `verify` job to `deploy.yml` (`npm ci → prisma generate → npm run lint → npm test`) and make `deploy` depend on it with `needs: verify`. Also turn on branch protection that requires the Tests check (repo setting, which you do).

### W2 — The test workflow does not typecheck or build · **Critical**
`test.yml` runs only `npm test`. A type error or a `next build` failure (including `scripts/check-home.mjs`) is found during the production Docker build, after merge.
**Fix:** add `npm run lint` (tsc) and `npx next build` (with the dummy `DATABASE_URL`) to `test.yml`.

### W3 — `ssh-keyscan` trusts whatever host key it is shown · **High (security)**
`deploy.yml`. `ssh-keyscan -H "$OCI_HOST" >> known_hosts` accepts any key on every run, so a MITM would receive the GHCR token.
**Fix:** store the server's host key in a secret (`OCI_KNOWN_HOSTS`) and write that to the file instead.

### W4 — The image architecture may not match the server · **High (verify)**
The `Dockerfile` comment says it "builds natively on OCI Ampere (arm64)". CI builds on `ubuntu-latest` (amd64) with no `platforms:`, so the image is amd64 only. **If the OCI host is Ampere, the deploy pulls an image it cannot run.**
**Fix:** add `docker/setup-qemu-action`, `setup-buildx-action` and `platforms: linux/amd64,linux/arm64`, **or** confirm the host is x86.

### W5 — No rollback, and `:latest` is mutable · **High**
Compose pulls `:latest`. If the new container turns unhealthy, the job exits 1 but **leaves the broken container running**.
**Fix:** deploy by `${{ github.sha }}` (an `IMAGE_TAG` env in compose). On an unhealthy result, re-tag the previous SHA and run `up -d` again. Also add `cache-from/cache-to: type=gha` to the build.

### W6 — The runtime image is heavy · **Medium**
The `run` stage copies all of `/app` (dev dependencies, source, tests) and then `chown -R`s it. That makes the image big and slow to pull and start.
**Fix:** use `output: "standalone"` in `next.config.mjs` and copy `.next/standalone`, `.next/static`, `public`, `prisma` and the `deploy/` entrypoint only. Use `COPY --chown=node:node` in place of `chown -R`.

### W7 — Small issues · **Medium**
- `deploy.yml` starts with a UTF-8 BOM. Remove it.
- The server path `/home/ubuntu/EAKOS` and GHCR user `Eakpustak` are hard-coded. Move them to secrets or vars.
- Add `timeout-minutes` to the deploy job.

---

## 8. Business workflow UX (`docs/WORKFLOWS.md`)

The server logic follows the rules: acknowledgement is not inferred, the sender cannot accept, and reasons are required. The gaps are about how the user moves through each flow.

| ID | Workflow | Problem | Fix |
|---|---|---|---|
| B1 | **Sales lead → handover → project → invoice** (§3 + "Finance and a completed deal") | The path runs through 4 modules. The deal page (`deals/[id]`, 530 lines) has the stage bar, but users cannot see *who owns the next step* in one place. | On the deal page, add a sticky "Next action" card at the top that names the owner and has a single primary CTA. Next to it, show a compact horizontal stepper: Lead → Handover → Project → Invoice. |
| B2 | **Handover acknowledgement** (§2) | Pending handovers show as counts on Home and in the nav, but the receiver has to open each record to accept. | Add inline **Accept / Ask for clarification** on the `/handovers` "Awaiting you" list. Clarification opens a `<dialog>` that requires a reason. |
| B3 | **Approvals** (leave, expense, purchase; §6–8) | Approvers handle one record at a time and each needs a page load. "Waiting on your decision" tiles link to lists. | Give approvers one queue view (a tab on Home or `/approvals`) with approve and reject in each row. Reject requires a reason through `ConfirmSubmit` with a textarea. |
| B4 | **Meetings** (§4) | "Need an outcome" shows only as a nav count. | Show a Home "My work" item for every meeting that ended without an outcome, with an inline outcome form (completed, rescheduled, cancelled, missed). |
| B5 | **Home overload** | Up to 7 sections and about 20 tiles. "Projects in progress" appears **twice** for admins, with different scopes and numbers (`app/page.tsx` admin block vs the Company block). | Order by urgency: (1) My work, (2) Waiting on your decision, (3) Your department, (4) stats, then Pulse, Holidays and Activity in a lower two-column area. Remove the duplicate tile, or label the scopes "Company-wide" and "Visible to you". |
| B7 | **Leave: return early or change dates** (§6). **Raised by the user.** | Once approved leave has started, the employee is stuck. `lib/leave.ts:141` blocks a cancel with *"Ask your approver"*, but **the approver has no action for it either.** No flow exists to shorten, extend or change dates. Until the original end date, the person keeps showing as *On leave* in Presence (`lib/presence-server.ts:91`) and in HR "On leave today" (`app/hr/page.tsx:30`), even after they have come back. | See **§8.1** below. |
| B6 | **Status vocabulary** | WORKFLOWS §1 lists `open/in_progress/blocked/in_review/completed/cancelled`. Tasks use `TODO/IN_PROGRESS/BLOCKED/DONE/CANCELLED`, and the badge CSS has no `in_review`. | Either update the doc to match the code, or add `IN_REVIEW`. **This needs a product decision.** |

### 8.1 — Leave "Return early" / "Change dates" (new workflow)

**User story:** *"I applied for leave and it was approved, but I want to come back early."* The same flow covers *"I need one more day."*

**Rules.** These follow WORKFLOWS §6 and the guardrails: nothing is inferred, and the approver stays the authority.

| Situation | What the requester can do | Approval needed? |
|---|---|---|
| PENDING | Edit the dates or cancel (cancel exists today) | Re-reviewed as normal |
| APPROVED, not started | Cancel (exists today), or **change dates** | Shortening: **no** (it is auto-applied and the approver is told). Extending: **yes** |
| APPROVED, **in progress** | **Return early**: pick a return date from tomorrow up to the current end date | **No**. Returning early only reduces leave. The approver and HR are notified |
| APPROVED, in progress | **Extend**: a new end date after the current one | **Yes**. The extension is a pending change and the original leave stays approved until it is decided |
| Ended | Nothing. It is history | – |

**Data (one migration, no data lost):**
- `LeaveRequest.originalEndDate DateTime?`: set the first time the end date shrinks, so the audit trail shows what was planned and what was taken.
- `LeaveChange` table (id, leaveId, kind `RETURN_EARLY|EXTEND|RESCHEDULE`, fromEnd, toEnd, status `PENDING|APPROVED|REJECTED|APPLIED`, reason, decidedBy, timestamps). Changes that need approval go into the existing approver queue (`leaveReviewWhere`).
- Every change writes an `audit-log` entry and notifications (requester, approvers, and HR when the leave is in progress).

**UI (`/leave/[id]`):**
- When the leave is in progress, a status banner reads *"On leave until 12 Dec · Back on 13 Dec"*. Beside it are **[Return early]** and **[Request extension]** buttons.
- *Return early* opens a small `<dialog>` with a date (default: tomorrow), an optional note, and a live preview: *"You'll use 3 of 5 days; 2 days return to you."* Confirm is the one primary button. After the server confirms, a toast appears and the banner updates straight away (optimistic UI, rolled back if the server rejects).
- *Extension* uses the same dialog. A reason is required, and the result shows as *"Extension pending"* on the record.
- On the approver side, the approval queue gets a row type *"Extension request"* with inline Approve and Reject (ties into B3).

**What else changes when the dates change.** Presence, HR "On leave today", the holiday and leave calendar, and salary/LOP if leave days feed payroll (`lib/salary.ts`; **check this**) all read the updated `endDate` straight away.

**Tests to add:**
- Return early is allowed only for the requester, only while the leave is in progress, and only to a date before the current end.
- An extension does not change `endDate` until it is approved.
- An overlap check runs for an extension.
- Presence stops showing *On leave* from the return date.

---

## 8.2 Design direction: a 21st.dev-style look ("modern, crisp, fast"). **Raised by the user.**

21st.dev is a gallery of shadcn/ui-style components. What gives it its look:
- **Neutral zinc surfaces**, near-black in dark mode (`#09090b` / `#18181b`), with **1 px hairline borders** in place of shadows.
- **Tight radii** (6–10 px) and **small, dense type** with a strong weight hierarchy (Inter or Geist, 13–14 px UI text, semibold headings with slight negative tracking).
- **One accent** used sparingly. Most of the UI is monochrome.
- **Micro-interactions:** a 150–200 ms ease-out on hover and press, a subtle inner top highlight on buttons and cards (`inset 0 1px 0 rgb(255 255 255/.04)`), and focus rings that are easy to see but stay thin.
- **Command palette (⌘K)**, keyboard shortcuts with `kbd` hints, popovers and dropdown menus in place of full-page forms, sheets (side drawers) for quick create and edit.
- **Skeletons that match the final layout**, and nothing jumping when data arrives.

**Recommendation: port the look into the existing CSS tokens. Do not migrate to Tailwind and shadcn.**
- The app has a 939-line token-based `globals.css` and 101 server-rendered pages, with **no Tailwind**. Moving to Tailwind, shadcn and Radix would touch every file, and the result would look about the same.
- What the look needs (tokens, hairlines, motion, palette, sheets, menus) can be built in the current CSS plus small client components using native `<dialog>` and `popover`.
- *Option B (bigger):* add Tailwind and shadcn **only for new interactive primitives** (Command, Popover, Sheet, DropdownMenu), sharing CSS variables with `globals.css`. That costs Radix plus Tailwind in the bundle. Pick this only if you want to copy components from 21st.dev directly.

**Token changes (Phase 9):**

| Token | Now | 21st-style |
|---|---|---|
| `--bg` dark | `#111827` (navy) | `#09090b` (zinc-950) |
| `--surface` dark | `#172033` | `#18181b` (zinc-900) |
| `--border` dark | `#2a374d` | `#27272a` (zinc-800) |
| `--bg` light | `#f8fafc` | `#fafafa` |
| `--border` light | `#e2e8f0` | `#e4e4e7` |
| `--sb-bg` (sidebar) | `#263449` (slate, both modes) | Same as `--bg` with a right hairline. **This changes DESIGN.md's "dark sidebar in both modes" decision, so it needs your OK.** |
| `--radius` / `-lg` | 8 / 12 px | 8 / 10 px |
| Shadows | `--shadow-sm/md` on cards | none on cards, hairline border plus inset top highlight; shadow only on popovers and dialogs |
| `--primary` | `#2563eb` | keep (brand), or switch to monochrome buttons (zinc-900 in light, white in dark) with blue for links and focus only |
| Motion | `.12s` everywhere | `--dur-fast:150ms; --dur-med:200ms; --ease-out:cubic-bezier(.16,1,.3,1)` |
| Body type | Inter 14.5 px | Inter (or Geist) 14 px for desktop UI, **16 px for inputs on mobile** (A1) |

Contrast has to be re-checked for every new pair. These are measured values:
- Zinc-400 `#a1a1aa` is 7.76:1 on zinc-950 and 6.91:1 on zinc-900. Both pass.
- Zinc-500 `#71717a` is 3.67:1 on zinc-900, which **fails**. So muted text in dark mode stays at zinc-400.
- In light mode, zinc-500 is 4.63:1 on `#fafafa` and 4.83:1 on white. Both pass.

**New components (no new heavy dependencies):**
- `CommandPalette`: ⌘K / Ctrl-K, built on `navGroups` plus quick actions ("New task", "Apply for leave", "Return from leave"). This is N4.
- `Sheet`: a right-side drawer using `<dialog>` for quick create and edit (new task, new leave, log expense) without leaving the list.
- `ActionMenu`: a "⋯" row menu using the native `popover` attribute, replacing crowded `.row-actions` (D1).
- `Kbd`: shortcut hints such as `N` for new and `/` for search.
- `Skeleton` blocks that match each list and detail layout (P3/P4).

## 8.3 "Fast operation": how it should feel

| Technique | Where | Item |
|---|---|---|
| Parallel shell queries plus `cache()` | every page | P1 |
| Stream secondary panels with `<Suspense>` | home, deal, HR, pipeline | P2/P3 |
| **Optimistic updates** (`useOptimistic`) | task status, handover accept, approve/reject, mark notification read, leave return-early | new **S1** |
| Inline actions in place of a page round-trip | handovers, approvals, meetings outcome | B2–B4 |
| Quick-create in a Sheet (no navigation) | tasks, leave, expenses | new **S2** |
| Keyboard: ⌘K, `/`, `N`, `J/K` row navigation, `Esc` | global plus lists | N4 + new **S3** |
| `<Link prefetch>` on likely next pages, such as list → detail | lists | new **S4** |
| `output: "standalone"` with a smaller image, which starts faster | deploy | W6 |

---

## 9. Phased plan (to approve)

Each phase is one PR that can be shipped alone, with `npm run lint && npm test` green before merge.

| Phase | Items | Risk | Effort |
|---|---|---|---|
| **0 — Green baseline** | Fix the 9 type errors in the tests and align Node to 22 (see Appendix) | Low | XS |
| **1 — Safety and CI** | W1, W2, W3, W7 (W4 once the host arch is confirmed) | Low | S |
| **2 — Performance quick wins** | P1, P2, P4 | Low | S |
| **3 — Accessibility and mobile CSS** | A1, A4, A5, A6, A8, A9, T1, T2, T4 | Low | S–M |
| **4 — Forms foundation** | A2, A3, F1, F2 (Field `error` + `useFormState`, rolled out to 5 core forms) | Medium | M |
| **5 — Navigation** | N1, N3, N5, then N4 (⌘K palette) | Low–Med | M |
| **6 — Workflow UX** | B1, B2, B3, B4, B5 | Medium | L |
| **6b — Leave return early / change dates** | B7 (§8.1): migration, actions, dialog, approver queue row, tests | Medium | M |
| **7 — Consistency sweep** | A7, F3, F4, F5, T3, D1–D5, P3 | Low | M–L |
| **8 — Deploy hardening** | W5, W6 | Medium | M |
| **9 — 21st.dev look** | §8.2 token swap, hairlines, motion tokens, Sheet, ActionMenu, Kbd, CommandPalette | Medium (visual change on every page) | M–L |
| **10 — Fast operation** | §8.3 S1–S4 (optimistic UI, quick-create sheets, keyboard shortcuts, prefetch) | Low–Med | M |

You can bring Phases 9 and 10 forward. Phase 9 is mostly CSS, so it can ship right after Phase 3.

**Decisions I need from you before the matching phase:**
1. **W4:** is the OCI server arm64 (Ampere) or x86?
2. **N2:** what should happen to `/invoices` ("Invoices & quotes")? Keep it, rename it, or merge it into Sales invoices and quotations?
3. **B6:** should tasks get an `IN_REVIEW` status, or should the doc be updated to match the code?
4. ~~**B3:** a dedicated `/approvals` page, or a tab on Home?~~ **Decided: a dedicated `/approvals` page.**
5. ~~**B7:** does a leave *extension* go to the same approver as the original request? Should shortening leave that has not started yet also skip approval?~~ **Decided: yes, the same approving department; and yes, shortening applies at once.**
6. **B7:** leave days **do** feed salary. Approved *Unpaid* leave reduces pay (`lib/salary.ts:20`, `unpaidDaysInPeriod`). If someone returns early from unpaid leave after that month's payslip has been issued, should the payslip be corrected, or should the difference carry into next month? **Decided: carry it into the next payslip; issued payslips are never changed.**
7. **§8.2:** should we port the 21st.dev look into the current CSS (recommended), or add Tailwind and shadcn for new components?
8. **§8.2:** should the sidebar switch from always-dark slate to matching the theme? Should buttons stay blue, or go monochrome?

---

## 10. Verification checklist (every phase)

- [ ] `npm run lint` (tsc) and `npm test` pass, and `next build` succeeds.
- [ ] Keyboard only: skip link, sidebar, drawer (mobile), dialogs (Escape, focus return), forms.
- [ ] Screen reader (Orca or VoiceOver) announces field errors, toasts and nav counts.
- [ ] 375 px width: no zoom when a field gets focus, no sideways scroll, every target at least 44 px.
- [ ] Light **and** dark themes are checked for contrast on any new colour.
- [ ] `prefers-reduced-motion` respected.
- [ ] Every page gets a different tab title (A7 onwards).

---

## Appendix — test and typecheck baseline at audit time

Run locally on 2026-11-29 (Node 24, `npm ci && prisma generate`):

- **`npm test`: 975 / 975 pass** (about 221 s).
- **`npm run lint` (tsc --noEmit): FAILS, with 9 type errors, all in `tests/`.** These need fixing **before** W1 and W2 can gate deploys on lint.
  - `tests/backup-script.test.ts:39`, `tests/verify-restore.test.ts:41,64`: the env objects passed to `spawnSync` do not match `ProcessEnv` / `Record<string,string>`.
  - `tests/dept-rules.test.ts:37`, `tests/home.test.ts:32,36`: the test viewers are missing `systemRole`, or use the wrong `Viewer` type.
  - `tests/sla.test.ts:126`: the `NavCounts` fixture is missing `ownSalary`.
  - `tests/permissions.test.ts:20`: compares an `Area` to `"tech"`, which is not an `Area`.
  - `tests/doc-logo.test.ts:4`: `crc32` from `node:zlib` exists only in **Node ≥ 22**. **CI and the Dockerfile use Node 20**, so this test can fail in CI. Either upgrade CI and the image to Node 22 LTS, or use a local crc32 helper.

→ This adds **Phase 0 (fix the type errors in the tests and align the Node version)**, which comes before Phase 1.

---

## 12. Progress log

### Phases 0–3 — branch `ui-ux-phase-0-3` (2026-11-29)

| Item | Done | Where |
|---|---|---|
| Phase 0 | The 9 type errors in the tests are fixed. A local CRC-32 replaces `zlib.crc32`, which needs Node 22. CI and Docker move to **Node 22 LTS** (Node 20 is end-of-life). | `tests/*.test.ts`, `Dockerfile`, `.github/workflows/test.yml` |
| W1 | `deploy.yml` now runs `verify` (it reuses `test.yml` through `workflow_call`), and `deploy` has `needs: verify`. | `.github/workflows/deploy.yml` |
| W2 | `test.yml` runs the typecheck, the tests **and** `npm run build`. | `.github/workflows/test.yml` |
| W3 | The host key is pinned from the **`OCI_KNOWN_HOSTS`** secret and `StrictHostKeyChecking=yes` is set. If the secret is missing, the run falls back to `ssh-keyscan` with a visible warning, so deploys keep working until you add it. | `deploy.yml` |
| W7 | The BOM is removed. `DEPLOY_DIR` and `GHCR_USER` are repo variables with the old values as defaults. The deploy job has `timeout-minutes: 30`. | `deploy.yml` |
| W4 | **Not done.** It waits for you to confirm the server architecture. | – |
| P1 | The Shell's 10 queries now run in one `Promise.all`. `requireUser` is cached per request, so the page and the Shell share one session decode and one user read. The unread count is shared too. | `lib/shell.tsx`, `lib/auth.ts`, `lib/request-cache.ts`, `lib/shell-counts.ts` |
| P2 | The home page's 7 sequential rounds are now 1 parallel round. | `app/page.tsx` |
| A1 | Inputs are 16 px on mobile, so iOS no longer zooms. | `app/globals.css` (end) |
| A4 | When the drawer opens, focus moves into it and `<main>` becomes `inert`. Widening the window to desktop closes the drawer. | `lib/shell-client.tsx` |
| A5 | The Pager's double dimming is removed. | `lib/list-ui.tsx` |
| A6 | Toasts render an empty live region first and fill it after mount, so screen readers announce them. | `lib/toast.tsx` |
| A8 | Meaningful text is at least 0.75 rem. Badge counts are 0.7 rem. Avatar initials (aria-hidden) are unchanged. | `app/globals.css` |
| T1/T2 | On `pointer: coarse` (touch), controls are at least 44 × 44 px and row actions have an 8 px gap. Mouse layouts are unchanged. | `app/globals.css` |
| T4 | Safe-area insets are applied to toasts and to the drawer footer. | `app/globals.css` |

**What you need to do after merging:**
1. Add the **`OCI_KNOWN_HOSTS`** repository secret. Run `ssh-keyscan -H <OCI_HOST>` once from a trusted machine and check the fingerprint against the server's `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub`.
2. Turn on branch protection for `main`: require the **Tests** check and block direct pushes. Without that, someone can still push straight to `main`, though deploys are now gated.
3. Rebuilding the production image moves the container from Node 20 to Node 22. Watch the first deploy's health check.

### Phase 4 — branch `ui-ux-phase-4`, stacked on `ui-ux-phase-0-3` (2026-11-29)

| Item | Done | Where |
|---|---|---|
| A2 | `Field` is now a client component, re-exported from `lib/ui.tsx` so the 289 call sites are unchanged. It adds `aria-describedby` (hint plus error) and `aria-invalid` to its control, which must be the single child whose `id` matches. It also renders the error under the field (`.field-error`, with an icon and danger colour, never colour alone). | `lib/field.tsx`, `app/globals.css` |
| A3 | Added `ActionForm`, a client `<form>` around `useFormState`. The error shows **next to its field**, and focus moves to that input. Errors about the whole form, and errors for fields without a `Field` (for example the owner picker), show at the top, and focus moves there. | `lib/action-form.tsx`, `lib/form-state.ts`, `lib/form-action.ts` |
| F1 | The 5 core create forms (Task, Leave, Lead, Expense, Purchase) now return `{ error, field }` instead of redirecting with `?error=…&title=…&description=…`. **What was typed never goes into the URL.** The browser keeps the values, because Next 14's React does not reset a form after a failed action. The retry-safe `clientToken` stays in the form, so a resubmit is still deduplicated. | `app/{tasks,leave,leads,expenses,purchases}/actions.ts` and their `new/page.tsx` |
| F2 | The "* Required field" legend now sits **above** the fields on those 5 forms. | same pages |
| Tests | `tests/form-action.test.ts`: `runForm`/`fail`/`issueField`. It also checks that those 5 actions never `back()` with values and that their pages use `ActionForm`. | – |

**Not in this phase:**
- Expense and purchase validators return a message without a field, so those errors show at the top of the form.
- The other forms (edit pages, detail-page actions) still use `?error=`. They can move to `ActionForm` one at a time with the same pattern.

### Phase 5 — branch `ui-ux-phase-5`, stacked on `ui-ux-phase-4` (2026-11-29)

| Item | Done | Where |
|---|---|---|
| N1 | Every labelled sidebar group folds away (native `<details>`). Open or closed is remembered per browser. The group with the current page always opens, and **Admin starts closed**. A closed group shows the total of its counts, so nothing waiting is hidden. | `lib/shell-client.tsx` (`NavSection`), `lib/nav.ts` (`collapsed`), `app/globals.css` |
| N3 | Each sidebar link has its own icon: Quotations `FileSignature`, Clients `Contact`, Templates `LayoutTemplate`, Salary `Wallet`, Time limits `Timer`, Enquiry assignment `Inbox`, Service status `Gauge`, Google Calendar `CalendarCog`, Project roles `IdCard`, Invoices & quotes `FileStack`. A test now fails if two links share an icon. | `lib/nav.ts`, `lib/shell-client.tsx`, `tests/nav.test.ts` |
| N4 | **Command palette.** It opens with **⌘K / Ctrl+K**, or **/** when you are not typing, and from the "Search or jump to…" button in the top bar (an icon on mobile). It lists every page in *your* sidebar (so permissions match), the common "new" actions (task, leave, expense, purchase, service request, meeting, and lead for people allowed to create leads), and "Search everything for …" which goes to `/search`. It is a native `<dialog>` with an ARIA combobox and listbox: ↑ ↓ Home End to move, Enter to open, Esc to close. | `lib/command-palette.tsx`, `lib/palette.ts`, `lib/shell.tsx` |
| N5 | Notifications and Account settings are gone from the sidebar. They stay in the top bar (the bell with the unread badge, and the avatar) and in the palette. | `lib/nav.ts` |
| Tests | `tests/palette.test.ts` (ranking, and the ARIA and shortcut wiring). `tests/nav.test.ts` gains checks for Admin collapsed, one icon per link, and no Notifications or Settings in the sidebar. | – |

**Not in this phase:** N2 (what to do with `/invoices` "Invoices & quotes") still needs your decision.

### Phase 6 — branch `ui-ux-phase-6`, from `main` (2026-11-30)

| Item | Done | Where |
|---|---|---|
| B1 | The deal page's next step is now a **sticky card** under the top bar. It names the owner ("you" when it is the viewer) and has **one primary button** for the step. The existing Lead → Quote → Handover → Project → Invoice bar stays in the header. | `app/deals/[id]/page.tsx`, `app/globals.css` |
| B2 | On `/handovers`, the named receiver gets **Accept** and **Clarify** under the row's title (under the title, so the table keeps its width). A delivery handover says "Accept and start", and the receiver becomes the project owner (pick someone else on the detail page). Clarification opens a dialog that requires the question. The buttons come from `availableActions`, the same rule as the detail page. | `app/handovers/page.tsx`, `lib/handover-ui.tsx` (`actions` column) |
| B3 | New **`/approvals`** page with leave, expenses to approve and purchases to approve, each with **Approve** and **Reject** (Reject opens a dialog that requires the reason). *Expenses to pay* and *Purchases to order* are listed too, but open the record, because they need a payment reference or a vendor. The page uses the same filters as each module's tab, and it posts to the modules' own actions. The sidebar has an **Approvals** link with the waiting count, but only for people who decide something. The Shell, Home and `/approvals` share one cached count loader. | `app/approvals/page.tsx`, `lib/approvals-server.ts`, `lib/nav.ts`, `lib/shell.tsx` |
| B4 | A meeting you organised that has ended shows **Held** (outcome required), **Not held**, **Cancelled** (reason required) and **Reschedule** right in the Home "Needs you" row. They post to the meeting page's own actions. | `lib/home-ui.tsx`, `lib/my-work.ts` (`meetingId`) |
| B5 | Home order: (1) Needs you, (2) Waiting on your decision (with a link to `/approvals`), (3) role blocks, (4) Your department, (5) your numbers, (6) Company, (7) Across the company (admin), then Pulse beside Holidays and Activity. The two "Projects in progress" tiles are labelled **Visible to you** and **Company-wide**. Home now shows the flash message that inline actions return. | `app/page.tsx` |
| Shared | `ReasonSubmit`: a row button that opens a dialog with a required (or optional) reason, then posts its form. It starts empty every time it opens, so text from a cancelled attempt is never sent. `returnPath`: inline forms send `returnTo`, which is only honoured when it is one of `/`, `/approvals`, `/handovers`. Anything else goes back to the record, so there is no open redirect. | `lib/confirm.tsx`, `lib/return-to.ts` |
| Tests | `tests/workflow-ux.test.ts`: the returnTo allowlist (including hostile values), every inline action going through `returnPath`, when the Approvals link shows, `/approvals` filters and actions, the handover buttons' rule, meeting items carrying `meetingId`, the Home order, and the deal card. | – |

**Checked in the app** (2026-11-30, scratch Postgres with seeded data): approve a leave and reject an expense from `/approvals` (an empty reason is blocked, and the reason is saved), accept a handover from the list, record a meeting outcome from Home, and the deal card stays pinned while you scroll. Also checked at a narrow, phone-like width.

**Not in this phase:**
- B6 (`IN_REVIEW` for tasks) still needs your decision.
- B3 approves one row at a time. There is no bulk approve, on purpose, because each decision is audited on its own.
- Optimistic updates for these buttons belong to Phase 10 (S1). For now each click is a normal post and the page refreshes.

### Phase 6b — branch `ui-ux-phase-6b`, stacked on `ui-ux-phase-6` (2026-11-30)

Decisions (2026-11-30): an extension goes to the **same approving department** as the leave. Shortening leave that has not started **applies at once**. Unpaid days that change in a month whose payslip was already issued **carry into the next payslip**, and the issued payslip is never changed.

| Item | Done | Where |
|---|---|---|
| Data | Migration `20261229000000_leave_changes`, additive only: `LeaveRequest.originalEndDate`, a `LeaveChange` table (kind `RETURN_EARLY` / `SHORTEN` / `EXTEND`, status `PENDING` / `APPLIED` / `APPROVED` / `REJECTED`) and a `PayAdjustment` table. Database checks enforce the direction of the change, that an extension and a rejection have a reason, and at most **one waiting extension per leave** (partial unique index). | `prisma/schema.prisma`, `prisma/migrations/20261229000000_leave_changes` |
| Rules | Pure rules in `lib/leave-change.ts`. **Return early**: only while the leave is in progress, back from tomorrow up to the current last day, applied at once. **Shorten**: only before the leave starts, applied at once. **Extend**: only before the leave ends, with a reason, no longer than the 60-day maximum, waits for approval. Only the requester asks; only a head of the approving department decides, never on their own leave. The decision is refused if the dates moved after the extension was asked. | `lib/leave-change.ts` |
| Actions | `requestLeaveChange` and `decideLeaveExtension`, each in one transaction. The write only goes through if the leave's status and end date are still what was read. An extension is checked for overlap with the person's other leave. The approvers and HR are told, with generic notification titles, and everything is audited. Cancelling a leave also closes its waiting extension. | `app/leave/actions.ts`, `lib/leave-change-server.ts` |
| UI | The leave page shows "On leave until … · Back on …" while the leave is in progress. **Return early**, **Shorten** and **Request extension** open a dialog with a live preview ("You'll use 3 of 5 days; 2 days return to you."). The page also shows "Extension pending", a **Date changes** history and "First approved until". The approver sees the extension on the leave page and in a new **Leave extensions to decide** queue on `/approvals`. | `app/leave/[id]/page.tsx`, `lib/leave-change-ui.tsx`, `app/approvals/page.tsx`, `lib/dashboard.ts` |
| Pay | When unpaid leave changes inside an already-issued month, a `PayAdjustment` is recorded from that payslip's own figures, after counting any earlier adjustments, so no day is paid twice. The next payslip made for that person carries each adjustment as a line: "Unpaid leave returned (October 2026, 6 days)" as an allowance, or "added" as a deduction. Loss of pay for the new month is still worked out on the salary alone. If that payslip is voided or discarded, the adjustment is picked up again. A month whose payslip is still a draft gets no adjustment; HR is told to remake it. | `lib/leave-change-server.ts`, `lib/salary.ts` (`lossOfPay`, `withAdjustments`), `app/salary/actions.ts` |
| Elsewhere | Presence, "On leave today" on the HR page and payroll read `endDate`, so they show the new dates straight away. | – |
| Tests | `tests/leave-change.test.ts`: every rule and its edge cases, the preview text, months across a year end, the pay maths (rounding, and two changes in a row adding up to one), payslip lines, and the wiring (guarded writes, issued payslips never written to, the migration being additive). | – |

**Checked in the app** (scratch Postgres): return early from leave in progress; shorten an upcoming leave; ask for an extension (an overlapping one is refused) and approve it from `/approvals`. A script then issued an October payslip with 12 unpaid days and shortened that unpaid leave twice. It recorded +6 days (₹6,000) and then +3 days (₹3,000), and the October payslip was unchanged. Making November's payslips as the HR head put both on the draft as allowances (net ₹31,000 + ₹9,000 = ₹40,000) and linked them to it.

**Not in this phase:** moving the *start* date of approved leave (cancel and ask again instead). There is no "withdraw my extension request" button yet.


### Phase 7 — branch `ui-ux-phase-7`, from `main` (2026-12-23)

| Item | Done | Where |
|---|---|---|
| A7 | Every page has its own tab title. The layout's template adds " · EAK PUSTAK". Detail pages use a fixed type title ("Task", "Deal", "Payslip"), not the record's name. That costs no extra query, and nothing about a record reaches the tab or history before the page has checked access. The sign-in page is a client component, so its title comes from a small `app/login/layout.tsx`. | 113 `page.tsx`, `app/login/layout.tsx` |
| F3 / D2 | Spacing tokens `--space-1…8` and utilities (`mt-*`, `mb-*`, `m-0`, `measure`, `pre-line`, `pre-wrap`, `text-right`, `items-*`) replace 216 inline styles. The utilities are `!important`, so they win exactly where the inline styles did. The 20 loading skeletons use `sk-title` / `sk-tile` / `sk-panel`. About 80 one-off inline styles remain (layout-specific sizes, the holiday grid's per-cell colour). | `app/globals.css`, many pages |
| D3 | Motion tokens `--dur-fast` 120 ms, `--dur-med` 180 ms, `--dur-exit` 100 ms, `--ease-out`, `--ease-in`. The drawer closes faster than it opens. The disclosure chevron's transition now sits behind `prefers-reduced-motion` too (it did not before). | `app/globals.css` |
| F4 | The sign-in panel and sidebar hovers use the `--sb-*` tokens. The logo plate stays white on purpose; print colours are unchanged. | `app/globals.css` |
| F5 | Twelve one-click actions now confirm in a dialog: cancel on purchases, leave, service requests, handovers and expenses; remove milestone and remove project member; discard a draft payslip; delete a recurring task; remove a time entry; deactivate a client; close a poll. Reject, decline and void already needed a typed reason, which acts as the confirmation. `ConfirmSubmit` gained `name`/`value` (for forms whose buttons choose the action), `buttonClass` and `ariaLabel`. | `lib/confirm.tsx`, those pages |
| D4 | Empty lists offer the create action when the viewer may create and no filter is applied, using the same permission check as the page's header button. The 12 shared tables take an `emptyAction`. | `lib/*-ui.tsx`, list pages |
| D5 | The pager is a `<nav aria-label="Pages">` with First and Last when there are more than two pages, `rel="prev"`/`"next"`, `aria-current` on "Page x of y", and it wraps on narrow screens. | `lib/list-ui.tsx` |
| T3 | The four tables were already inside `.table-scroll`. Tables on a card now show a soft edge shadow on the side with more to scroll to (pure CSS). The payslip table now sits on a card. | `app/globals.css`, `app/salary/payslips/[id]/page.tsx` |
| Tests | `tests/consistency.test.ts`: every page has a title, detail titles are literal, the banned inline styles are gone and no heading tag was split, the motion tokens are used and every transition is behind reduced-motion, no hex in the sign-in panel, each destructive action confirms, the pager, and the empty-state actions with their permission checks. | – |

**Not in this phase (next: Phase 7b):**
- **D1:** `ActionMenu` (⋯ row menu) and an accessible `Combobox` for long people and client lists.
- **P3:** `<Suspense>` streaming for the secondary panels on Home, the deal page, Pipeline, HR and Department.
- Not yet checked in a browser. Before merging, open a few pages in light and dark mode at phone width: a list page with no rows, the pager on a long list, a cancel dialog, and the payslip page.

### Phase 7b — branch `ui-ux-phase-7b`, stacked on `ui-ux-phase-7` (2026-12-23)

| Item | Done | Where |
|---|---|---|
| P3 | Home sends what needs the viewer first: My work, decisions, role blocks, department and personal tiles. The **Company** tiles, the admin **Across the company** workload, and the lower area (**Pulse**, **holidays**, **recent activity**) are async sections inside `<Suspense>`. Each has a skeleton of its own shape (hidden from screen readers), so the page does not jump when they arrive. Home's first round drops from 7 query groups to 4. | `app/page.tsx`, `app/globals.css` (`.sk-head`) |
| D1 | **Combobox**: an ARIA 1.2 searchable single-select. Typing filters by name and hint (case- and accent-insensitive, every word must match). ↑ ↓ Home End Enter and Escape work, and choosing happens on mousedown so blur never undoes it. It posts a hidden input under the same `name`, so no server action changed. Typed text that is not an option is invalid, and leaving the field puts the chosen label back. It takes `aria-describedby`/`aria-invalid` from `Field`, and a server error now focuses it (`data-field`). It is used for the client (sales invoice, quotation), vendor (purchase order, finance record) and person pickers (add project member, change project owner, pass on a handover, add a Pulse contributor). | `lib/combobox.tsx`, `lib/action-form.tsx`, those forms |
| Tests | `tests/streaming-combobox.test.ts`: what Home waits for and what streams, the skeletons, the filter rules, the ARIA wiring, and each converted form. | – |

**Decided against: `ActionMenu` (⋯ row menu).** The busiest rows (meeting outcome on Home, Pulse management) hold Confirm and Reason buttons that open modal dialogs. Opening a modal closes any open popover, which would hide the dialog inside it. The busiest row has 4 buttons, which wrap with 8 px gaps on touch screens (T2). Revisit only if a row grows past that.

**Not yet:** streaming on the deal page, Pipeline, HR and Department. Not checked in a browser yet.

### Phase 8 — branch `deploy-hardening-phase-8`, from `main` (2026-12-23)

| Item | Done | Where |
|---|---|---|
| W5 | The deploy pulls **this commit's image** (`:<sha>`), not the registry's `:latest`. The server's compose file runs `:latest`, so the commit's image is tagged `:latest` on the server, and the image that was running is remembered first. If the new container is not healthy within 3 minutes, its last 80 log lines are printed, the previous image goes back under `:latest` and starts again, and the job still **fails**, so a broken commit never looks deployed. Migrations are additive (tests enforce it), so the previous code runs on the newer schema. The build reuses the GitHub Actions layer cache. | `.github/workflows/deploy.yml` |
| W6 | The runtime stage copies only `package.json`, `next.config.mjs`, `node_modules`, `.next`, `prisma`, `scripts`, `assets` (PDF fonts) and `deploy`, each `--chown=node:node`. There is no `chown -R` layer, and source, tests and docs are not copied. Dev dependencies are pruned after the build, and the Prisma client is generated again so `prisma migrate deploy` in the entrypoint keeps working. `next start` is unchanged. | `Dockerfile` |
| Tests | `tests/deploy-hardening.test.ts`: the SHA is pinned and passed quoted, the previous image is recorded before the pull, rollback and failure paths, the remote script passes `bash -n`, the build cache, and the runtime stage's contents. | – |

**Decided against for now: `output: "standalone"`.** It changes how the server starts (`node server.js`), and the Prisma CLI, engines and font files would need copying by hand. None of that can be tested without building the image, and the dev machine cannot (no Docker access, 3.7 GB RAM). Revisit once CI builds images again.

**Not verified:** the image has not been built and the deploy has not been run. GitHub Actions is blocked by a billing problem. **The first deploy after merging is the test**: watch that it reports "Deployed <sha>" and that `/api/health` is OK. If the new image is unhealthy, the workflow now rolls back by itself.

**W4** (server architecture) is still open. The image builds for the CI runner's architecture (amd64). If the OCI server is Ampere (arm64), add `platforms: linux/arm64` (or both) to the build step.

### Phase 9 — branch `ui-ux-phase-9`, stacked on `deploy-hardening-phase-8` (2026-12-23)

Also brings in **Phase 7b**: its PR (#34) was merged into `ui-ux-phase-7` after that branch had already reached `main`, so `main` never got it.

| Item | Done | Where |
|---|---|---|
| P3 | The rest of the streaming. **Deal:** meetings and the open tab. **Pipeline:** stalled deals, time to project and deals by source (they read every deal). **HR:** the checklist and next-holiday tiles. **Department:** the work tiles, team table, overdue and done lists. Permission checks still run before any of it loads. | those pages, `lib/section-skeleton.tsx` |
| Leave | The requester can **withdraw an extension** that is still waiting. The leave keeps its dates, the request leaves the approvals queue and the approvers are told. It is stored as `REJECTED` with the requester as decider (as cancelling the leave already did) and shown as "Withdrawn", so there is no migration. | `lib/leave-change.ts`, `app/leave/*` |
| Tests | `tests/streaming-sections.test.ts` | – |

**Follow-up — branch `feature/quick-create`:** a **Create** menu in the top bar (`EAKOS-PLAN.md` §7) with the same permission-checked list as the command palette (`createActions` in `lib/nav.ts`), which now also offers New project. Hidden on phones, where the palette has the same actions.

**Follow-up — branch `feature/task-acknowledge`:** the first step of `EAKOS-PLAN.md` D-7. The owner of a task given by someone else **confirms they have seen it** (task page, and "New: confirm you have seen it" in My work); the assigner is told. Tasks has a **Not confirmed** view. Changing the status counts as confirming; reassigning asks the new owner again. Additive migration `20270105000000_task_acknowledge`; older tasks are not asked about. Not included: reminders for unconfirmed tasks, review and evidence steps.

**Dependency upgrades — branch `upgrade/next-15-security` (2026-12-24):** Next 15 / React 19 (#36) and zod 4 (#37) had been merged into other branches, so `main` stayed on Next 14.2.35 and zod 3. This branch brings both to `main`. To roll back, revert its merge commit; there is no migration.

**Not verified:** not checked in a browser or against a database.
