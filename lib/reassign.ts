import { canManageProject, LIVE_PROJECT_STATUSES, type ProjectLike, type ProjectViewer } from "./projects";

/**
 * V3 slice 4.4: reassignment rules. Pure: no DB, no session. The server actions load the rows, call these, then write the change, the
 * ownership event and the notices in ONE transaction with a guarded `updateMany` on the old value (STALE if someone else got there first).
 *
 * Three owners can change; each keeps its own history line, and nothing is ever rewritten:
 *  - LEAD owner: already exists (`reassignLead`, writes a `LeadInteraction` of type OWNER). Not changed here.
 *  - HANDOVER receiver, only while PENDING (a clarification or an accepted handover has a person already working it).
 *    Who: the current receiver (passes it to a colleague) or a head of the receiving department. NOT the sender, not Administrator alone.
 *    New receiver: ACTIVE, in the receiving department, not the sender (a CHECK forbids sender = receiver), not the current receiver.
 *    The acknowledgement clock restarts for the new person (`sentAt`), so they get a full window and are not escalated for time they never had.
 *  - PROJECT owner, while the project is live (Planning, Active, On hold, Maintenance). Who: the owner or a head of the project's department.
 *    New owner: ACTIVE and in the project's department, not the current owner.
 * The old and the new person are both told (the actor is not told about their own act). Notices say what happened, never why (RULES 3).
 */
export type Candidate = { id: string; status: string; departmentIds: string[] } | null;
export type ReassignFail = { ok: false; code: "FORBIDDEN" | "STATE" | "CANDIDATE" | "ALREADY"; message: string };

type HandoverViewer = { id: string; memberships: { departmentId: string; type: string }[] };
const isHeadOf = (u: HandoverViewer, departmentId: string) => u.memberships.some((m) => m.type === "HEAD" && m.departmentId === departmentId);

export type ReceiverDecision = { ok: true; from: string; to: string } | ReassignFail;

export function decideReceiverChange(
  viewer: HandoverViewer,
  h: { status: string; senderId: string; receiverId: string; toDepartmentId: string },
  candidate: Candidate,
): ReceiverDecision {
  if (viewer.id !== h.receiverId && !isHeadOf(viewer, h.toDepartmentId)) {
    return { ok: false, code: "FORBIDDEN", message: "Only the current receiver or the head of the receiving department can pass this on." };
  }
  if (h.status !== "PENDING") return { ok: false, code: "STATE", message: "The receiver can only change while the handover is waiting for acknowledgement." };
  if (!candidate || candidate.status !== "ACTIVE" || !candidate.departmentIds.includes(h.toDepartmentId)) {
    return { ok: false, code: "CANDIDATE", message: "The new receiver must be an active member of the receiving department." };
  }
  if (candidate.id === h.senderId) return { ok: false, code: "CANDIDATE", message: "The sender cannot also be the receiver." };
  if (candidate.id === h.receiverId) return { ok: false, code: "ALREADY", message: "That person is already the receiver." };
  return { ok: true, from: h.receiverId, to: candidate.id };
}

export type OwnerDecision = { ok: true; from: string; to: string } | ReassignFail;

export function decideProjectOwnerChange(viewer: ProjectViewer, project: ProjectLike, candidate: Candidate): OwnerDecision {
  if (!canManageProject(viewer, project)) return { ok: false, code: "FORBIDDEN", message: "Only the project owner or the department head can change the owner." };
  if (!LIVE_PROJECT_STATUSES.includes(project.status as (typeof LIVE_PROJECT_STATUSES)[number])) {
    return { ok: false, code: "STATE", message: "The owner can only change while the project is in progress or in maintenance." };
  }
  if (!candidate || candidate.status !== "ACTIVE" || !candidate.departmentIds.includes(project.departmentId)) {
    return { ok: false, code: "CANDIDATE", message: "The new owner must be an active member of the project's department." };
  }
  if (candidate.id === project.ownerId) return { ok: false, code: "ALREADY", message: "That person already owns this project." };
  return { ok: true, from: project.ownerId, to: candidate.id };
}

/** History lines. `reason` is only ever one of the fixed offboarding texts or nothing; names are the display names of both people. */
export function receiverChangedText(fromName: string, toName: string): string {
  return `Receiver changed from ${fromName} to ${toName}. The acknowledgement time starts again.`;
}
export function ownerChangedText(fromName: string, toName: string): string {
  return `Owner changed from ${fromName} to ${toName}.`;
}
export const OFFBOARD_LEAD_TEXT = "Owner changed because the previous owner left the company.";

/** Who gets a notice: the new person always, the old person unless they did it themselves, never the actor twice. */
export function reassignRecipients(actorId: string, from: string, to: string): { to: string; from: string | null } {
  return { to, from: from !== actorId && from !== to ? from : null };
}

/** The new person need not be told when they did it to themselves (taking over their own queue's item). */
export function shouldTellNewPerson(actorId: string, to: string): boolean {
  return actorId !== to;
}

/** Offboarding hook: what is listed for the person doing the offboarding. No client names, titles or amounts: Administrator reads counts and references, heads open the records. */
export type OpenRecordRow = { kind: "deal" | "handover" | "project"; ref: string; detail: string };
export function openRecordRows(
  deals: { ref: string; stageLabel: string }[],
  handovers: { ref: string; departmentName: string; waiting: string }[],
  projects: { ref: string; departmentName: string; statusLabel: string }[],
  limit = 10,
): { rows: OpenRecordRow[]; more: number } {
  const all: OpenRecordRow[] = [
    ...deals.map((d) => ({ kind: "deal" as const, ref: d.ref, detail: d.stageLabel })),
    ...handovers.map((h) => ({ kind: "handover" as const, ref: h.ref, detail: `${h.departmentName}, waiting ${h.waiting}` })),
    ...projects.map((p) => ({ kind: "project" as const, ref: p.ref, detail: `${p.departmentName}, ${p.statusLabel.toLowerCase()}` })),
  ];
  return { rows: all.slice(0, limit), more: Math.max(0, all.length - limit) };
}
