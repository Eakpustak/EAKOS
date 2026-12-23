import { deliveryEventText } from "./project-delivery";
import type { Prisma } from "@prisma/client";

/**
 * Project and milestone rules (WORKFLOWS 3 steps 8-11, PHASES 5). Pure: no DB, no session.
 *
 * Decisions (also MEMORY 18):
 *  - A project has ONE delivery owner and belongs to ONE department (the delivering one).
 *  - Visible to: owner, listed members, creator, and the head(s) of the project's department.
 *    Plain department membership and the Administrator role grant nothing (RULES 2.3, 2.7).
 *  - Managed (milestones, members, status, tasks) by: owner and the department head(s).
 *  - A project from a handover may only be created by the handover's RECEIVER, once it is ACCEPTED,
 *    and only once per handover. The sender (Sales) keeps customer ownership and sees the outcome on the lead.
 */

/**
 * Lifecycle: Planning -> Active -> (On hold) -> Completed -> Maintenance -> Completed -> ...
 * Completed is NOT the end of a project: it stays open for maintenance work, keeps its full history, and may enter Maintenance
 * (post-delivery support) and return to Completed any number of times. Only Cancelled is final.
 */
export const PROJECT_STATUSES = ["PLANNING", "ACTIVE", "ON_HOLD", "COMPLETED", "MAINTENANCE", "CANCELLED"] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];
/** Delivery is still happening: milestones, members and ordinary tasks may change. */
export const OPEN_PROJECT_STATUSES: ProjectStatus[] = ["PLANNING", "ACTIVE", "ON_HOLD"];
/** Delivered projects: post-delivery (maintenance) work is accepted here. */
export const DELIVERED_PROJECT_STATUSES: ProjectStatus[] = ["COMPLETED", "MAINTENANCE"];
/** Everything that is still "alive" for counts such as "projects in progress". */
export const LIVE_PROJECT_STATUSES: ProjectStatus[] = [...OPEN_PROJECT_STATUSES, "MAINTENANCE"];
export const PROJECT_STATUS_LABEL: Record<string, string> = {
  PLANNING: "Planning", ACTIVE: "Active", ON_HOLD: "On hold", COMPLETED: "Completed", MAINTENANCE: "Maintenance", CANCELLED: "Cancelled",
};
/** The main path shown as a stepper on the project page. On hold and Cancelled are shown as a state on that path. */
export const LIFECYCLE_STEPS: ProjectStatus[] = ["PLANNING", "ACTIVE", "COMPLETED", "MAINTENANCE"];
/** Views of the project list. */
export const PROJECT_VIEWS = [
  { key: "open", label: "In progress", statuses: [...OPEN_PROJECT_STATUSES] },
  { key: "completed", label: "Completed", statuses: ["COMPLETED"] },
  { key: "maintenance", label: "Maintenance", statuses: ["MAINTENANCE"] },
  { key: "cancelled", label: "Cancelled", statuses: ["CANCELLED"] },
  { key: "all", label: "All", statuses: [...PROJECT_STATUSES] },
] as const;
export type ProjectViewKey = (typeof PROJECT_VIEWS)[number]["key"];
export function projectView(key: string | undefined): (typeof PROJECT_VIEWS)[number] {
  return PROJECT_VIEWS.find((v) => v.key === key) ?? PROJECT_VIEWS[0];
}
export function projectStatusLabel(s: string): string {
  return Object.prototype.hasOwnProperty.call(PROJECT_STATUS_LABEL, s) ? PROJECT_STATUS_LABEL[s] : s;
}
export const MAX_NAME = 200;
export const MAX_DESCRIPTION = 5000;

export type ProjectViewer = { id: string; memberships: { departmentId: string; type: string }[] };
export type ProjectLike = {
  ownerId: string; createdById: string; departmentId: string; status: string;
  members?: { userId: string }[];
};

function heads(u: ProjectViewer): string[] {
  return u.memberships.filter((m) => m.type === "HEAD").map((m) => m.departmentId);
}

export function canAccessProject(u: ProjectViewer, p: ProjectLike): boolean {
  return (
    p.ownerId === u.id || p.createdById === u.id ||
    !!p.members?.some((m) => m.userId === u.id) ||
    heads(u).includes(p.departmentId)
  );
}

