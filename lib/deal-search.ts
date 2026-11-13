import type { Prisma } from "@prisma/client";
import { canAccessLead, type LeadViewer } from "./lead-stages";
import { visibleLeadWhere } from "./leads";
import { searchWhere as leadTermWhere } from "./lead-search";
import { visibleHandoverWhere } from "./handovers";
import { visibleProjectWhere } from "./projects";
import { FINANCE_VISIBLE_STAGE } from "./deal-access";

/**
 * V3 slice 3.3: find a DEAL (a lead and everything linked to it) by client, deal number, project name or invoice number. Pure: query text in,
 * Prisma filter out, so the access rules are unit tested.
 *
 * THE RULE (docs/V3.md section 6, same as the deal page): a deal may be found only through a door the viewer could already open it by,
 * and a typed word may match only a field that door already shows them. So the filter is an OR of four branches, each of the form
 * `access AND term`, never `term` alone:
 *  - lead door:     the Leads page's own filter; terms = company, contact, email, phone, client name, deal number.
 *  - handover door: the Handovers page's own filter; terms = the handover title, deal number.
 *  - project door:  the Projects page's own filter, applied to the PROJECT that is matched; terms = that project's name, deal number.
 *  - invoice door:  only with the finance right and only deals that have an invoice; terms = invoice number, client name, company, deal number.
 * So a Technology receiver cannot find a deal by its client, and a Sales owner cannot find it by an invoice number they cannot read.
 * The Administrator role and plain department membership open no door (RULES 2.7).
 */
export type DealSearchViewer = LeadViewer;

const ci = (q: string) => ({ contains: q, mode: "insensitive" as const });

/** "D-AB12CD" (as shown on the deal page) -> "AB12CD". The prefix is required so ordinary words never match ids. Null for anything else. */
export function parseDealRef(q: string): string | null {
  const m = /^d-([a-z0-9]{3,6})$/i.exec(q.trim());
  return m ? m[1] : null;
}

export function dealsWhere(u: DealSearchViewer, q: string, viewerCanReadFinance: boolean): Prisma.LeadWhereInput {
  const tail = parseDealRef(q);
  const ref: Prisma.LeadWhereInput[] = tail ? [{ id: { endsWith: tail, mode: "insensitive" } }] : [];
  const visibleHandover = visibleHandoverWhere(u);
  const visibleProject = visibleProjectWhere(u);

  const branches: Prisma.LeadWhereInput[] = [
    // Lead door.
    { AND: [visibleLeadWhere(u), { OR: [leadTermWhere(q) ?? { id: { in: [] } }, { client: { name: ci(q) } }, ...ref] }] },
    // Handover door.
    { OR: [
      { handovers: { some: { AND: [visibleHandover, { title: ci(q) }] } } },
      ...ref.map((r) => ({ AND: [{ handovers: { some: visibleHandover } }, r] })),
    ] },
    // Project door: the matched project itself must be one the viewer may open.
    { OR: [
      { handovers: { some: { project: { is: { AND: [visibleProject, { name: ci(q) }] } } } } },
      ...ref.map((r) => ({ AND: [{ handovers: { some: { project: { is: visibleProject } } } }, r] })),
    ] },
  ];
  if (viewerCanReadFinance) {
    // Invoice door: Finance readers reach a deal through its invoices, or because it is COMPLETED and waiting for its first invoice
    // (the same rule as `dealAccess`). A deal in any other stage with no invoice gives them nothing.
    branches.push({ AND: [{ OR: [{ invoices: { some: {} } }, { stage: FINANCE_VISIBLE_STAGE }] }, { OR: [{ invoices: { some: { number: ci(q) } } }, { client: { name: ci(q) } }, { organizationName: ci(q) }, ...ref] }] });
  }
  return { OR: branches };
}

export type DealHitRow = {
  id: string; organizationName: string; stage: string; heldFromStage: string | null; ownerId: string; createdById: string;
  invoiceCount: number;
  handovers: { title: string; project: { name: string } | null }[];
};

/**
 * The title a result shows. The company name only for people who may already see it on the deal page (lead door or invoice door);
 * a Technology receiver gets the handover title, then the project name, exactly like the deal page header.
 */
export function dealHitTitle(u: DealSearchViewer, row: DealHitRow, viewerCanReadFinance: boolean): string {
  const nameVisible = canAccessLead(u, row) || (viewerCanReadFinance && (row.invoiceCount > 0 || row.stage === FINANCE_VISIBLE_STAGE));
  if (nameVisible) return row.organizationName;
  return row.handovers[0]?.title ?? row.handovers.find((h) => h.project)?.project?.name ?? "Delivery";
}
