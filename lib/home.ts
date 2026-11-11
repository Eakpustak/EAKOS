import { isHeadOf } from "./dept-rules";
import { isSalesHead, isSalesMember } from "./lead-stages";
import { SLA_DEFAULTS, isStalled } from "./sla";
import { isTechHead, isTechMember } from "./assets";
import { canViewRecords } from "./finance-records";
import { MANAGEMENT_SLUG } from "./hub";
import { OPEN_STAGES } from "./lead-stages";
import type { WorkItem } from "./my-work";

/**
 * V3 slice 3.2: what the role-aware home shows. Pure: no DB, no session, `now` is passed in.
 *
 * The home leads with My Work (everything waiting on this person, slice 3.1), then one block per role the viewer holds. A role block
 * is a SHORTCUT, never a new right: each one is gated by the predicate the module behind it already uses (`isSalesMember`, `isSalesHead`,
 * `isTechHead`, `isTechMember`, `canViewRecords`, head of Management), and `lib/home-server.ts` reads it with that module's own filter.
 * A person with several roles gets several blocks, in the fixed order below. Nobody gets a block for a role they do not hold,
 * and the Administrator role alone grants none (RULES 2.7). The Management block is counts only (RULES 1.9, same as /pipeline).
 */
export type HomeBlock = "sales" | "sales-head" | "tech-lead" | "tech-member" | "finance" | "management";

export const HOME_BLOCK_ORDER: readonly HomeBlock[] = ["sales", "sales-head", "tech-lead", "tech-member", "finance", "management"];

export const HOME_BLOCK_LABEL: Record<HomeBlock, string> = {
  sales: "My deals",
  "sales-head": "Sales team",
  "tech-lead": "Incoming delivery requests",
  "tech-member": "My delivery work",
  finance: "Finance",
  management: "Company overview",
};

type Viewer = Parameters<typeof isSalesMember>[0] & Parameters<typeof isTechMember>[0] & Parameters<typeof canViewRecords>[0];

/**
 * Role blocks for this viewer, in display order.
 * - sales: any Sales member (their own deals and follow-ups).
 * - sales-head: head of Sales (team pipeline, stalled deals). The head also gets `sales`, being a member.
 * - tech-lead: head of Technology (delivery requests waiting for the department).
 * - tech-member: a Technology member who is not the head (tasks and blockers; the head sees the tiles above and the incoming requests).
 * - finance: same readers as /sales-invoices (invoices and quotations).
 * - management: head of Management, counts only.
 */
export function homeBlocks(u: Viewer): HomeBlock[] {
  const on: Record<HomeBlock, boolean> = {
    sales: isSalesMember(u),
    "sales-head": isSalesHead(u),
    "tech-lead": isTechHead(u),
    "tech-member": isTechMember(u) && !isTechHead(u),
    finance: canViewRecords(u),
    management: isHeadOf(u, MANAGEMENT_SLUG),
  };
  return HOME_BLOCK_ORDER.filter((b) => on[b]);
}

/** Built-in default for the days of no activity after which an open deal is stalled. The live value is the saved setting (slice 4.1, `lib/sla.ts`); this only backs the default argument. */
export const STALLED_AFTER_DAYS = SLA_DEFAULTS.dealStageDays;

export type StalledDeal = { id: string; organizationName: string; stage: string; idleDays: number };

const DAY_MS = 86_400_000;

/** Open deals with no activity for `days` days or more, longest idle first (ties by name, then id). Closed, held and won deals are never stalled. */
export function stalledDeals(rows: { id: string; organizationName: string; stage: string; lastActivityAt: Date }[], now: Date, days = STALLED_AFTER_DAYS): StalledDeal[] {
  const open: string[] = [...OPEN_STAGES];
  return rows
    .filter((r) => open.includes(r.stage) && isStalled(r, now, { dealStageDays: days }))
    .map((r) => ({ id: r.id, organizationName: r.organizationName, stage: r.stage, idleDays: Math.floor((now.getTime() - r.lastActivityAt.getTime()) / DAY_MS) }))
    .sort((a, b) => b.idleDays - a.idleDays || a.organizationName.localeCompare(b.organizationName) || a.id.localeCompare(b.id));
}

/** The first `limit` items are shown; the rest sit behind "show more", so every pending action is still on Home. */
export function splitWork(items: WorkItem[], limit = 8): { shown: WorkItem[]; rest: WorkItem[] } {
  return { shown: items.slice(0, limit), rest: items.slice(limit) };
}

/** "2 overdue · 1 due today", or "" when neither. Used as the My Work sub-heading. */
export function workHeadline(items: WorkItem[], today: string): string {
  const overdue = items.filter((i) => i.overdue).length;
  const due = items.filter((i) => !i.overdue && i.dueAt === today).length;
  return [overdue > 0 ? `${overdue} overdue` : "", due > 0 ? `${due} due today` : ""].filter(Boolean).join(" · ");
}

/** "Waiting 3 days" style label for an incoming request; "today" for under a day. */
export function waitingDays(since: Date, now: Date): string {
  const d = Math.max(0, Math.floor((now.getTime() - since.getTime()) / DAY_MS));
  return d === 0 ? "Arrived today" : d === 1 ? "Waiting 1 day" : `Waiting ${d} days`;
}
