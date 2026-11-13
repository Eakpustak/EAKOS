import { canAccessLead, type LeadViewer } from "./lead-stages";
import { canAccessHandover } from "./handovers";
import { canAccessProject } from "./projects";

/**
 * V3 slice 2.2: who may open a deal's page (docs/V3.md section 6: "a deal is visible to anyone who can already see the lead,
 * its handover, its project or its invoice"). Pure: no DB, no session. The server loads the rows, this decides.
 *
 * `canAccessDeal` is the UNION of the four existing rules and grants nothing of its own: it calls `canAccessLead`,
 * `canAccessHandover`, `canAccessProject`, and, for invoices, the same `finance.records.read` right the timeline reader uses
 * (the caller passes it in as `viewerCanReadFinance`). The Administrator role and plain department membership still grant nothing.
 *
 * `dealAccess` returns WHICH of the four opened the door, so the page shows each tab section only to the people the module behind it
 * would already show it to. A Technology receiver gets the handover and project sections but not the Sales call notes, the quotation or the invoices.
 */
export type DealViewer = LeadViewer;

/** The one stage in which Finance may open a deal that has no invoice yet. */
export const FINANCE_VISIBLE_STAGE = "COMPLETED" as const;

export type DealAccessInput = {
  lead: { ownerId: string; createdById: string; stage: string; heldFromStage?: string | null };
  handovers: { senderId: string; receiverId: string; fromDepartmentId: string; toDepartmentId: string }[];
  projects: { ownerId: string; createdById: string; departmentId: string; status: string; members?: { userId: string }[] }[];
  /** How many invoices the deal has. Finance readers see a deal through its invoices, or because it is COMPLETED and waiting to be invoiced. */
  invoiceCount: number;
};

export type DealAccess = { lead: boolean; handover: boolean; project: boolean; invoice: boolean; any: boolean };

export function dealAccess(u: DealViewer, d: DealAccessInput, viewerCanReadFinance: boolean): DealAccess {
  const lead = canAccessLead(u, d.lead);
  const handover = d.handovers.some((h) => canAccessHandover(u, h));
  const project = d.projects.some((p) => canAccessProject(u, p));
  // Finance opens a deal once it has an invoice, OR once delivery is complete (stage COMPLETED): that is the moment it must raise the first
  // invoice, and before this fix a deal with no invoice yet could not be opened by the one person who has to invoice it.
  // Earlier stages stay closed to Finance: a deal still in sales or delivery is not its business.
  const invoice = viewerCanReadFinance && (d.invoiceCount > 0 || d.lead.stage === FINANCE_VISIBLE_STAGE);
  return { lead, handover, project, invoice, any: lead || handover || project || invoice };
}

export function canAccessDeal(u: DealViewer, d: DealAccessInput, viewerCanReadFinance: boolean): boolean {
  return dealAccess(u, d, viewerCanReadFinance).any;
}

/** A short, stable reference for a deal. Deals have no stored number: this is derived from the id (the end of a cuid is the random part). */
export function dealRef(id: string): string {
  const tail = id.replace(/[^a-zA-Z0-9]/g, "").slice(-6).toUpperCase();
  return `D-${tail || "000000"}`;
}

export const DEAL_TABS = ["overview", "timeline", "scope", "delivery", "financials", "activity"] as const;
export type DealTab = (typeof DEAL_TABS)[number];
export const DEAL_TAB_LABEL: Record<DealTab, string> = {
  overview: "Overview", timeline: "Timeline", scope: "Scope and documents", delivery: "Delivery", financials: "Financials", activity: "Activity",
};

/** Own-property parse so `?tab=constructor` falls back to Overview. */
export function parseDealTab(v: string | undefined | null): DealTab {
  return (DEAL_TABS as readonly string[]).includes(v ?? "") ? (v as DealTab) : "overview";
}

/** Tabs this viewer may open. Overview and Timeline are always there (each shows only what the viewer may read); the rest follow access. */
export function visibleDealTabs(a: DealAccess): DealTab[] {
  return DEAL_TABS.filter((t) => {
    if (t === "scope") return a.lead || a.invoice;
    if (t === "delivery") return a.lead || a.handover || a.project;
    if (t === "financials") return a.invoice;
    if (t === "activity") return a.lead;
    return true;
  });
}
