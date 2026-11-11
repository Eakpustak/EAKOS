import { canAccessLead, handoverSentNote, handoverTimelineNote, INTERACTION_LABEL, type LeadViewer } from "./leads";
import { canAccessHandover } from "./handovers";
import { canAccessProject, projectEventText, projectStartedNote } from "./projects";
import { canReadDealQuotation, invoiceLeadNote, quotationLeadNote } from "./deal-links";
import { formatMoney } from "./expenses";

/**
 * V3 slice 2.1: one merged, newest-first history for a deal, built from the five event tables that already exist
 * (LeadInteraction, HandoverEvent, ProjectEvent, QuotationEvent, SalesInvoiceEvent). Nothing new is stored.
 *
 * Pure: no database, no session, no clock. `lib/deal-timeline-server.ts` loads the rows and calls `buildDealTimeline`.
 *
 * ACCESS (docs/V3.md section 6): every source is filtered by ITS OWN module's rule, never by access to the deal as a whole.
 *   - lead notes and stage changes ........ canAccessLead (owner, creator, Sales head)
 *   - a handover's events ................. canAccessHandover (sender, receiver, heads of both departments)
 *   - a project's events .................. canAccessProject (owner, creator, member, department head)
 *   - a quotation's events ................ finance.records.read (`viewerCanReadFinance`) OR the deal owner / Sales head (canReadDealQuotation)
 *   - an invoice's events ................. finance.records.read only
 * So a Technology receiver sees the handover and project history but not Sales' private call notes, and nobody sees an invoice they
 * could not already open. The Administrator role adds nothing (RULES 2.7). The caller passes `viewerCanReadFinance`, the result of
 * `can(user, "finance.records.read")`, so this file imports no permission catalogue.
 *
 * MIRRORS: the actions copy some events onto the lead's own timeline as NOTE lines (handover sent / accepted ..., project started,
 * quotation and invoice created). When the viewer can ALSO see the source event, the copy is dropped so the step shows once. The copy is
 * recognised by regenerating its exact text with the same helper that wrote it; if the wording ever changes, the match simply fails and
 * the line shows twice (never lost). A viewer who cannot see the source keeps the copy: it is how Sales learns the delivery outcome.
 */

export type TimelineSource = "lead" | "handover" | "project" | "quotation" | "invoice";

export type TimelineKind =
  | "call" | "email" | "meeting" | "note" | "stage" | "owner"
  | "handover" | "project" | "quotation" | "invoice";

export type TimelineEntry = {
  /** Stable across reloads: "<source>:<row id>". */
  key: string;
  at: Date;
  kind: TimelineKind;
  source: TimelineSource;
  /** Display name, or null for a system-written event with no person. */
  actor: string | null;
  title: string;
  detail: string | null;
  /** Page for the underlying record, only when THIS viewer may open it; otherwise null (never a dead link). */
  href: string | null;
};

// ---- Input rows (narrow, so the query wrapper selects only these columns) -------------------------------------------------------

type Person = { displayName: string } | null;

export type LeadRow = { id: string; ownerId: string; createdById: string; stage: string };
export type InteractionRow = { id: string; type: string; summary: string; occurredAt: Date; actor: Person };

export type HandoverEventRow = { id: string; type: string; detail: unknown; createdAt: Date; actor: Person };
export type ProjectEventRow = { id: string; type: string; fromStatus: string | null; toStatus: string | null; note: string | null; createdAt: Date; actor: Person };

export type ProjectRow = {
  id: string; name: string; ownerId: string; createdById: string; departmentId: string; status: string;
  owner: Person; members: { userId: string }[]; events: ProjectEventRow[];
};
export type HandoverRow = {
  id: string; title: string; senderId: string; receiverId: string; fromDepartmentId: string; toDepartmentId: string;
  receiver: Person; toDepartment: { name: string } | null; events: HandoverEventRow[]; project: ProjectRow | null;
};

export type QuotationEventRow = { id: string; action: string; comment: string | null; createdAt: Date; actor: Person };
export type QuotationRow = { id: string; number: string; events: QuotationEventRow[] };

