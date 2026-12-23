import {
  HOLDABLE_STAGES, LEAD_STAGES, MAX_REASON, OPEN_STAGES, QUOTING_STAGES, SYSTEM_STAGES, WON_STAGES,
  canManageLead, isSalesHead, stageLabel, type LeadLike, type LeadStage, type LeadViewer,
} from "./lead-stages";

/**
 * V3 slice 1.3 (docs/V3.md 4.2, docs/V3-Phases.md "Central workflow service"): every deal (lead) stage change is one row in `TRANSITIONS`.
 * Pure: no database, no session, no clock. `decideTransition` answers "may this person do this now, and what has to be written?";
 * `workflow-server.ts` writes the answer inside the caller's transaction. Actions stay thin: load -> decideTransition -> applyEffects.
 *
 * Differences from the V3 text, on purpose (MEMORY.md section 68):
 *  - NEW -> QUALIFIED is still not one step (NEW -> CONTACTED -> QUALIFIED): tests/leads.test.ts pins "stages cannot be skipped".
 *  - The Finance head, not the deal's owner, marks a quotation accepted (slice 1.1 decision). `quote_accepted` is therefore system-triggered by the
 *    quotation action; this file only decides what that does to the deal.
 *  - `delivery_started` is wired into `actOnHandover` (slice 1.4, `decideHandoverAcceptance`); `project_completed` is wired into `changeProjectStatus` (slice 1.5, `decideProjectCompletion`).
 */

export type ClosedAtChange = "now" | "clear" | "keep";

export type TransitionId =
  | "contact" | "research" | "meet" | "negotiate" | "revise" | "qualify" | "propose" | "unpropose" | "win" | "hold" | "resume" | "lose" | "cancel" | "reopen" // by hand, from the stage form
  | "quote_created" | "quote_accepted" | "delivery_started" | "project_completed"; // by the system, from another module's action

export type Trigger = "manual" | "system";

/** The deal as the workflow sees it. Everything is loaded by the caller from the database; nothing here comes from the form except `reason`. */
export type DealContext = {
  lead: LeadLike & { id: string };
  reason?: string | null;
  actorName?: string;
  /** The deal's handover, if any (the newest one that is still open). Needed for review flags and for `delivery_started`. */
  handover?: { id: string; receiverId: string; senderId?: string; status: string; title?: string } | null;
  /** The deal's delivery project, if any. Needed for review flags and for `project_completed`. */
  project?: { id: string; ownerId: string; status: string; name?: string; /** The project action's own check (owner or department head) passed for the viewer. */ viewerManages?: boolean } | null;
  /** The quotation the system action is about. Needed for `quote_accepted` and `quote_created`. */
  quotation?: { id: string; number: string; status: string } | null;
};

export type StageEffect = {
  to: LeadStage;
  closedAt: ClosedAtChange;
  /** `Lead.lostReason` (LOST only). */
  lostReason: string | null;
  /** `Lead.closeReason` (CANCELLED and ON_HOLD only). */
  closeReason: string | null;
  /** `Lead.heldFromStage`: the stage a paused deal returns to. */
  heldFromStage: LeadStage | null;
  /** A deal that closes has nothing left to follow up. */
  clearFollowUp: boolean;
};

export type NotifyEffect = {
  userId: string;
  type: string;
  title: string;
  /** Exactly one of these links the notification; it decides where the person lands. */
  link: { leadId: string } | { handoverId: string } | { projectId: string };
};

/** A description of what to write. It never touches the database. */
export type Effects = {
  leadId: string;
  /** The deal must still be in one of these stages when the write happens (the optimistic guard). */
  guard: LeadStage[];
  /** null: the stage stays as it is (e.g. a second quotation for a deal already at PROPOSAL). */
  stage: StageEffect | null;
  /** The line written to the deal's timeline. */
  timeline: { type: "STAGE"; summary: string } | null;
  notifications: NotifyEffect[];
  /** Open handover or project that must be looked at again because the deal was paused, cancelled or lost. They are flagged, never closed. */
  reviewFlags: { handoverId: string | null; projectId: string | null; note: string };
  audit: { action: string; metadata: Record<string, string | null> };
};

