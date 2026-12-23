import { DEPT, isHeadOf, isMemberOf } from "./dept-rules";

/**
 * Lead stage constants, labels, types and the role checks (V3 slice 1.3 split them out of `leads.ts` so `workflow.ts` can import them
 * without an import cycle; `leads.ts` re-exports everything here, so no caller changes).
 *
 * Sales CRM rules (PRD "Sales CRM", WORKFLOWS 3, PHASES 5). Pure: no DB, no session, so the access
 * and pipeline rules can be unit-tested directly.
 *
 * Decisions (also in MEMORY.md section 16):
 *  - Leads belong to the "Sales & Marketing" department (slug `sales-and-marketing`).
 *  - Any Sales member may create a lead and become its owner. Owner is always one named person.
 *  - A lead is visible to its owner, its creator and the Sales head(s). Plain Sales membership and the
 *    Administrator role grant nothing (RULES 1.3, 2.7), so one intern cannot browse everyone's leads.
 *  - Only the owner or a Sales head can change a lead (stage, log, follow-up, reassign). A creator who
 *    is no longer the owner keeps read access to the history but cannot change it.
 */

export const SALES_SLUG = DEPT.SALES;

/** Pipeline order (the pipeline summary lists stages in this order). */
export const LEAD_STAGES = ["NEW", "RESEARCHING", "CONTACTED", "QUALIFIED", "MEETING", "PROPOSAL", "NEGOTIATION", "ON_HOLD", "WON", "DELIVERY", "COMPLETED", "LOST", "CANCELLED"] as const;
export type LeadStage = (typeof LEAD_STAGES)[number];
export const OPEN_STAGES: LeadStage[] = ["NEW", "RESEARCHING", "CONTACTED", "QUALIFIED", "MEETING", "PROPOSAL", "NEGOTIATION"];
/** From qualified until won: a quotation can be made and accepted. */
export const QUOTING_STAGES: LeadStage[] = ["QUALIFIED", "MEETING", "PROPOSAL", "NEGOTIATION"];
/**
 * V3 slice 1.2 (docs/V3.md 4.1, D10). A deal that was won stays won while it is delivered and completed, so all three count as won.
 * DELIVERY and COMPLETED are SYSTEM-SET: the handover being accepted and the project completing move the deal there (later slices).
 * The stage form never offers them and `decideStage` refuses them.
 */
export const WON_STAGES: LeadStage[] = ["WON", "DELIVERY", "COMPLETED"];
export const SYSTEM_STAGES: LeadStage[] = ["DELIVERY", "COMPLETED"];
/** Finished for the owner's day-to-day: no follow-ups, no offboarding hand-over of the lead. ON_HOLD is NOT here: it is paused, not finished. */
export const CLOSED_STAGES: LeadStage[] = [...WON_STAGES, "LOST", "CANCELLED"];
/** Stages a deal may be paused from (and so resume to). DELIVERY joined in slice 1.3: pausing it flags the open handover or project for review. */
export const HOLDABLE_STAGES: LeadStage[] = [...OPEN_STAGES, "WON", "DELIVERY"];
/** These three need a written reason, stored in `lostReason` (LOST) or `closeReason` (CANCELLED, ON_HOLD). */
export const REASON_STAGES: LeadStage[] = ["LOST", "CANCELLED", "ON_HOLD"];
export const STAGE_LABEL: Record<string, string> = {
  NEW: "New", RESEARCHING: "Researching", CONTACTED: "Contacted", QUALIFIED: "Qualified", MEETING: "Meeting", PROPOSAL: "Proposal sent", NEGOTIATION: "Negotiation", ON_HOLD: "On hold",
  WON: "Won", DELIVERY: "Delivery", COMPLETED: "Completed", LOST: "Lost", CANCELLED: "Cancelled",
};

/** Types a person may log by hand. STAGE and OWNER are written by the system. */
export const MANUAL_INTERACTIONS = ["CALL", "EMAIL", "MEETING", "NOTE"] as const;
export type ManualInteraction = (typeof MANUAL_INTERACTIONS)[number];
export const INTERACTION_LABEL: Record<string, string> = {
  CALL: "Call", EMAIL: "Email", MEETING: "Meeting", NOTE: "Note", STAGE: "Stage change", OWNER: "Owner change",
};

export const LEAD_SOURCES = ["Website", "Referral", "Cold outreach", "Event", "Social media", "Other"] as const;

export const MAX_SUMMARY = 2000;
export const MAX_REASON = 1000;

export type LeadViewer = {
  id: string;
  memberships: { departmentId: string; type: string; department?: { slug: string } | null }[];
};
export type LeadLike = { ownerId: string; createdById: string; stage: string; /** Only read when stage is ON_HOLD. */ heldFromStage?: string | null };

// ---- Roles & access --------------------------------------------------------------------------

export function isSalesMember(u: LeadViewer): boolean {
  return isMemberOf(u, SALES_SLUG);
}
export function isSalesHead(u: LeadViewer): boolean {
  return isHeadOf(u, SALES_SLUG);
}
export function canCreateLead(u: LeadViewer): boolean {
  return isSalesMember(u);
}

export function canAccessLead(u: LeadViewer, l: LeadLike): boolean {
  if (!isSalesMember(u)) return false; // someone moved out of Sales loses access immediately
  return l.ownerId === u.id || l.createdById === u.id || isSalesHead(u);
}

/** Change anything on the lead. */
export function canManageLead(u: LeadViewer, l: LeadLike): boolean {
  return isSalesMember(u) && (l.ownerId === u.id || isSalesHead(u));
}

/** Own-property label lookup so keys like "constructor" never resolve to a prototype member. */
export function stageLabel(stage: string): string {
  return Object.prototype.hasOwnProperty.call(STAGE_LABEL, stage) ? STAGE_LABEL[stage] : stage;
}

export function isOpenStage(stage: string): boolean {
  return (OPEN_STAGES as string[]).includes(stage);
}
