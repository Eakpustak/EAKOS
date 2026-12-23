import { clientNameKey, validateClient } from "./clients";
import { QUOTING_STAGES } from "./lead-stages";
import { MAX_SUMMARY, canManageLead, type LeadViewer } from "./leads";

/**
 * V3 slice 1.1: the rules that link one deal's records (Lead -> Client -> Quotation -> Invoice / Project).
 * Pure: no DB, no session. The server actions load the rows, call these, then write inside one transaction.
 *
 * Decisions (docs/V3.md section 4.2 and 5; MEMORY.md "V3 slice 1.1"):
 *  - A quotation may be made for a lead only by someone who can MANAGE that lead (owner or Sales head), and only
 *    while the lead is qualified and not yet won (QUOTING_STAGES).
 *  - One deal, one client. The first quotation links the lead to a client (existing, matched by nameKey, or created
 *    from the lead's own details). After that every quotation for the deal must use that client. Set once, never silently replaced.
 *  - An invoice's lead and project links must agree with each other and with the deal's client.
 */

/** Sentinel option value on the quotation form: "create the client from this deal's details". Never a real id. */
export const LEAD_CLIENT = "__lead__";

export const QUOTE_FROM_LEAD_STAGES = QUOTING_STAGES;

export type DealLead = {
  id: string;
  ownerId: string;
  createdById: string;
  stage: string;
  organizationName: string;
  contactEmail: string | null;
  contactPhone: string | null;
  clientId: string | null;
};

export type Refusal = { ok: false; message: string };

/** May this person start a quotation for this lead? (Server re-checks; the lead page only uses it to show a link.) */
export function canQuoteLead(u: LeadViewer, l: Pick<DealLead, "ownerId" | "createdById" | "stage">): { ok: true } | Refusal {
  if (!canManageLead(u, l)) return { ok: false, message: "Only the deal's owner or the Sales head can make a quotation for it." };
  if (!(QUOTE_FROM_LEAD_STAGES as readonly string[]).includes(l.stage)) {
    return { ok: false, message: "A quotation can be made once the deal is qualified, and until it is won or lost." };
  }
  return { ok: true };
}

/**
 * V3 slice 1.1 decision: the person who owns the deal makes its quotation (docs/V3.md section 4.2), so they may open and print it
 * and edit it while it is still a DRAFT. Finance (finance.records.*) keeps send, accept, reject and convert, and sees every quotation.
 * Decided on the loaded deal; a quotation with no deal (`lead` null) is Finance-only, exactly as before.
 */
export function canReadDealQuotation(u: LeadViewer, lead: Pick<DealLead, "ownerId" | "createdById" | "stage"> | null): boolean {
  return !!lead && canManageLead(u, lead);
}
export function canEditDealQuotation(u: LeadViewer, q: { status: string }, lead: Pick<DealLead, "ownerId" | "createdById" | "stage"> | null): boolean {
  return q.status === "DRAFT" && !!lead && canQuoteLead(u, lead).ok;
}

/** Client details taken from the lead, run through the normal client validation so a bad name never reaches the database. */
export function clientFromLead(l: Pick<DealLead, "organizationName" | "contactEmail" | "contactPhone">) {
  return validateClient({ name: l.organizationName, email: l.contactEmail ?? "", phone: l.contactPhone ?? "", address: "", taxId: "" });
}

export type DealClientPlan =
  | { ok: true; kind: "existing"; clientId: string; linkLead: boolean }
  | { ok: true; kind: "create"; client: Extract<ReturnType<typeof clientFromLead>, { ok: true }>; linkLead: true };

/**
 * Which client does a quotation for this lead use?
 *  - lead already has a client: only that client is allowed;
 *  - otherwise the chosen existing client (and the lead is linked to it), or LEAD_CLIENT:
 *    reuse an active client with the same name key, refuse a deactivated one, else create one from the lead.
 * `matched` is the client whose nameKey equals the lead's organisation name key (looked up by the caller), or null.
 */