export type TransitionRefusal = "FORBIDDEN" | "INVALID_STAGE" | "INVALID_TRANSITION" | "ALREADY_DONE" | "REASON_REQUIRED" | "SYSTEM_STAGE" | "PRECONDITION";
export type TransitionDecision =
  | { ok: true; id: TransitionId; to: LeadStage; from: LeadStage; effects: Effects }
  | { ok: false; code: TransitionRefusal; message: string };

type Def = {
  id: TransitionId;
  trigger: Trigger;
  /** Stages the deal may be in. */
  from: readonly LeadStage[];
  /** Where it goes. A function when it depends on the deal (resuming goes back to where the deal paused). */
  to: LeadStage | ((c: DealContext) => LeadStage | null);
  /** Who may do it. For system transitions this is the module's own rule (the receiver, the project owner, ...). */
  allowedBy: (v: LeadViewer, c: DealContext) => boolean;
  forbidden: string;
  /** Something that must be true beyond stage and person; returns the message when it is not. */
  precondition?: (c: DealContext) => string | null;
  /** Needs a written reason. */
  reason?: boolean;
};

const reopenable = (c: DealContext): LeadStage | null => (c.lead.stage === "ON_HOLD" && (HOLDABLE_STAGES as string[]).includes(c.lead.heldFromStage ?? "") ? (c.lead.heldFromStage as LeadStage) : null);
const wasWon = (c: DealContext) => c.lead.heldFromStage === "WON" || c.lead.heldFromStage === "DELIVERY";

/** Stages from which an unwon deal can be lost: any open stage, or a pause that began in one. */
const LOSABLE: readonly LeadStage[] = [...OPEN_STAGES, "ON_HOLD"];
const CANCELLABLE: readonly LeadStage[] = ["WON", "DELIVERY", "ON_HOLD"];

const OWNER_OR_HEAD = (v: LeadViewer, c: DealContext) => canManageLead(v, c.lead);
const OWNER_MSG = "Only the lead's owner or the Sales head can change its stage.";

