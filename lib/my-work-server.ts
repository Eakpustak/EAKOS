import { db } from "./db";
import { hasRead } from "./content-ack";
import { feasibilityKindsFor } from "./feasibility";
import { can } from "./permissions";
import { ackPending } from "./task-ack";
import { todayStr, visibleTaskWhere, OPEN_STATUSES } from "./tasks";
import { ackCutoff } from "./handovers";
import { loadSla } from "./sla-server";
import { visibleLeadWhere } from "./leads";
import { OPEN_STAGES } from "./lead-stages";
import { loadQueueCounts } from "./approvals-server";
import { addDays } from "./notification-center";
import { canViewAssets } from "./assets";
import { DONE_STATUSES } from "./incidents";
import { blockerItems, currentProjectBlocker, taskBlockedReason, type BlockedDealRow } from "./blockers";
import { isProjectOpen } from "./projects";
import {
  QUOTE_EXPIRY_DAYS, approvalItems, feasibilityItems, followUpItems, handoverItems, incidentItems, myWork, overdueInvoiceItems, quoteItems, readItems, reviewItems, taskItems, toInvoiceItems, meetingItems, type WorkItem,
} from "./my-work";
import { visibleMeetingWhere } from "./meetings";

/**
 * V3 slice 3.1: loads the viewer's My Work. Read-only. Every source uses the filter its own module already uses for the viewer
 * (`visibleTaskWhere`, `visibleLeadWhere`, `leaveReviewWhere`, `expenseWhere`, `purchaseWhere`, the finance right), and the personal
 * ones (handovers, incidents) are restricted to the viewer's own id, so this adds no way to see anything new. A source that fails to
 * load is skipped and named in `failed`, so one broken query does not blank the whole list (RULES: failure states).
 */
type Viewer = Parameters<typeof can>[0] & Parameters<typeof visibleLeadWhere>[0] & Parameters<typeof visibleTaskWhere>[0];

