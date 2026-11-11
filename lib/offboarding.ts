/**
 * Offboarding: a person leaves the company and ALL their access to the Workspace ends at once. Pure: no DB, no session.
 *
 * What "access removed" means here (the action in app/admin/users/actions.ts does exactly this, in ONE transaction):
 *  - the account is DEACTIVATED, so every page, form and download refuses them from the next request (`requireUser` re-reads the account);
 *  - the password is erased and every sign-in that began earlier is treated as signed out (`passwordChangedAt` = now);
 *  - the Administrator role is dropped, department memberships (and so every head role) are removed, and any Company Pulse contributor right is removed;
 *  - emails to them stop (their setting is switched off and queued emails are marked skipped);
 *  - their open work is moved to a named colleague, or left unassigned where the field may be empty.
 * What stays: everything they created or did (tasks, leads, expenses, history, audit log). Nothing is deleted.
 *
 * UNCONFIRMED by stakeholders: the list of reasons, "Administrator only", and which work moves where.
 */

export const OFFBOARD_REASONS = ["RESIGNED", "TERMINATED", "CONTRACT_ENDED", "OTHER"] as const;
export type OffboardReason = (typeof OFFBOARD_REASONS)[number];
export const OFFBOARD_REASON_LABEL: Record<string, string> = {
  RESIGNED: "Resigned",
  TERMINATED: "Terminated (fired)",
  CONTRACT_ENDED: "Contract or internship ended",
  OTHER: "Other",
};
export const offboardReasonLabel = (r: string | null | undefined): string =>
  r && Object.prototype.hasOwnProperty.call(OFFBOARD_REASON_LABEL, r) ? OFFBOARD_REASON_LABEL[r] : "—";

export const MAX_OFFBOARD_NOTE = 500;
// eslint-disable-next-line no-control-regex
const BAD_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f‪-‮⁦-⁩]/;

/** Open work that belongs to the person today. Counts only; the page shows them and the action moves them. */
export type OpenWork = {
  tasks: number;          // TODO / IN_PROGRESS / BLOCKED, assigned to them
  leads: number;          // still live (not won, lost or cancelled; a paused deal counts), owned by them
  projects: number;       // PLANNING / ACTIVE / ON_HOLD / MAINTENANCE, owned by them
  checklistItems: number; // open items on open checklists, owned by them
  handovers: number;      // waiting for their answer
  incidents: number;      // unresolved, assigned to them (become unassigned)
  serviceRequests: number;// open / in progress, assigned to them (become unassigned)
  assets: number;         // technical assets they own (become ownerless)
};
export const EMPTY_WORK: OpenWork = { tasks: 0, leads: 0, projects: 0, checklistItems: 0, handovers: 0, incidents: 0, serviceRequests: 0, assets: 0 };

/** Work that has to go to a named person (the rest can simply become unassigned). */
export function needsTakeover(w: OpenWork): boolean {
  return w.tasks + w.leads + w.projects + w.checklistItems + w.handovers > 0;
}
export function totalWork(w: OpenWork): number {
  return Object.values(w).reduce((a, b) => a + b, 0);
}

export const WORK_LABEL: Record<keyof OpenWork, string> = {
  tasks: "open tasks", leads: "open leads", projects: "projects they own", checklistItems: "checklist items",
  handovers: "handovers waiting for them", incidents: "incidents (will be unassigned)", serviceRequests: "service requests (will be unassigned)", assets: "technical assets (will lose their owner)",
};
/** "3 open tasks, 1 project they own" — only the non-zero entries. */
export function describeWork(w: OpenWork): string {
  return (Object.keys(WORK_LABEL) as (keyof OpenWork)[]).filter((k) => w[k] > 0).map((k) => `${w[k]} ${WORK_LABEL[k]}`).join(", ");
}

export type OffboardInput = { reason: string; note: string; confirmEmail: string; takeoverId: string };
export type OffboardContext = {
  actorId: string;
  target: { id: string; email: string; status: string; systemRole: string };
  /** Other ACTIVE administrators (not the target). */
  otherActiveAdmins: number;
  work: OpenWork;
  /** The chosen takeover person, if they exist and are ACTIVE. */
  takeover: { id: string; status: string } | null;
};
export type OffboardPlan = { ok: true; reason: OffboardReason; note: string | null; takeoverId: string | null } | { ok: false; error: string };

/** Every rule that must hold before access is removed. The first failing rule wins, in the order a person would fix them. */
export function validateOffboard(input: OffboardInput, ctx: OffboardContext): OffboardPlan {
  if (ctx.target.id === ctx.actorId) return { ok: false, error: "You cannot offboard your own account." };
  if (ctx.target.status !== "ACTIVE") return { ok: false, error: "This person's access has already been removed." };
  if (ctx.target.systemRole === "ADMIN" && ctx.otherActiveAdmins < 1) {
    return { ok: false, error: "This is the only active administrator. Make someone else an administrator first, or nobody could manage the Workspace." };
  }
  if (!(OFFBOARD_REASONS as readonly string[]).includes(input.reason)) return { ok: false, error: "Choose why this person is leaving." };
  const note = input.note.replace(/\r\n/g, "\n").trim();
  if (note.length > MAX_OFFBOARD_NOTE) return { ok: false, error: `The note is too long (max ${MAX_OFFBOARD_NOTE} characters).` };
  if (BAD_CHARS.test(note)) return { ok: false, error: "The note contains characters that are not allowed." };
  if (input.confirmEmail.trim().toLowerCase() !== ctx.target.email.toLowerCase()) {
    return { ok: false, error: "The email you typed does not match this person's email. Nothing was changed." };
  }
  let takeoverId: string | null = null;
  if (input.takeoverId) {
    if (!ctx.takeover || ctx.takeover.status !== "ACTIVE") return { ok: false, error: "The person chosen to take over the work is not available. Choose someone else." };
    if (ctx.takeover.id === ctx.target.id) return { ok: false, error: "The work cannot be handed to the person who is leaving." };
    takeoverId = ctx.takeover.id;
  }
  if (needsTakeover(ctx.work) && !takeoverId) {
    return { ok: false, error: `Choose who takes over their work first: ${describeWork(ctx.work)}.` };
  }
  return { ok: true, reason: input.reason as OffboardReason, note: note || null, takeoverId };
}

/** Reactivation needs a new temporary password, because offboarding erased the old one. */
export function validateReactivation(target: { status: string }): string | null {
  return target.status === "ACTIVE" ? "This person is already active." : null;
}

/** A handover can move to the takeover person only when they are in the receiving department and are not its sender (a CHECK forbids sender = receiver). */
export function canTakeHandover(h: { senderId: string; toDepartmentId: string }, takeover: { id: string; departmentIds: string[] }): boolean {
  return h.senderId !== takeover.id && takeover.departmentIds.includes(h.toDepartmentId);
}