export const TRANSITIONS: readonly Def[] = [
  // Researching, Meeting and Negotiation are optional: each can be passed over, so a deal may still go New, Contacted, Qualified, Proposal, Won.
  { id: "contact", trigger: "manual", from: ["NEW", "RESEARCHING"], to: "CONTACTED", allowedBy: OWNER_OR_HEAD, forbidden: OWNER_MSG },
  { id: "research", trigger: "manual", from: ["NEW"], to: "RESEARCHING", allowedBy: OWNER_OR_HEAD, forbidden: OWNER_MSG },
  { id: "qualify", trigger: "manual", from: ["CONTACTED"], to: "QUALIFIED", allowedBy: OWNER_OR_HEAD, forbidden: OWNER_MSG },
  { id: "propose", trigger: "manual", from: ["QUALIFIED", "MEETING"], to: "PROPOSAL", allowedBy: OWNER_OR_HEAD, forbidden: OWNER_MSG },
  { id: "meet", trigger: "manual", from: ["QUALIFIED"], to: "MEETING", allowedBy: OWNER_OR_HEAD, forbidden: OWNER_MSG },
  { id: "win", trigger: "manual", from: ["PROPOSAL", "NEGOTIATION"], to: "WON", allowedBy: OWNER_OR_HEAD, forbidden: OWNER_MSG },
  { id: "negotiate", trigger: "manual", from: ["PROPOSAL"], to: "NEGOTIATION", allowedBy: OWNER_OR_HEAD, forbidden: OWNER_MSG },
  { id: "revise", trigger: "manual", from: ["NEGOTIATION"], to: "PROPOSAL", allowedBy: OWNER_OR_HEAD, forbidden: OWNER_MSG },
  { id: "unpropose", trigger: "manual", from: ["PROPOSAL", "MEETING"], to: "QUALIFIED", allowedBy: OWNER_OR_HEAD, forbidden: OWNER_MSG },
  { id: "hold", trigger: "manual", from: HOLDABLE_STAGES, to: "ON_HOLD", allowedBy: OWNER_OR_HEAD, forbidden: OWNER_MSG, reason: true },
  { id: "resume", trigger: "manual", from: ["ON_HOLD"], to: reopenable, allowedBy: OWNER_OR_HEAD, forbidden: OWNER_MSG },
  {
    id: "lose", trigger: "manual", from: LOSABLE, to: "LOST", allowedBy: OWNER_OR_HEAD, forbidden: OWNER_MSG, reason: true,
    precondition: (c) => {
      if (c.lead.stage !== "ON_HOLD") return null;
      if (wasWon(c)) return "A deal that was won cannot be marked lost. Cancel it instead.";
      // A pause with no usable origin offers nothing rather than guessing.
      return (OPEN_STAGES as string[]).includes(c.lead.heldFromStage ?? "") ? null : "This deal's paused stage is not recorded, so it cannot be changed here.";
    },
  },
  {
    id: "cancel", trigger: "manual", from: CANCELLABLE, to: "CANCELLED", allowedBy: OWNER_OR_HEAD, forbidden: OWNER_MSG, reason: true,
    precondition: (c) => (c.lead.stage === "ON_HOLD" && !wasWon(c) ? "A deal that was never won is marked lost, not cancelled." : null),
  },
  { id: "reopen", trigger: "manual", from: ["LOST"], to: "NEW", allowedBy: (v, c) => canManageLead(v, c.lead) && isSalesHead(v), forbidden: "Only the Sales head can reopen a lost lead." },

  // ---- System transitions (another module's action calls these inside its own transaction) ----
  {
    // A revised quotation during negotiation does not move the deal back.
    id: "quote_created", trigger: "system", from: QUOTING_STAGES, to: (c) => (c.lead.stage === "NEGOTIATION" ? "NEGOTIATION" : "PROPOSAL"), allowedBy: OWNER_OR_HEAD,
    forbidden: "Only the deal's owner or the Sales head can make a quotation for it.",
  },
  {
    id: "quote_accepted", trigger: "system", from: QUOTING_STAGES, to: "WON",
    // The caller (the quotation action) has already checked the Finance head may accept; here we only require that it really is accepted.
    allowedBy: () => true, forbidden: "",
    precondition: (c) => (c.quotation?.status === "ACCEPTED" ? null : "The quotation has not been accepted."),
  },
  {
    id: "delivery_started", trigger: "system", from: ["WON"], to: "DELIVERY",
    allowedBy: (v, c) => !!c.handover && v.id === c.handover.receiverId, forbidden: "Only the named receiver can accept a delivery handover.",
    precondition: (c) => (c.handover && ["PENDING", "CLARIFICATION_REQUESTED", "ACCEPTED"].includes(c.handover.status) ? null : "There is no open delivery handover for this deal."),
  },
  {
    id: "project_completed", trigger: "system", from: ["DELIVERY"], to: "COMPLETED",
    allowedBy: (v, c) => !!c.project && (v.id === c.project.ownerId || c.project.viewerManages === true), forbidden: "Only the project owner or the department head can complete the project.",
    precondition: (c) => (c.project?.status === "ACTIVE" ? null : "The project must be active to be completed."),
  },
];

const REASON_PROMPT: Record<string, string> = { LOST: "Say why the lead was lost.", CANCELLED: "Say why the deal was cancelled.", ON_HOLD: "Say why the deal is being put on hold." };

const defOf = (id: string): Def | undefined => TRANSITIONS.find((t) => t.id === id);
const targetOf = (d: Def, c: DealContext): LeadStage | null => (typeof d.to === "function" ? d.to(c) : d.to);
const canLeave = (d: Def, stage: string) => (d.from as readonly string[]).includes(stage);

