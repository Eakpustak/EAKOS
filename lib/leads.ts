import type { Prisma } from "@prisma/client";
import { LEAD_SOURCES, MAX_SUMMARY, canManageLead, isOpenStage, isSalesHead, isSalesMember, stageLabel, type LeadLike, type LeadStage, type LeadViewer } from "./lead-stages";

/**
 * Sales CRM rules. Stage constants, labels and role checks live in `lead-stages.ts`; the stage graph and every stage rule live in `workflow.ts`
 * (V3 slice 1.3). They are re-exported here so existing imports keep working.
 */
export * from "./lead-stages";
export { decideStage, allowedNextStages, type StageDecision, type ClosedAtChange } from "./workflow";

/** Prisma filter equivalent of `canAccessLead`. Keep in step with it. */
export function visibleLeadWhere(u: LeadViewer): Prisma.LeadWhereInput {
  if (!isSalesMember(u)) return { id: { in: [] } };
  if (isSalesHead(u)) return {};
  return { OR: [{ ownerId: u.id }, { createdById: u.id }] };
}

// ---- Follow-ups ----------------------------------------------------------------------------------

export type FollowUpState = "closed" | "none" | "overdue" | "today" | "upcoming";

/** Date strings are YYYY-MM-DD in the company timezone; `todayStr` is passed in so this stays pure. */
export function followUpState(l: { stage: string; nextFollowUpAt: Date | null }, todayStr: string): FollowUpState {
  if (!isOpenStage(l.stage)) return "closed";
  if (!l.nextFollowUpAt) return "none";
  const d = l.nextFollowUpAt.toISOString().slice(0, 10);
  return d < todayStr ? "overdue" : d === todayStr ? "today" : "upcoming";
}

export const FOLLOW_UP_LABEL: Record<FollowUpState, string> = {
  closed: "", none: "No follow-up planned", overdue: "Follow-up overdue", today: "Follow-up due today", upcoming: "Follow-up scheduled",
};

// ---- Input validation -----------------------------------------------------------------------------

const EMAIL = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:"]{2,}$/;
export function validEmail(v: string): boolean {
  return v.length <= 254 && EMAIL.test(v);
}
/** Digits with optional + ( ) - . and spaces; 6-15 digits. */
export function validPhone(v: string): boolean {
  if (!/^\+?[\d\s().-]+$/.test(v) || v.length > 25) return false;
  const digits = v.replace(/\D/g, "").length;
  return digits >= 6 && digits <= 15;
}

export function isSource(v: string): boolean {
  return (LEAD_SOURCES as readonly string[]).includes(v);
}

/** Interaction time must not be in the future (a small clock skew is tolerated). */
export function validOccurredAt(d: Date, now: Date = new Date()): boolean {
  return !Number.isNaN(d.getTime()) && d.getTime() <= now.getTime() + 5 * 60_000;
}

// ---- Delivery handover from a lead (WORKFLOWS 3, step 6) ---------------------------------------------------

/**
 * Stages from which Sales may hand a lead over for delivery. V3 decision D9: WON only. V2 also allowed QUALIFIED and PROPOSAL so
 * Technology could scope before signing; that early briefing now happens in the quotation and the deal notes, and a handover means "the deal is won".
 * Handovers already sent from an earlier stage are untouched.
 */
export const HANDOVER_STAGES: LeadStage[] = ["WON"];

export function canHandOverLead(u: LeadViewer, l: LeadLike): boolean {
  return canManageLead(u, l) && (HANDOVER_STAGES as string[]).includes(l.stage);
}

/**
 * Starting text for the handover "Context" field. The receiver is usually NOT allowed to see the lead
 * (RULES 2.7), so everything they need is copied into the handover itself as an editable snapshot.
 * The sender can trim it before sending; nothing is shared that the sender did not see in the form.
 */
export function buildLeadHandoverContext(l: {
  organizationName: string; contactName: string; contactEmail: string | null; contactPhone: string | null;
  source: string; stage: string;
}): string {
  const lines = [
    `Customer: ${l.organizationName}`,
    `Contact: ${l.contactName}`,
    ...(l.contactEmail ? [`Email: ${l.contactEmail}`] : []),
    ...(l.contactPhone ? [`Phone: ${l.contactPhone}`] : []),
    `Lead source: ${l.source}`,
    `Sales stage: ${stageLabel(l.stage)}`,
    "",
    "What the customer asked for and what was agreed:",
    "",
  ];
  return lines.join("\n");
}

/** Handover events that are copied onto the lead timeline so Sales sees the delivery outcome. */
export const HANDOVER_TIMELINE_EVENTS = ["accepted", "clarification_requested", "rejected", "completed", "cancelled"] as const;

const OUTCOME_VERB: Record<string, string> = {
  accepted: "accepted", clarification_requested: "asked for clarification on", rejected: "rejected",
  completed: "completed", cancelled: "cancelled",
};

/** One-line timeline note for a delivery handover event; null for events that should not appear. */
export function handoverTimelineNote(event: string, title: string, actorName: string, text?: string | null): string | null {
  if (!Object.prototype.hasOwnProperty.call(OUTCOME_VERB, event)) return null;
  const base = `Delivery handover "${title}" — ${actorName} ${OUTCOME_VERB[event]} it.`;
  const t = (text ?? "").trim();
  const withText = t ? `${base} “${t}”` : base;
  return withText.length > MAX_SUMMARY ? withText.slice(0, MAX_SUMMARY - 1) + "…" : withText;
}

export function handoverSentNote(title: string, receiverName: string, departmentName: string): string {
  return `Delivery handover "${title}" sent to ${receiverName} (${departmentName}).`.slice(0, MAX_SUMMARY);
}
