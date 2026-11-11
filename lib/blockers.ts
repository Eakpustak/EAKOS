import { canManageProject, isProjectOpen, type ProjectLike, type ProjectViewer } from "./projects";
import type { WorkItem } from "./my-work";

/**
 * V3 slice 4.3: blockers. Pure: no DB, no session. Nothing new is stored: a blocker is a line in an event table that already exists.
 *
 *  - TASK: moving a task to BLOCKED needs a reason. It is saved in the `status` TaskEvent (`detail.reason`). The current reason is the
 *    reason on the latest status event, and only while the task is BLOCKED. Tasks blocked before this slice have no reason and say so.
 *  - PROJECT: a blocker note is a `ProjectEvent` of type `blocker` (note = the reason); `blocker_cleared` ends it. The current blocker is
 *    whichever of the two is newest. Setting it again replaces the reason (a new event; the old one stays in the history).
 *    Who may set or clear it: whoever manages the project (owner, department head). Only while delivery is still open (Planning, Active, On hold).
 *
 * Sales sees the PROJECT note (deal Delivery tab, My Work of the deal's owner), because that is the one line the delivery team writes for them.
 * Task reasons stay with whoever can already open the task (RULES 2.3). The note never goes into a notification (RULES 3).
 */
export const BLOCKER_REASON_MIN = 3;
export const BLOCKER_REASON_MAX = 500;
export const PROJECT_BLOCKER_SET = "blocker";
export const PROJECT_BLOCKER_CLEARED = "blocker_cleared";

export type ReasonResult = { ok: true; reason: string } | { ok: false; message: string };

/** Trim, collapse runs of blanks, require a real sentence-sized reason. Not a number, not "-", not "x". */
export function parseBlockerReason(raw: unknown): ReasonResult {
  const text = typeof raw === "string" ? raw.replace(/\s+/g, " ").trim() : "";
  if (text.length === 0) return { ok: false, message: "Say what is blocking the work." };
  if (text.length < BLOCKER_REASON_MIN) return { ok: false, message: `Say a little more: at least ${BLOCKER_REASON_MIN} characters.` };
  if (text.length > BLOCKER_REASON_MAX) return { ok: false, message: `The reason is too long (max ${BLOCKER_REASON_MAX} characters).` };
  return { ok: true, reason: text };
}

/** The reason on a task's latest status event, only if the task is blocked now and that event is the one that blocked it. */
export function taskBlockedReason(status: string, latestStatusDetail: unknown): string | null {
  if (status !== "BLOCKED" || !latestStatusDetail || typeof latestStatusDetail !== "object") return null;
  const d = latestStatusDetail as Record<string, unknown>;
  if (d.to !== "BLOCKED" || typeof d.reason !== "string") return null;
  const r = d.reason.trim();
  return r ? r : null;
}

export type BlockerEventRow = { type: string; note: string | null; createdAt: Date; actorName?: string | null };
export type ProjectBlocker = { reason: string; since: Date; by: string | null };

/** Newest of `blocker` / `blocker_cleared` decides. Pass the rows in any order. */
export function currentProjectBlocker(events: BlockerEventRow[]): ProjectBlocker | null {
  let latest: BlockerEventRow | null = null;
  for (const e of events) {
    if (e.type !== PROJECT_BLOCKER_SET && e.type !== PROJECT_BLOCKER_CLEARED) continue;
    if (!latest || e.createdAt.getTime() > latest.createdAt.getTime()) latest = e;
  }
  if (!latest || latest.type !== PROJECT_BLOCKER_SET) return null;
  const reason = (latest.note ?? "").trim();
  return { reason: reason || "No reason recorded", since: latest.createdAt, by: latest.actorName ?? null };
}

export type BlockerDecision =
  | { ok: true; type: typeof PROJECT_BLOCKER_SET | typeof PROJECT_BLOCKER_CLEARED; note: string | null }
  | { ok: false; code: "FORBIDDEN" | "CLOSED" | "REASON" | "NOT_BLOCKED"; message: string };

/**
 * Set or clear a project's blocker. `current` is `currentProjectBlocker(...)` as the server just read it.
 * Clearing something that is not set is refused with NOT_BLOCKED (the page shows it as a plain "nothing to clear", not as an error).
 */
export function decideProjectBlocker(
  viewer: ProjectViewer, project: ProjectLike, action: "set" | "clear", rawReason: unknown, current: ProjectBlocker | null,
): BlockerDecision {
  if (!canManageProject(viewer, project)) return { ok: false, code: "FORBIDDEN", message: "Only the project owner or the department head can change this project." };
  if (!isProjectOpen(project.status)) return { ok: false, code: "CLOSED", message: "A blocker only applies while delivery is open (planning, active or on hold)." };
  if (action === "clear") {
    if (!current) return { ok: false, code: "NOT_BLOCKED", message: "This project has no blocker to clear." };
    return { ok: true, type: PROJECT_BLOCKER_CLEARED, note: null };
  }
  const r = parseBlockerReason(rawReason);
  if (!r.ok) return { ok: false, code: "REASON", message: r.message };
  return { ok: true, type: PROJECT_BLOCKER_SET, note: r.reason };
}

/** A line for the project history (the shared `projectEventText` uses it). */
export function blockerEventText(type: string): string | null {
  if (type === PROJECT_BLOCKER_SET) return "Blocked";
  if (type === PROJECT_BLOCKER_CLEARED) return "Blocker cleared";
  return null;
}

export type BlockedDealRow = { leadId: string; projectId: string; organizationName: string; reason: string; since: Date };

/**
 * My Work for a Sales owner: one item per blocked project on a deal they own. Links to the deal's Delivery tab.
 * `today` is a YYYY-MM-DD string, as in the other builders; a blocker has no due date and is never "overdue": it is shown above the undated rest by
 * being newest-first, and the detail carries how long it has been blocked.
 */
export function blockerItems(rows: BlockedDealRow[], now: Date): WorkItem[] {
  return rows.map((r) => ({
    key: `bl-${r.projectId}`,
    kind: "blocker" as const,
    title: r.organizationName,
    detail: `Delivery is blocked${blockedFor(r.since, now)}: ${r.reason}`,
    href: `/deals/${encodeURIComponent(r.leadId)}?tab=delivery`,
    dueAt: null, overdue: false, at: r.since,
  }));
}

export function blockedFor(since: Date, now: Date): string {
  const days = Math.floor((now.getTime() - since.getTime()) / 86_400_000);
  if (days < 1) return " today";
  return days === 1 ? " for 1 day" : ` for ${days} days`;
}
