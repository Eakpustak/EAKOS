import { db } from "./db";
import { todayStr, visibleTaskWhere } from "./tasks";
import { visibleLeadWhere } from "./leads";
import { OPEN_STAGES } from "./lead-stages";
import { TECHNOLOGY_SLUG } from "./checklists";
import { isHeadOf } from "./dept-rules";
import { ackCutoff } from "./handovers";
import { loadSla } from "./sla-server";
import { addDays } from "./notification-center";
import { OPEN_PROJECT_STATUSES } from "./projects";
import { QUOTE_EXPIRY_DAYS } from "./my-work";
import { homeBlocks, stalledDeals, type HomeBlock, type StalledDeal } from "./home";
import { stageBreakdown, type StageRow } from "./pipeline";

/**
 * V3 slice 3.2: reads the data behind the role blocks on Home. Read-only. Each block is loaded only if `homeBlocks(viewer)` lists it, and
 * each query uses the filter the module behind it already uses (`visibleLeadWhere`, `visibleTaskWhere`, the viewer's own head departments),
 * so a block never shows a row the viewer could not open from that module's own list. Management gets COUNTS ONLY (RULES 1.9).
 * A block that fails to load is named in `failed` and the rest of Home still renders (RULES: failure states).
 */
type Viewer = Parameters<typeof homeBlocks>[0] & Parameters<typeof visibleLeadWhere>[0] & Parameters<typeof visibleTaskWhere>[0];

export type DealRow = { id: string; organizationName: string; stage: string; nextFollowUpAt: string | null };
export type IncomingRow = { id: string; title: string; fromDepartment: string; sentAt: Date; overdue: boolean };
export type BlockedRow = { id: string; title: string; dueAt: string | null };

export type HomeData = {
  blocks: HomeBlock[];
  sales?: { open: number; deals: DealRow[] };
  salesHead?: { stalledDays: number; stages: StageRow[]; open: number; stalled: StalledDeal[]; stalledTotal: number };
  techLead?: { incoming: IncomingRow[]; total: number };
  techMember?: { blocked: BlockedRow[]; blockedTotal: number };
  finance?: { drafts: number; outstanding: number; overdue: number; expiring: number };
  management?: { openLeads: number; unacknowledged: number; projects: number };
  failed: HomeBlock[];
};

const day = (d: Date) => d.toISOString().slice(0, 10);