export async function loadMyWork(viewer: Viewer, now: Date = new Date()): Promise<{ items: WorkItem[]; failed: string[] }> {
  const today = todayStr();
  const finance = can(viewer, "finance.records.read");
  const failed: string[] = [];
  const part = async (name: string, f: () => Promise<WorkItem[]>): Promise<WorkItem[]> => {
    try { return await f(); } catch { failed.push(name); return []; }
  };

  const parts = await Promise.all([
    part("handovers", async () => handoverItems(
      await db.handover.findMany({
        where: { OR: [{ receiverId: viewer.id, status: "PENDING" }, { senderId: viewer.id, status: "CLARIFICATION_REQUESTED" }] },
        take: 50, select: { id: true, title: true, status: true, sentAt: true, senderId: true, receiverId: true },
      }), viewer.id, ackCutoff(now, (await loadSla()).values.ackHours))),

    part("follow-ups", async () => followUpItems(
      await db.lead.findMany({
        where: { AND: [visibleLeadWhere(viewer), { ownerId: viewer.id, stage: { in: [...OPEN_STAGES] }, nextFollowUpAt: { lte: new Date(`${today}T00:00:00Z`) } }] },
        take: 50, select: { id: true, organizationName: true, stage: true, nextFollowUpAt: true, lastActivityAt: true },
      }), today)),

    part("tasks", async () => taskItems(
      (await db.task.findMany({
        where: { AND: [visibleTaskWhere(viewer), { assigneeId: viewer.id, status: { in: [...OPEN_STATUSES] } }] },
        // The newest status event holds the reason a blocked task was blocked (slice 4.3); one row per task.
        take: 100, select: { id: true, title: true, status: true, dueAt: true, updatedAt: true, ackRequired: true, acknowledgedAt: true, events: { where: { type: "status" }, orderBy: { createdAt: "desc" }, take: 1, select: { detail: true } } },
      })).map(({ events, ...t }) => ({ ...t, ackPending: ackPending(t), blockedReason: taskBlockedReason(t.status, events[0]?.detail) })), today)),

    part("reviews", async () => reviewItems(await db.task.findMany({
      where: { AND: [visibleTaskWhere(viewer), { reviewerId: viewer.id, status: "IN_REVIEW" }] }, orderBy: { updatedAt: "asc" }, take: 50, select: { id: true, title: true, updatedAt: true },
    }))),

    feasibilityKindsFor(viewer).length ? part("feasibility", async () => feasibilityItems(await db.feasibilityCheck.findMany({
      where: { kind: { in: feasibilityKindsFor(viewer) }, status: "PENDING", requestedById: { not: viewer.id } }, orderBy: { createdAt: "asc" }, take: 50, select: { id: true, createdAt: true },
    }))) : Promise.resolve([]),

    part("reading", async () => {
      const mine = viewer.memberships.map((m) => m.departmentId);
      const rows = await db.contentItem.findMany({
        where: { status: "PUBLISHED", ackFromVersion: { not: null }, OR: [{ audienceScope: "ALL" }, { audiences: { some: { departmentId: { in: mine } } } }] },
        orderBy: { publishedAt: "desc" }, take: 100,
        select: { id: true, title: true, publishedAt: true, updatedAt: true, ackFromVersion: true, acknowledgements: { where: { userId: viewer.id }, orderBy: { version: "desc" }, take: 1, select: { version: true } } },
      });
      return readItems(rows.filter((c) => !hasRead(c, c.acknowledgements[0]?.version ?? null)));
    }),

    // V3 slice 4.3: delivery blocked on a deal this person owns. Sales cannot open the project, so this reads only the one blocker line.
    part("blockers", async () => {
      const leads = await db.lead.findMany({
        where: { AND: [visibleLeadWhere(viewer), { ownerId: viewer.id, stage: "DELIVERY" }] },
        take: 50,
        select: {
          id: true, organizationName: true,
          handovers: {
            take: 10,
            select: {
              project: {
                select: {
                  id: true, status: true,
                  events: { where: { type: { in: ["blocker", "blocker_cleared"] } }, orderBy: { createdAt: "desc" }, take: 1, select: { type: true, note: true, createdAt: true } },
                },
              },
            },
          },
        },
      });
      const rows: BlockedDealRow[] = leads.flatMap((l) => l.handovers.flatMap((h) => {
        const p = h.project;
        if (!p || !isProjectOpen(p.status)) return [];
        const b = currentProjectBlocker(p.events);
        return b ? [{ leadId: l.id, projectId: p.id, organizationName: l.organizationName, reason: b.reason, since: b.since }] : [];
      }));
      return blockerItems(rows, now);
    }),

    part("approvals", async () => {
      const { queues, counts } = await loadQueueCounts(viewer);
      return approvalItems(queues, counts, now);
    }),

    finance ? part("quotations", async () => quoteItems(
      (await db.quotation.findMany({
        where: { status: "SENT", validUntil: { lte: new Date(`${addDays(today, QUOTE_EXPIRY_DAYS)}T00:00:00Z`) } },
        take: 50, select: { id: true, number: true, status: true, validUntil: true, client: { select: { name: true } } },
      })).map((q) => ({ ...q, clientName: q.client.name })), today)) : Promise.resolve([]),

    finance ? part("invoices", async () => overdueInvoiceItems(
      (await db.salesInvoice.findMany({
        where: { status: { in: ["SENT", "PARTIALLY_PAID"] }, dueDate: { lt: new Date(`${today}T00:00:00Z`) } },
        take: 50, select: { id: true, number: true, status: true, dueDate: true, client: { select: { name: true } } },
      })).map((i) => ({ ...i, clientName: i.client.name })), today)) : Promise.resolve([]),

    part("meetings", async () => meetingItems(
      (await db.meeting.findMany({
        where: { AND: [visibleMeetingWhere(viewer), { status: "SCHEDULED" }] }, orderBy: { startsAt: "asc" }, take: 50,
        select: { id: true, title: true, status: true, startsAt: true, endsAt: true, organizerId: true, participants: { where: { userId: viewer.id }, select: { response: true } } },
      })).map((m) => ({ ...m, myResponse: m.participants[0]?.response ?? null })), viewer.id, now)),

    // Deals finished by Technology and waiting for their first issued invoice. Same readers as the invoice list above.
    finance ? part("to-invoice", async () => toInvoiceItems(
      (await db.lead.findMany({
        where: { stage: "COMPLETED", invoices: { none: { status: { in: ["SENT", "PARTIALLY_PAID", "PAID"] } } } },
        orderBy: { lastActivityAt: "asc" }, take: 50,
        select: { id: true, organizationName: true, lastActivityAt: true, invoices: { where: { status: "DRAFT" }, select: { id: true } } },
      })).map((d) => ({ id: d.id, organizationName: d.organizationName, lastActivityAt: d.lastActivityAt, draftInvoices: d.invoices.length })), today)) : Promise.resolve([]),

    canViewAssets(viewer) ? part("incidents", async () => incidentItems(
      await db.incident.findMany({
        where: { assigneeId: viewer.id, status: { notIn: [...DONE_STATUSES] } },
        take: 50, select: { id: true, title: true, severity: true, createdAt: true },
      }))) : Promise.resolve([]),
  ]);

  return { items: myWork(parts, today), failed };
}
