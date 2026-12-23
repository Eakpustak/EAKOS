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
- **Status:** written, waiting for approval to deploy. **Broken in production until then.**
- **Cause:** the action stored no note; the check `LeaveChange_reject_chk` requires one. Shipped in #39 without a database test.
- **Files:** `app/leave/actions.ts`, `lib/leave-change.ts`, `app/leave/[id]/page.tsx`, test. **Database changes:** none.
- **Rollback:** revert the PR.

## Phase 3 — Operational accountability: NOT STARTED, one part written early

### Task acknowledgement (draft PR #41)
- **Status:** written before the directive arrived; on hold.
- **Files:** `lib/task-ack.ts`, `app/tasks/*`, `app/leads/actions.ts`, `app/projects/actions.ts`, `lib/task-schedules-server.ts`, `lib/my-work*.ts`, `lib/task-ui.tsx`.
- **Database changes:** `20270105000000_task_acknowledge` (two additive columns).
- **Tests:** 1104 of 1106, then the two registry tests were updated and re-run with the feature's own (55 of 55). Not yet run against PostgreSQL.
- **Rollback:** the previous image runs on the new schema.

## Parked

- **Next 15 / React 19 / zod 4:** local branch `upgrade/next-15-main`, not pushed, not verified. Decision 1.

## Waiting for a decision

See `IMPLEMENTATION_BASELINE.md` A8.