export function canManageProject(u: ProjectViewer, p: ProjectLike): boolean {
  return p.ownerId === u.id || heads(u).includes(p.departmentId);
}

/** Prisma filter equivalent of `canAccessProject`. Keep in step with it. */
export function visibleProjectWhere(u: ProjectViewer): Prisma.ProjectWhereInput {
  const h = heads(u);
  return {
    OR: [
      { ownerId: u.id }, { createdById: u.id }, { members: { some: { userId: u.id } } },
      ...(h.length ? [{ departmentId: { in: h } }] : []),
    ],
  };
}

// ---- Creating from a handover ----------------------------------------------------------------------

export type CreateFromHandover =
  | { ok: true }
  | { ok: false; message: string };

export function canCreateFromHandover(
  u: { id: string },
  h: { receiverId: string; status: string },
  existingProject: boolean,
): CreateFromHandover {
  if (h.receiverId !== u.id) return { ok: false, message: "Only the person who received the handover can start its project." };
  if (h.status !== "ACCEPTED") return { ok: false, message: "Accept the handover before creating its project." };
  if (existingProject) return { ok: false, message: "This handover already has a project." };
  return { ok: true };
}

// ---- Status ------------------------------------------------------------------------------------------

const NEXT: Record<ProjectStatus, ProjectStatus[]> = {
  PLANNING: ["ACTIVE", "ON_HOLD", "CANCELLED"],
  ACTIVE: ["ON_HOLD", "COMPLETED", "CANCELLED"],
  ON_HOLD: ["ACTIVE", "CANCELLED"],
  COMPLETED: ["MAINTENANCE"],
  MAINTENANCE: ["COMPLETED"],
  CANCELLED: [],
};

export function nextProjectStatuses(from: string): ProjectStatus[] {
  return Object.prototype.hasOwnProperty.call(NEXT, from) ? NEXT[from as ProjectStatus] : [];
}

export type StatusDecision =
  | { ok: true; to: ProjectStatus; completes: boolean; enteringMaintenance: boolean }
  | { ok: false; code: "FORBIDDEN" | "INVALID" | "ALREADY_DONE" | "OPEN_MILESTONES" | "OPEN_DELIVERABLES"; message: string };

/** Completing needs every milestone done (maintenance work is tasks, never milestones, so returning from Maintenance is not blocked): otherwise "completed" would hide unfinished delivery. */
export function decideProjectStatus(u: ProjectViewer, p: ProjectLike, to: string, openMilestones: number, openDeliverables = 0): StatusDecision {
  if (!(PROJECT_STATUSES as readonly string[]).includes(to)) return { ok: false, code: "INVALID", message: "Choose a valid status." };
  if (!canManageProject(u, p)) return { ok: false, code: "FORBIDDEN", message: "Only the project owner or the department head can change the status." };
  if (p.status === to) return { ok: false, code: "ALREADY_DONE", message: `This project is already ${projectStatusLabel(to).toLowerCase()}.` };
  if (!nextProjectStatuses(p.status).includes(to as ProjectStatus)) {
    return { ok: false, code: "INVALID", message: `A ${projectStatusLabel(p.status).toLowerCase()} project can't become ${projectStatusLabel(to).toLowerCase()}.` };
  }
  if (to === "COMPLETED" && p.status !== "MAINTENANCE" && openMilestones > 0) {
    return { ok: false, code: "OPEN_MILESTONES", message: `Finish or remove the ${openMilestones} open milestone${openMilestones === 1 ? "" : "s"} before completing the project.` };
  }
  if (to === "COMPLETED" && p.status !== "MAINTENANCE" && openDeliverables > 0) {
    return { ok: false, code: "OPEN_DELIVERABLES", message: `${openDeliverables} deliverable${openDeliverables === 1 ? " is" : "s are"} not accepted yet. Record the acceptance, or drop what is no longer needed, before completing the project.` };
  }
  return { ok: true, to: to as ProjectStatus, completes: to === "COMPLETED", enteringMaintenance: to === "MAINTENANCE" };
}

/** Milestones and ordinary delivery tasks can only change while delivery is open (Planning, Active, On hold). */
export function isProjectOpen(status: string): boolean {
  return (OPEN_PROJECT_STATUSES as string[]).includes(status);
}