export type InvoiceEventRow = { id: string; action: string; amountMinor: number | null; comment: string | null; createdAt: Date; actor: Person };
export type InvoiceRow = { id: string; number: string; currency: string; quotation: { number: string } | null; events: InvoiceEventRow[] };

export type DealTimelineInput = {
  viewer: LeadViewer;
  /** `can(viewer, "finance.records.read")`, decided by the caller. */
  viewerCanReadFinance: boolean;
  lead: LeadRow;
  interactions: InteractionRow[];
  handovers: HandoverRow[];
  quotations: QuotationRow[];
  invoices: InvoiceRow[];
};

// ---- Wording ------------------------------------------------------------------------------------------------------------------

const MAX_DETAIL = 500;
export const DEFAULT_LIMIT = 100;
export const MAX_LIMIT = 300;

const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);
const clipText = (s: string | null | undefined): string | null => {
  const t = (s ?? "").replace(/\s+/g, " ").trim();
  if (!t) return null;
  return t.length > MAX_DETAIL ? t.slice(0, MAX_DETAIL - 1) + "…" : t;
};

const INTERACTION_KIND: Record<string, TimelineKind> = {
  CALL: "call", EMAIL: "email", MEETING: "meeting", NOTE: "note", STAGE: "stage", OWNER: "owner",
};

const HANDOVER_TITLE: Record<string, string> = {
  created: "Delivery handover sent",
  deal_review: "Delivery handover flagged for review: its deal changed",
  accepted: "Delivery handover accepted",
  clarification_requested: "Clarification requested on the handover",
  clarification_answered: "Clarification answered",
  rejected: "Delivery handover rejected",
  completed: "Delivery handover completed",
  cancelled: "Delivery handover cancelled",
  project_created: "Delivery project started",
  receiver_changed: "Handover receiver changed",
};

const QUOTATION_TITLE: Record<string, string> = {
  create: "created", edit: "edited", send: "sent to the client", accept: "accepted by the client",
  reject: "rejected by the client", convert: "converted to an invoice",
};
const INVOICE_TITLE: Record<string, string> = {
  create: "drafted", edit: "edited", send: "sent to the client", pay: "payment recorded", cancel: "cancelled",
};

/** Own-property lookup, so an action called "toString" is shown as itself instead of resolving to a prototype member. */
function label(map: Record<string, string>, key: string): string {
  return has(map, key) ? map[key] : key;
}

const name = (p: Person) => p?.displayName ?? null;

function handoverText(detail: unknown): string | null {
  if (detail && typeof detail === "object" && "text" in detail) {
    const t = (detail as { text?: unknown }).text;
    return typeof t === "string" ? clipText(t) : null;
  }
  return null;
}

// ---- Builder ------------------------------------------------------------------------------------------------------------------

