import { db } from "./db";
import { can } from "./permissions";
import { buildDealTimeline, DEFAULT_LIMIT, MAX_LIMIT, type TimelineEntry } from "./deal-timeline";

/**
 * V3 slice 2.1: load one deal's history for one viewer. A thin wrapper: every access decision is in `buildDealTimeline`
 * (see lib/deal-timeline.ts), so this file only reads rows. It performs NO deal-level access check of its own: the deal page
 * (slice 2.2) decides whether the viewer may open the deal at all (`canAccessDeal`) and shows the same "not found" for a missing
 * and a forbidden id. Here, a missing deal and a deal the viewer can see nothing of both give an empty list, so the two cannot be told apart.
 *
 * The rows are read in one query, newest first, at most `limit` per source parent (the event tables are indexed on (parentId, createdAt),
 * and `interactions` on (leadId, occurredAt)). The builder then trims the merged list to `limit`.
 */
type Viewer = Parameters<typeof can>[0];

const actor = { select: { displayName: true } } as const;

export async function loadDealTimeline(viewer: Viewer, leadId: string, limit: number = DEFAULT_LIMIT): Promise<TimelineEntry[]> {
  const take = Number.isInteger(limit) && limit > 0 ? Math.min(limit, MAX_LIMIT) : DEFAULT_LIMIT;

  const lead = await db.lead.findUnique({
    where: { id: leadId },
    select: {
      id: true, ownerId: true, createdById: true, stage: true,
      interactions: { orderBy: { occurredAt: "desc" }, take, select: { id: true, type: true, summary: true, occurredAt: true, actor } },
      handovers: {
        orderBy: { createdAt: "desc" },
        select: {
          id: true, title: true, senderId: true, receiverId: true, fromDepartmentId: true, toDepartmentId: true,
          receiver: actor, toDepartment: { select: { name: true } },
          events: { orderBy: { createdAt: "desc" }, take, select: { id: true, type: true, detail: true, createdAt: true, actor } },
          project: {
            select: {
              id: true, name: true, ownerId: true, createdById: true, departmentId: true, status: true, owner: actor,
              members: { select: { userId: true } },
              events: { orderBy: { createdAt: "desc" }, take, select: { id: true, type: true, fromStatus: true, toStatus: true, note: true, createdAt: true, actor } },
            },
          },
        },
      },
      quotations: {
        orderBy: { createdAt: "desc" },
        select: { id: true, number: true, events: { orderBy: { createdAt: "desc" }, take, select: { id: true, action: true, comment: true, createdAt: true, actor } } },
      },
      invoices: {
        orderBy: { createdAt: "desc" },
        select: {
          id: true, number: true, currency: true, quotation: { select: { number: true } },
          events: { orderBy: { createdAt: "desc" }, take, select: { id: true, action: true, amountMinor: true, comment: true, createdAt: true, actor } },
        },
      },
    },
  });
  if (!lead) return [];

  return buildDealTimeline(
    {
      viewer,
      viewerCanReadFinance: can(viewer, "finance.records.read"),
      lead: { id: lead.id, ownerId: lead.ownerId, createdById: lead.createdById, stage: lead.stage },
      interactions: lead.interactions,
      handovers: lead.handovers,
      quotations: lead.quotations,
      invoices: lead.invoices,
    },
    take,
  );
}