/** Completed and Maintenance projects accept maintenance work: support, follow-up, small changes, renewals. */
export function acceptsMaintenanceWork(status: string): boolean {
  return (DELIVERED_PROJECT_STATUSES as string[]).includes(status);
}

/** A task can be added in every state except Cancelled: delivery tasks while open, maintenance tasks once delivered. */
export function canAddTask(status: string): boolean {
  return isProjectOpen(status) || acceptsMaintenanceWork(status);
}

/** The people on a project can change until it is cancelled, so a delivered project can still get a support person. */
export function canChangeMembers(status: string): boolean {
  return status !== "CANCELLED";
}

/** Text of a history line, written once and shown on the timeline. */
export function projectEventText(e: { type: string; fromStatus?: string | null; toStatus?: string | null }): string {
  if (e.type === "created") return `Project created${e.toStatus ? ` as ${projectStatusLabel(e.toStatus).toLowerCase()}` : ""}`;
  if (e.type === "status" && e.toStatus) {
    if (e.toStatus === "MAINTENANCE") return "Entered maintenance";
    if (e.toStatus === "COMPLETED" && e.fromStatus === "MAINTENANCE") return "Maintenance finished, back to completed";
    if (e.toStatus === "COMPLETED") return "Marked completed";
    if (e.toStatus === "ACTIVE" && e.fromStatus === "PLANNING") return "Started";
    return `Status changed to ${projectStatusLabel(e.toStatus).toLowerCase()}`;
  }
  if (e.type === "blocker") return "Blocked";
  if (e.type === "blocker_cleared") return "Blocker cleared";
  if (e.type === "owner_changed") return "Owner changed";
  if (e.type === "deal_review") return "Flagged for review: its deal changed";
  return deliveryEventText(e.type) ?? e.type;
}

/** Progress points worth telling the company about. */
export const PULSE_PROGRESS_POINTS = [25, 50, 75, 100] as const;
/** The highest point that `pct` has reached, or null below 25. */
export function progressPoint(pct: number): (typeof PULSE_PROGRESS_POINTS)[number] | null {
  let hit: (typeof PULSE_PROGRESS_POINTS)[number] | null = null;
  for (const p of PULSE_PROGRESS_POINTS) if (pct >= p) hit = p;
  return hit;
}

// ---- Progress ----------------------------------------------------------------------------------------

export function milestoneProgress(ms: { status: string }[]): { done: number; total: number; pct: number } {
  const total = ms.length;
  const done = ms.filter((m) => m.status === "DONE").length;
  return { done, total, pct: total === 0 ? 0 : Math.round((done / total) * 100) };
}

export function milestoneOverdue(m: { status: string; dueAt: Date | null }, todayStr: string): boolean {
  return m.status === "OPEN" && !!m.dueAt && m.dueAt.toISOString().slice(0, 10) < todayStr;
}

/** Note shown on the Sales lead timeline when delivery starts (the lead owner keeps customer ownership). */
/**
 * V3 slice 1.4: the project that accepting a delivery handover creates. Named after the handover, described by what was promised,
 * and started in PLANNING (the owner moves it to Active). Pure, so the write path has nothing to decide.
 */
export function projectDraftFromHandover(h: { title: string; deliverable: string }): { name: string; description: string | null; status: "PLANNING" } {
  const name = h.title.trim().slice(0, MAX_NAME) || "Delivery project";
  const description = h.deliverable.trim().slice(0, MAX_DESCRIPTION);
  return { name, description: description || null, status: "PLANNING" };
}

/**
 * Who owns the new project: the receiver unless they name another ACTIVE member of the delivering department on the accept screen.
 * `requestedIsMember` is the server's answer to "is the posted person an active member of the receiving department?"; the posted id is never trusted.
 */
export function resolveProjectOwner(
  receiverId: string, requestedId: string | null | undefined, requestedIsMember: boolean,
): { ok: true; ownerId: string } | { ok: false; message: string } {
  const want = (requestedId ?? "").trim();
  if (!want || want === receiverId) return { ok: true, ownerId: receiverId };
  if (!requestedIsMember) return { ok: false, message: "The delivery owner must be an active member of the delivering department." };
  return { ok: true, ownerId: want };
}

export function projectStartedNote(projectName: string, ownerName: string): string {
  return `Delivery project "${projectName}" started. Delivery owner: ${ownerName}.`.slice(0, 2000);
}