/** The manual transition (if any) that takes this deal from where it is to `to`. A paused deal resumes only to where it paused. */
export function transitionBetween(c: DealContext, to: string): Def | undefined {
  return TRANSITIONS.find((d) => d.trigger === "manual" && canLeave(d, c.lead.stage) && targetOf(d, c) === to);
}

/** Does the deal have an open handover or an unfinished project that a pause, cancel or loss must flag for review? */
function reviewNote(c: DealContext, to: LeadStage, reason: string | null): Effects["reviewFlags"] {
  const none = { handoverId: null, projectId: null, note: "" };
  if (to !== "ON_HOLD" && to !== "CANCELLED" && to !== "LOST") return none;
  const h = c.handover && ["PENDING", "CLARIFICATION_REQUESTED", "ACCEPTED"].includes(c.handover.status) ? c.handover : null;
  const p = c.project && !["COMPLETED", "CANCELLED"].includes(c.project.status) ? c.project : null;
  if (!h && !p) return none;
  const verb = to === "ON_HOLD" ? "put on hold" : to === "CANCELLED" ? "cancelled" : "marked lost";
  return { handoverId: h?.id ?? null, projectId: p?.id ?? null, note: `The deal was ${verb}${reason ? `: ${reason}` : ""}. Review whether this work should continue.` };
}

function buildEffects(d: Def, c: DealContext, from: LeadStage, to: LeadStage, viewer: LeadViewer, reason: string | null): Effects {
  const lead = c.lead;
  const changes = from !== to;
  const resumes = d.id === "resume";
  const holds = to === "ON_HOLD";
  const closes = !resumes && (to === "WON" || to === "LOST" || to === "CANCELLED");
  const stage: StageEffect | null = changes ? {
    to,
    // A deal's win date is stamped when it is first won, kept through pause, resume, delivery and completion (V3 slice 1.2),
    // so DELIVERY and COMPLETED keep the date WON stamped; reopening clears it.
    closedAt: closes ? "now" : holds || resumes || to === "DELIVERY" || to === "COMPLETED" ? "keep" : "clear",
    lostReason: to === "LOST" ? reason : null,
    closeReason: to === "CANCELLED" || to === "ON_HOLD" ? reason : null,
    heldFromStage: holds ? from : null,
    clearFollowUp: closes || to === "DELIVERY" || to === "COMPLETED",
  } : null;
  const flags = reviewNote(c, to, reason);
  const summary = changes
    ? `${stageLabel(from)} → ${stageLabel(to)}${resumes ? " (resumed)" : ""}${reason ? `: ${reason}` : ""}`
    : null;
  const notifications: NotifyEffect[] = [];
  const add = (n: NotifyEffect) => { if (n.userId !== viewer.id && !notifications.some((x) => x.userId === n.userId && JSON.stringify(x.link) === JSON.stringify(n.link))) notifications.push(n); };
  if (changes && d.id !== "quote_created") add({ userId: lead.ownerId, type: "lead.stage", title: d.trigger === "system" ? "A deal you own moved forward" : "A lead you own changed stage", link: { leadId: lead.id } });
  if (flags.note) {
    if (c.handover && flags.handoverId) add({ userId: c.handover.receiverId, type: "lead.stage", title: `Deal ${to === "ON_HOLD" ? "on hold" : to === "CANCELLED" ? "cancelled" : "lost"}: review "${c.handover.title ?? "delivery handover"}"`, link: { handoverId: flags.handoverId } });
    if (c.project && flags.projectId) add({ userId: c.project.ownerId, type: "lead.stage", title: `Deal ${to === "ON_HOLD" ? "on hold" : to === "CANCELLED" ? "cancelled" : "lost"}: review "${c.project.name ?? "project"}"`, link: { projectId: flags.projectId } });
  }
  return {
    leadId: lead.id,
    // The guard is the stage that was read. Quoting is open to several stages, so it guards on all of them, except that a deal which
    // reached negotiation a moment ago is not pulled back to proposal.
    guard: d.id === "quote_created" || d.id === "quote_accepted" ? [...d.from].filter((s) => to !== "PROPOSAL" || s !== "NEGOTIATION") : [from],
    stage,
    timeline: summary ? { type: "STAGE", summary } : null,
    notifications,
    reviewFlags: flags,
    audit: { action: d.trigger === "system" ? `lead.stage.${d.id}` : "lead.stage", metadata: { from, to, transition: d.id, reviewed: flags.note ? "flagged" : null } },
  };
}