export function resolveDealClient(
  l: DealLead,
  chosenClientId: string,
  matched: { id: string; status: string } | null,
): DealClientPlan | Refusal {
  if (l.clientId) {
    if (chosenClientId !== l.clientId && chosenClientId !== LEAD_CLIENT) {
      return { ok: false, message: "This deal already belongs to a client. The quotation must use that client." };
    }
    return { ok: true, kind: "existing", clientId: l.clientId, linkLead: false };
  }
  if (chosenClientId !== LEAD_CLIENT) return { ok: true, kind: "existing", clientId: chosenClientId, linkLead: true };
  if (matched) {
    if (matched.status !== "ACTIVE") return { ok: false, message: "A client with this name exists but is deactivated. Reactivate it under Clients, then try again." };
    return { ok: true, kind: "existing", clientId: matched.id, linkLead: true };
  }
  const c = clientFromLead(l);
  if (!c.ok) return { ok: false, message: `The deal's details cannot make a client (${c.error.replace(/\.$/, "")}). Choose an existing client instead.` };
  return { ok: true, kind: "create", client: c, linkLead: true };
}

/** Name key used to look up an existing client for a lead. Same normalisation as the unique `Client.nameKey`. */
export function leadClientKey(organizationName: string): string {
  return clientNameKey(organizationName.replace(/\s+/g, " ").trim());
}

export type InvoiceLinkInput = {
  leadId: string | null;
  projectId: string | null;
  clientId: string;
  /** The row for `effectiveLeadId(...)`: the lead asked for, or the one the project came from. Null when none was found. */
  lead: { id: string; clientId: string | null } | null;
  /** The project row, when `projectId` was given and found, with the lead its handover came from (null when it has none). */
  project: { id: string; handoverLeadId: string | null } | null;
};

/** Which lead a new invoice belongs to: the one named, else the one its project was delivered for. The caller loads that row. */
export function effectiveLeadId(leadId: string | null, project: { handoverLeadId: string | null } | null): string | null {
  return leadId || project?.handoverLeadId || null;
}

/**
 * Validates the links a new sales invoice asks for and returns the ones to store.
 * A project alone fills in its deal; a lead and a project must belong together; the invoice client must be the deal's client.
 */
export function checkInvoiceLinks(i: InvoiceLinkInput): { ok: true; leadId: string | null; projectId: string | null } | Refusal {
  const unavailable: Refusal = { ok: false, message: "That deal or project is not available." };
  if (i.projectId && !i.project) return unavailable;
  if (i.project && i.leadId && i.project.handoverLeadId !== i.leadId) return { ok: false, message: "That project does not belong to that deal." };
  const wanted = effectiveLeadId(i.leadId, i.project);
  if (wanted && (!i.lead || i.lead.id !== wanted)) return unavailable;
  if (i.lead?.clientId && i.lead.clientId !== i.clientId) return { ok: false, message: "This deal belongs to a different client. The invoice must use that client." };
  return { ok: true, leadId: wanted, projectId: i.project?.id ?? null };
}

/** When a deal has exactly one delivery project, an invoice converted from its quotation links to it; otherwise no guess. */
export function soleProjectId(projectIds: readonly string[]): string | null {
  const unique = [...new Set(projectIds)];
  return unique.length === 1 ? unique[0] : null;
}

// ---- Lead timeline notes (one line per linked record, same style as the delivery-handover notes) -------------

const clip = (s: string) => (s.length > MAX_SUMMARY ? s.slice(0, MAX_SUMMARY - 1) + "…" : s);

export function quotationLeadNote(number: string, actorName: string, createdClient: boolean): string {
  return clip(`Quotation ${number} created by ${actorName}${createdClient ? "; a client record was created from this deal" : ""}.`);
}
export function invoiceLeadNote(number: string, actorName: string, viaQuotation: string | null): string {
  return clip(`Invoice ${number} drafted by ${actorName}${viaQuotation ? ` from quotation ${viaQuotation}` : ""}.`);
}
