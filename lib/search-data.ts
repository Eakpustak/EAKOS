import { db } from "./db";
import {
  decisionsWhere, documentsWhere, hitHref, hubWhere, humanize, incidentsWhere, joinDetail, peopleWhere, projectsWhere,
  quotationsWhere, salesInvoicesWhere, vendorRecordsWhere, type SearchGroup, type SearchHit, type SearchViewer,
} from "./search";
import { dealHitTitle, dealsWhere } from "./deal-search";
import { decisionPlaceLabel } from "./decisions";
import { can } from "./permissions";
import { dealRef } from "./deal-access";
import { stageLabel } from "./lead-stages";

/**
 * Runs ONE group's query. Only call it for a group in `allowedGroups(user)`: the role gate lives there, the row filter in `lib/search.ts`.
 * Selects are deliberately narrow: titles and short labels only, never amounts, bodies, notes, emails or phone numbers.
 */
export async function searchGroup(group: SearchGroup, u: SearchViewer, q: string, skip: number, take: number): Promise<{ total: number; hits: SearchHit[] }> {
  const hit = (id: string, title: string, detail: string): SearchHit => ({ id, title, detail, href: hitHref(group, id) });
  switch (group) {
    case "people": {
      const where = peopleWhere(q);
      const [total, rows] = await Promise.all([
        db.user.count({ where }),
        db.user.findMany({ where, orderBy: { displayName: "asc" }, skip, take, select: { id: true, displayName: true, designation: true } }),
      ]);
      return { total, hits: rows.map((r) => hit(r.id, r.displayName, joinDetail(r.designation))) };
    }
    case "projects": {
      const where = projectsWhere(u, q);
      const [total, rows] = await Promise.all([
        db.project.count({ where }),
        db.project.findMany({ where, orderBy: { updatedAt: "desc" }, skip, take, select: { id: true, name: true, status: true, department: { select: { name: true } } } }),
      ]);
      return { total, hits: rows.map((r) => hit(r.id, r.name, joinDetail(humanize(r.status), r.department.name))) };
    }
    case "decisions": {
      const where = decisionsWhere(u, q);
      const [total, rows] = await Promise.all([
        db.decision.count({ where }),
        db.decision.findMany({ where, orderBy: [{ decidedOn: "desc" }, { createdAt: "desc" }], skip, take, select: { id: true, title: true, scope: true, department: { select: { name: true } }, project: { select: { name: true } }, replacedBy: { select: { id: true } } } }),
      ]);
      return { total, hits: rows.map((r) => hit(r.id, r.title, joinDetail(decisionPlaceLabel(r), r.replacedBy ? "Replaced" : null))) };
    }
    case "deals": {
      const finance = can(u, "finance.records.read");
      const where = dealsWhere(u, q, finance);
      const [total, rows] = await Promise.all([
        db.lead.count({ where }),
        db.lead.findMany({ where, orderBy: { lastActivityAt: "desc" }, skip, take,
          select: {
            id: true, organizationName: true, stage: true, heldFromStage: true, ownerId: true, createdById: true, _count: { select: { invoices: true } },
            handovers: { orderBy: { createdAt: "desc" }, take: 5, select: { title: true, project: { select: { name: true } } } },
          },
        }),
      ]);
      return { total, hits: rows.map((r) => hit(r.id, dealHitTitle(u, { ...r, invoiceCount: r._count.invoices }, finance), joinDetail(dealRef(r.id), stageLabel(r.stage)))) };
    }
    case "documents": {
      const where = documentsWhere(u, q);
      const [total, rows] = await Promise.all([
        db.employeeDocument.count({ where }),
        db.employeeDocument.findMany({ where, orderBy: { createdAt: "desc" }, skip, take, select: { id: true, fileName: true, kind: true, subject: { select: { displayName: true } } } }),
      ]);
      return { total, hits: rows.map((r) => hit(r.id, r.fileName, joinDetail(r.subject.displayName, humanize(r.kind)))) };
    }
    case "hub": {
      const where = hubWhere(u, q);
      const [total, rows] = await Promise.all([
        db.contentItem.count({ where }),
        db.contentItem.findMany({ where, orderBy: { updatedAt: "desc" }, skip, take, select: { id: true, title: true, type: true, status: true } }),
      ]);
      return { total, hits: rows.map((r) => hit(r.id, r.title, joinDetail(humanize(r.type), r.status === "PUBLISHED" ? null : humanize(r.status)))) };
    }
    case "sales-invoices": {
      const where = salesInvoicesWhere(q);
      const [total, rows] = await Promise.all([
        db.salesInvoice.count({ where }),
        db.salesInvoice.findMany({ where, orderBy: { createdAt: "desc" }, skip, take, select: { id: true, number: true, status: true, client: { select: { name: true } } } }),
      ]);
      return { total, hits: rows.map((r) => hit(r.id, r.number, joinDetail(r.client.name, humanize(r.status)))) };
    }
    case "quotations": {
      const where = quotationsWhere(q);
      const [total, rows] = await Promise.all([
        db.quotation.count({ where }),
        db.quotation.findMany({ where, orderBy: { createdAt: "desc" }, skip, take, select: { id: true, number: true, status: true, client: { select: { name: true } } } }),
      ]);
      return { total, hits: rows.map((r) => hit(r.id, r.number, joinDetail(r.client.name, humanize(r.status)))) };
    }
    case "vendor-records": {
      const where = vendorRecordsWhere(q);
      const [total, rows] = await Promise.all([
        db.financeRecord.count({ where }),
        db.financeRecord.findMany({ where, orderBy: { createdAt: "desc" }, skip, take, select: { id: true, reference: true, kind: true, status: true, vendor: { select: { name: true } } } }),
      ]);
      return { total, hits: rows.map((r) => hit(r.id, r.reference, joinDetail(r.vendor.name, humanize(r.kind), humanize(r.status)))) };
    }
    case "incidents": {
      const where = incidentsWhere(q);
      const [total, rows] = await Promise.all([
        db.incident.count({ where }),
        db.incident.findMany({ where, orderBy: { createdAt: "desc" }, skip, take, select: { id: true, title: true, severity: true, status: true } }),
      ]);
      return { total, hits: rows.map((r) => hit(r.id, r.title, joinDetail(humanize(r.severity), humanize(r.status)))) };
    }
  }
}