/**
 * May `viewer` make transition `id` on this deal right now, and what must be written if so?
 * Order of checks (each has its own refusal code): known transition -> right stage -> right person -> reason -> precondition.
 * The person check comes before the stage message so a stranger learns nothing about the deal's state from the wording.
 */
export function decideTransition(id: string, viewer: LeadViewer, c: DealContext): TransitionDecision {
  const d = defOf(id);
  if (!d) return { ok: false, code: "INVALID_TRANSITION", message: "That change is not valid." };
  if (!d.allowedBy(viewer, c)) return { ok: false, code: "FORBIDDEN", message: d.forbidden };
  const from = c.lead.stage as LeadStage;
  if (!canLeave(d, from)) return { ok: false, code: "INVALID_TRANSITION", message: `A lead that is ${stageLabel(from).toLowerCase()} can't ${verbOf(d.id)}.` };
  const to = targetOf(d, c);
  if (!to) return { ok: false, code: "INVALID_TRANSITION", message: `A lead that is ${stageLabel(from).toLowerCase()} can't ${verbOf(d.id)}.` };
  const text = (c.reason ?? "").trim();
  if (d.reason && !text) return { ok: false, code: "REASON_REQUIRED", message: REASON_PROMPT[to] ?? "Give a reason." };
  if (text.length > MAX_REASON) return { ok: false, code: "REASON_REQUIRED", message: `Reason is too long (max ${MAX_REASON}).` };
  const blocked = d.precondition?.(c);
  if (blocked) return { ok: false, code: "PRECONDITION", message: blocked };
  return { ok: true, id: d.id, from, to, effects: buildEffects(d, c, from, to, viewer, text || null) };
}

const VERB: Record<TransitionId, string> = {
  contact: "be marked contacted", research: "be marked researching", meet: "move to meeting", negotiate: "move to negotiation", revise: "move back to proposal", qualify: "be marked qualified", propose: "move to proposal", unpropose: "move back to qualified", win: "be marked won", hold: "be put on hold",
  resume: "be resumed", lose: "be marked lost", cancel: "be cancelled", reopen: "be reopened", quote_created: "take a quotation", quote_accepted: "be won by a quotation",
  delivery_started: "start delivery", project_completed: "be completed",
};
const verbOf = (id: TransitionId) => VERB[id];

/**
 * What accepting a quotation does to its deal (docs/V3.md 4.2 "Quote accepted"). The Finance head accepts the quotation (that rule stays in
 * `decideQuotation`); this only decides the deal's side:
 *  - QUALIFIED, MEETING, PROPOSAL or NEGOTIATION: the deal is won, in the same transaction;
 *  - already WON, DELIVERY or COMPLETED (a second quotation on a won deal): nothing changes for the deal;
 *  - anything else (new, contacted, on hold, lost, cancelled): refused, so a deal that Sales paused or closed is never won behind its owner's back.
 */
export type QuoteAcceptance =
  | { kind: "apply"; decision: Extract<TransitionDecision, { ok: true }> }
  | { kind: "skip" }
  | { kind: "block"; message: string };

export function decideQuoteAcceptance(v: LeadViewer, c: DealContext): QuoteAcceptance {
  const stage = c.lead.stage;
  if ((WON_STAGES as string[]).includes(stage)) return { kind: "skip" };
  if ((QUOTING_STAGES as string[]).includes(stage)) {
    const d = decideTransition("quote_accepted", v, c);
    return d.ok ? { kind: "apply", decision: d } : { kind: "block", message: d.message };
  }
  const label = stageLabel(stage).toLowerCase();
  const fix = stage === "CANCELLED" ? "A cancelled deal is final." : stage === "LOST" ? "Ask the Sales head to reopen the deal first." : stage === "ON_HOLD" ? "Ask its owner to resume the deal first." : "Ask its owner to move the deal forward first.";
  return { kind: "block", message: `This quotation's deal is ${label}, so it cannot be accepted yet. ${fix}` };
}