export function buildDealTimeline(input: DealTimelineInput, limit: number = DEFAULT_LIMIT): TimelineEntry[] {
  const { viewer, lead } = input;
  const cap = Number.isInteger(limit) && limit > 0 ? Math.min(limit, MAX_LIMIT) : DEFAULT_LIMIT;

  const leadVisible = canAccessLead(viewer, lead);
  const quotesVisible = input.viewerCanReadFinance || canReadDealQuotation(viewer, lead);
  const invoicesVisible = input.viewerCanReadFinance;

  const source: TimelineEntry[] = [];
  /** Exact copies of lines that the actions also wrote onto the lead timeline, for the source events the viewer can see. */
  const mirrors = new Set<string>();

  for (const h of input.handovers) {
    if (canAccessHandover(viewer, h)) {
      for (const e of h.events) {
        const text = handoverText(e.detail);
        source.push({
          key: `handover:${e.id}`, at: e.createdAt, kind: "handover", source: "handover", actor: name(e.actor),
          title: label(HANDOVER_TITLE, e.type), detail: text, href: `/handovers/${h.id}`,
        });
        const actorName = e.actor?.displayName;
        if (actorName) {
          const note = handoverTimelineNote(e.type, h.title, actorName, handoverRawText(e.detail));
          if (note) mirrors.add(note);
          if (e.type === "created" && h.receiver && h.toDepartment) mirrors.add(handoverSentNote(h.title, h.receiver.displayName, h.toDepartment.name));
        }
      }
    }
    // A project is found through its handover but is judged on its own: a project member who is not on the handover still sees it,
    // and someone on the handover who cannot open the project does not.
    const p = h.project;
    if (p && canAccessProject(viewer, p)) {
      for (const e of p.events) {
        source.push({
          key: `project:${e.id}`, at: e.createdAt, kind: "project", source: "project", actor: name(e.actor),
          title: projectEventText(e), detail: clipText(e.note), href: `/projects/${p.id}`,
        });
        if (e.type === "created" && p.owner) mirrors.add(projectStartedNote(p.name, p.owner.displayName));
      }
    }
  }

  if (quotesVisible) {
    for (const q of input.quotations) {
      for (const e of q.events) {
        source.push({
          key: `quotation:${e.id}`, at: e.createdAt, kind: "quotation", source: "quotation", actor: name(e.actor),
          title: `Quotation ${q.number} ${label(QUOTATION_TITLE, e.action)}`, detail: clipText(e.comment),
          // The detail page is Finance-only for non-drafts; the deal owner can open it too (canReadDealQuotation).
          href: `/quotations/${q.id}`,
        });
        const actorName = e.actor?.displayName;
        if (actorName && e.action === "create") {
          mirrors.add(quotationLeadNote(q.number, actorName, false));
          mirrors.add(quotationLeadNote(q.number, actorName, true));
        }
      }
    }
  }

  if (invoicesVisible) {
    for (const inv of input.invoices) {
      for (const e of inv.events) {
        const paid = e.action === "pay" && e.amountMinor ? ` (${formatMoney(e.amountMinor, inv.currency)})` : "";
        source.push({
          key: `invoice:${e.id}`, at: e.createdAt, kind: "invoice", source: "invoice", actor: name(e.actor),
          title: `Invoice ${inv.number} ${label(INVOICE_TITLE, e.action)}${paid}`, detail: clipText(e.comment), href: `/sales-invoices/${inv.id}`,
        });
        const actorName = e.actor?.displayName;
        if (actorName && e.action === "create") mirrors.add(invoiceLeadNote(inv.number, actorName, inv.quotation?.number ?? null));
      }
    }
  }

  const leadEntries: TimelineEntry[] = [];
  if (leadVisible) {
    for (const i of input.interactions) {
      if (i.type === "NOTE" && mirrors.has(i.summary)) continue; // the source event above says the same thing
      const kind = has(INTERACTION_KIND, i.type) ? INTERACTION_KIND[i.type] : "note";
      leadEntries.push({
        key: `lead:${i.id}`, at: i.occurredAt, kind, source: "lead", actor: name(i.actor),
        title: label(INTERACTION_LABEL, i.type), detail: clipText(i.summary), href: null,
      });
    }
  }

  const all = [...leadEntries, ...source];
  // Newest first; ties broken by key so the order never changes between reloads.
  all.sort((a, b) => b.at.getTime() - a.at.getTime() || (a.key < b.key ? 1 : a.key > b.key ? -1 : 0));
  return all.slice(0, cap);
}

/** The reason text exactly as the handover action received it, so the regenerated mirror note matches the stored one. */
function handoverRawText(detail: unknown): string | null {
  if (detail && typeof detail === "object" && "text" in detail) {
    const t = (detail as { text?: unknown }).text;
    return typeof t === "string" ? t : null;
  }
  return null;
}

/** Which sources a viewer can see at all, for an empty-state message ("nothing you can see yet"). */
export function visibleSources(input: Pick<DealTimelineInput, "viewer" | "viewerCanReadFinance" | "lead" | "handovers">): TimelineSource[] {
  const out: TimelineSource[] = [];
  if (canAccessLead(input.viewer, input.lead)) out.push("lead");
  if (input.handovers.some((h) => canAccessHandover(input.viewer, h))) out.push("handover");
  if (input.handovers.some((h) => h.project && canAccessProject(input.viewer, h.project))) out.push("project");
  if (input.viewerCanReadFinance || canReadDealQuotation(input.viewer, input.lead)) out.push("quotation");
  if (input.viewerCanReadFinance) out.push("invoice");
  return out;
}