export async function loadHome(viewer: Viewer, now: Date = new Date()): Promise<HomeData> {
  const blocks = homeBlocks(viewer);
  const today = todayStr();
  const t0 = new Date(`${today}T00:00:00Z`);
  const data: HomeData = { blocks, failed: [] };
  const has = (b: HomeBlock) => blocks.includes(b);
  // One read of the saved limits, shared by every block that needs them; a failed read fails only those blocks (they are named in `failed`).
  let slaRead: ReturnType<typeof loadSla> | null = null;
  const sla = () => (slaRead ??= loadSla());
  const run = async (b: HomeBlock, f: () => Promise<void>) => {
    if (!has(b)) return;
    try { await f(); } catch { data.failed.push(b); delete (data as Record<string, unknown>)[b === "sales-head" ? "salesHead" : b === "tech-lead" ? "techLead" : b === "tech-member" ? "techMember" : b]; }
  };

  await Promise.all([
    run("sales", async () => {
      const where = { AND: [visibleLeadWhere(viewer), { ownerId: viewer.id, stage: { in: [...OPEN_STAGES] } }] };
      const [open, rows] = await Promise.all([
        db.lead.count({ where }),
        db.lead.findMany({ where, take: 5, orderBy: [{ nextFollowUpAt: { sort: "asc", nulls: "last" } }, { lastActivityAt: "desc" }], select: { id: true, organizationName: true, stage: true, nextFollowUpAt: true } }),
      ]);
      data.sales = { open, deals: rows.map((r) => ({ id: r.id, organizationName: r.organizationName, stage: r.stage, nextFollowUpAt: r.nextFollowUpAt ? day(r.nextFollowUpAt) : null })) };
    }),

    run("sales-head", async () => {
      const [groups, idle] = await Promise.all([
        db.lead.groupBy({ by: ["stage"], where: visibleLeadWhere(viewer), _count: { _all: true } }),
        db.lead.findMany({ where: { AND: [visibleLeadWhere(viewer), { stage: { in: [...OPEN_STAGES] } }] }, orderBy: { lastActivityAt: "asc" }, take: 200, select: { id: true, organizationName: true, stage: true, lastActivityAt: true } }),
      ]);
      const stages = stageBreakdown(groups.map((g) => ({ stage: g.stage, count: g._count._all })));
      const { values } = await sla();
      const stalled = stalledDeals(idle, now, values.dealStageDays);
      data.salesHead = { stalledDays: values.dealStageDays, stages: stages.filter((s) => s.open), open: stages.filter((s) => s.open).reduce((n, s) => n + s.count, 0), stalled: stalled.slice(0, 5), stalledTotal: stalled.length };
    }),

    run("tech-lead", async () => {
      const deptIds = viewer.memberships.filter((m) => isHeadOf({ memberships: [m] }, TECHNOLOGY_SLUG)).map((m) => m.departmentId);
      const where = { status: "PENDING" as const, toDepartmentId: { in: deptIds } };
      const cutoff = ackCutoff(now, (await sla()).values.ackHours);
      const [total, rows] = await Promise.all([
        db.handover.count({ where }),
        db.handover.findMany({ where, orderBy: { sentAt: "asc" }, take: 5, select: { id: true, title: true, sentAt: true, fromDepartment: { select: { name: true } } } }),
      ]);
      data.techLead = { total, incoming: rows.map((r) => ({ id: r.id, title: r.title, fromDepartment: r.fromDepartment.name, sentAt: r.sentAt, overdue: r.sentAt.getTime() < cutoff.getTime() })) };
    }),

    run("tech-member", async () => {
      const where = { AND: [visibleTaskWhere(viewer), { assigneeId: viewer.id, status: "BLOCKED" as const }] };
      const [blockedTotal, rows] = await Promise.all([
        db.task.count({ where }),
        db.task.findMany({ where, orderBy: [{ dueAt: { sort: "asc", nulls: "last" } }, { updatedAt: "desc" }], take: 5, select: { id: true, title: true, dueAt: true } }),
      ]);
      data.techMember = { blockedTotal, blocked: rows.map((r) => ({ id: r.id, title: r.title, dueAt: r.dueAt ? day(r.dueAt) : null })) };
    }),

    run("finance", async () => {
      const [drafts, outstanding, overdue, expiring] = await Promise.all([
        db.salesInvoice.count({ where: { status: "DRAFT" } }),
        db.salesInvoice.count({ where: { status: { in: ["SENT", "PARTIALLY_PAID"] } } }),
        db.salesInvoice.count({ where: { status: { in: ["SENT", "PARTIALLY_PAID"] }, dueDate: { lt: t0 } } }),
        db.quotation.count({ where: { status: "SENT", validUntil: { lte: new Date(`${addDays(today, QUOTE_EXPIRY_DAYS)}T00:00:00Z`) } } }),
      ]);
      data.finance = { drafts, outstanding, overdue, expiring };
    }),

    // Counts only: no organisation, contact, owner or title is selected (same rule as app/pipeline/page.tsx).
    run("management", async () => {
      const { ackHours } = (await sla()).values;
      const [openLeads, unacknowledged, projects] = await Promise.all([
        db.lead.count({ where: { stage: { in: [...OPEN_STAGES] } } }),
        db.handover.count({ where: { leadId: { not: null }, status: "PENDING", sentAt: { lt: ackCutoff(now, ackHours) } } }),
        db.project.count({ where: { status: { in: [...OPEN_PROJECT_STATUSES] } } }),
      ]);
      data.management = { openLeads, unacknowledged, projects };
    }),
  ]);

  return data;
}