/**
 * What accepting a delivery handover does to its deal (docs/V3.md 4.2 "Handover accepted", V3-Phases slice 1.4). `decide()` in `lib/handovers.ts`
 * has already said the receiver may accept; this decides the deal's side, so the project, the stage and the notifications are one transaction:
 *  - WON: the deal moves to DELIVERY (`delivery_started`) and the project is created;
 *  - DELIVERY or COMPLETED (a further handover on a deal already delivering), or a handover sent before D9 from an open stage:
 *    the project is created and the deal's stage is left alone;
 *  - ON_HOLD, LOST or CANCELLED: refused, so delivery never starts behind the owner's back (same rule as accepting a quotation).
 */
export type HandoverAcceptance =
  | { kind: "start"; decision: Extract<TransitionDecision, { ok: true }> }
  | { kind: "project_only" }
  | { kind: "block"; message: string };

const OPEN_HANDOVER = ["PENDING", "CLARIFICATION_REQUESTED", "ACCEPTED"];

export function decideHandoverAcceptance(v: LeadViewer, c: DealContext): HandoverAcceptance {
  const h = c.handover;
  if (!h || !OPEN_HANDOVER.includes(h.status)) return { kind: "block", message: "There is no open delivery handover for this deal." };
  if (v.id !== h.receiverId) return { kind: "block", message: "Only the named receiver can accept a delivery handover." };
  const stage = c.lead.stage;
  if (stage === "WON") {
    const d = decideTransition("delivery_started", v, c);
    return d.ok ? { kind: "start", decision: d } : { kind: "block", message: d.message };
  }
  if (stage === "ON_HOLD" || stage === "LOST" || stage === "CANCELLED") {
    const fix = stage === "CANCELLED" ? "A cancelled deal is final." : stage === "LOST" ? "Ask the Sales head to reopen the deal first." : "Ask its owner to resume the deal first.";
    return { kind: "block", message: `This handover's deal is ${stageLabel(stage).toLowerCase()}, so delivery cannot start yet. ${fix}` };
  }
  return { kind: "project_only" };
}

/**
 * What completing a project does to its deal (V3-Phases slice 1.5). The project action has already decided the project itself may complete
 * (`decideProjectStatus`); this only decides the deal's side, and never blocks the project:
 *  - the deal is in DELIVERY: it becomes COMPLETED (`project_completed`), and Finance is told to raise the invoice;
 *  - anything else (already COMPLETED, paused, cancelled, a project with no deal): the project completes and the deal is left alone.
 * Finance is told only when the deal really moved, so returning from Maintenance never notifies twice.
 */
export type ProjectCompletion =
  | { kind: "complete"; decision: Extract<TransitionDecision, { ok: true }> }
  | { kind: "skip" };

export function decideProjectCompletion(v: LeadViewer, c: DealContext): ProjectCompletion {
  if (c.lead.stage !== "DELIVERY") return { kind: "skip" };
  const d = decideTransition("project_completed", v, c);
  return d.ok ? { kind: "complete", decision: d } : { kind: "skip" };
}

/** The one line Finance sees. It names the client, never the deal's contents, because Finance has no access to the lead. */
export function financeInvoiceNotice(organisation: string): string {
  const name = organisation.trim().slice(0, 120) || "a client";
  return `Delivery is complete for ${name}: raise the invoice`;
}

// ---- Compatibility with the pre-1.3 stage API (kept so `leads.ts` callers and tests do not change) ---------------------

/** Stages this viewer could move the lead to right now by hand (drives the stage form). System-set stages never appear. */
export function allowedNextStages(u: LeadViewer, l: LeadLike): LeadStage[] {
  const c: DealContext = { lead: { ...l, id: "" }, reason: "x" };
  const out: LeadStage[] = [];
  for (const d of TRANSITIONS) {
    if (d.trigger !== "manual" || !canLeave(d, l.stage)) continue;
    const to = targetOf(d, c);
    // DELIVERY cannot be chosen by hand, but a deal paused from DELIVERY may resume to it.
    if (!to || ((SYSTEM_STAGES as string[]).includes(to) && d.id !== "resume") || out.includes(to)) continue;
    if (!d.allowedBy(u, c) || d.precondition?.(c)) continue;
    out.push(to);
  }
  // Table order is the form's order: forward moves first, then pause and end.
  return out;
}

export type StageDecision =
  | { ok: true; to: LeadStage; reason: string | null; closes: boolean; reopens: boolean; holds: boolean; resumes: boolean; closedAt: ClosedAtChange }
  | { ok: false; code: "FORBIDDEN" | "INVALID_STAGE" | "INVALID_TRANSITION" | "ALREADY_DONE" | "REASON_REQUIRED" | "SYSTEM_STAGE"; message: string };

/**
 * The stage form's decision, now answered by the transition table. Same inputs, same result shape and same codes as before slice 1.3.
 * (Callers that also want the events and notifications use `decideTransition` directly.)
 */
export function decideStage(u: LeadViewer, l: LeadLike, to: string, reason?: string | null): StageDecision {
  if (!(LEAD_STAGES as readonly string[]).includes(to)) return { ok: false, code: "INVALID_STAGE", message: "Choose a valid stage." };
  const c: DealContext = { lead: { ...l, id: "" }, reason };
  if (!canManageLead(u, l)) return { ok: false, code: "FORBIDDEN", message: OWNER_MSG };
  if (l.stage === to) return { ok: false, code: "ALREADY_DONE", message: `This lead is already ${stageLabel(to).toLowerCase()}.` };
  const resuming = l.stage === "ON_HOLD" && transitionBetween(c, to)?.id === "resume";
  if ((SYSTEM_STAGES as string[]).includes(to) && !resuming) {
    return { ok: false, code: "SYSTEM_STAGE", message: `${stageLabel(to)} is set automatically when delivery is accepted and the project is completed. It cannot be chosen by hand.` };
  }
  const d = transitionBetween(c, to);
  if (!d) return { ok: false, code: "INVALID_TRANSITION", message: `A lead that is ${stageLabel(l.stage).toLowerCase()} can't move to ${stageLabel(to).toLowerCase()}.` };
  const r = decideTransition(d.id, u, c);
  if (!r.ok) return { ok: false, code: r.code === "PRECONDITION" ? "INVALID_TRANSITION" : (r.code as Exclude<TransitionRefusal, "PRECONDITION">) as never, message: r.message };
  const s = r.effects.stage!;
  return {
    ok: true, to: r.to, reason: (reason ?? "").trim() || null,
    closes: s.closedAt === "now", reopens: l.stage === "LOST", holds: r.to === "ON_HOLD", resumes: d.id === "resume", closedAt: s.closedAt,
  };
}

export const MANUAL_TRANSITION_IDS: TransitionId[] = TRANSITIONS.filter((t) => t.trigger === "manual").map((t) => t.id);

// ---- Next action (V3 slice 2.3) -------------------------------------------------------------------------------------------------

export type NextActionInput = {
  stage: string;
  heldFromStage?: string | null;
  salesOwner: string;
  lastActivityAt: Date;
  /** Newest quotation / handover / project / financial status the VIEWER may read; null when none or hidden. The stage alone still gives a generic answer. */
  quotation?: { number: string; status: string } | null;
  handover?: { status: string; receiver: string; sentAt: Date } | null;
  project?: { status: string; owner: string } | null;
  financial?: "none" | "invoiced" | "partially_paid" | "paid" | null;
  /** Pages the viewer may open for the action. Absent = no link, never a dead one. */
  links?: { newQuotation?: string; quotation?: string; newHandover?: string; handover?: string; project?: string; newInvoice?: string };
};
export type NextAction = { owner: string; label: string; href: string | null; waitingSince: Date | null };

/** "2 days", "5 hours", "just now". `now` is passed in: this file reads no clock. */
export function waitingLabel(since: Date, now: Date): string {
  const mins = Math.max(0, Math.floor((now.getTime() - since.getTime()) / 60_000));
  if (mins < 60) return mins < 2 ? "just now" : `${mins} minutes`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 48) return `${hrs} hour${hrs === 1 ? "" : "s"}`;
  return `${Math.floor(hrs / 24)} days`;
}

/**
 * One rule per state, first match wins. Returns null when nothing is expected (lost, cancelled, or fully paid).
 * Owners are role names or the Sales owner's name; the caller shows them as written.
 */
export function nextAction(d: NextActionInput): NextAction | null {
  const L = d.links ?? {};
  const act = (owner: string, label: string, href: string | null | undefined, waitingSince: Date | null = null): NextAction => ({ owner, label, href: href ?? null, waitingSince });
  const at = d.stage === "ON_HOLD" ? d.heldFromStage ?? "" : d.stage;

  if (d.stage === "LOST" || d.stage === "CANCELLED") return null;
  if (d.stage === "ON_HOLD") return act(d.salesOwner, `Decide whether to resume or cancel this deal${d.heldFromStage ? ` (paused from ${stageLabel(d.heldFromStage)})` : ""}`, null, d.lastActivityAt);

  switch (at) {
    case "NEW":
    case "RESEARCHING": return act(d.salesOwner, "Make first contact", null, d.lastActivityAt);
    case "CONTACTED": return act(d.salesOwner, "Qualify the lead", null, d.lastActivityAt);
    case "QUALIFIED":
    case "MEETING": return act(d.salesOwner, "Make a quotation", L.newQuotation, d.lastActivityAt);
    case "PROPOSAL":
    case "NEGOTIATION": {
      const q = d.quotation;
      if (q?.status === "DRAFT") return act("Finance head", `Send quotation ${q.number}`, L.quotation, d.lastActivityAt);
      if (q?.status === "SENT") return act(d.salesOwner, `Follow up on quotation ${q.number} with the client`, L.quotation, d.lastActivityAt);
      return act(d.salesOwner, "Record the client's answer", null, d.lastActivityAt);
    }
    case "WON": {
      const h = d.handover;
      if (!h) return act(d.salesOwner, "Hand over for delivery", L.newHandover, d.lastActivityAt);
      if (h.status === "PENDING") return act(`${h.receiver} (delivery)`, "Accept the delivery request", L.handover, h.sentAt);
      if (h.status === "CLARIFICATION_REQUESTED") return act(d.salesOwner, "Answer the delivery team's question", L.handover, h.sentAt);
      if (h.status === "REJECTED") return act(d.salesOwner, "Revise the handover and send it again", L.handover, h.sentAt);
      if (h.status === "ACCEPTED") return act(`${h.receiver} (delivery)`, "Start the project", L.handover, h.sentAt);
      return act(d.salesOwner, "Hand over for delivery", L.newHandover, d.lastActivityAt);
    }
    case "DELIVERY": {
      const p = d.project;
      if (p && p.status !== "CANCELLED") return act(`${p.owner} (delivery)`, `Deliver the project (${p.status.toLowerCase().replace("_", " ")})`, L.project, d.lastActivityAt);
      return act("Delivery team", "Start the project", L.handover ?? L.project, d.lastActivityAt);
    }
    case "COMPLETED": {
      if (d.financial === "paid") return null;
      if (d.financial === "invoiced" || d.financial === "partially_paid") return act("Finance head", "Collect the payment", null, d.lastActivityAt);
      return act("Finance head", "Raise the invoice", L.newInvoice, d.lastActivityAt);
    }
    default: return null;
  }
}
