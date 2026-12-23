import { db } from "./db";
import { DONE_STATUSES } from "./incidents";
import { CLOSED_STAGES } from "./leads";
import { EMPTY_WORK, type OpenWork } from "./offboarding";
import { dealRef } from "./deal-access";
import { STAGE_LABEL } from "./leads";
import { projectStatusLabel } from "./projects";
import { ageLabel } from "./handovers";
import { openRecordRows } from "./reassign";
import { OPEN_STATUSES } from "./tasks";

/** Open work that belongs to one person right now. Same definitions the offboarding action moves (keep the two in step). */
export async function loadOpenWork(userId: string): Promise<OpenWork> {
  const [tasks, leads, projects, checklistItems, handovers, incidents, serviceRequests, assets] = await Promise.all([
    db.task.count({ where: { assigneeId: userId, status: { in: [...OPEN_STATUSES] } } }),
    db.lead.count({ where: { ownerId: userId, stage: { notIn: [...CLOSED_STAGES] } } }),
    db.project.count({ where: { ownerId: userId, status: { in: ["PLANNING", "ACTIVE", "ON_HOLD", "MAINTENANCE"] } } }),
    db.caseItem.count({ where: { ownerId: userId, status: "OPEN", case: { status: "OPEN" } } }),
    db.handover.count({ where: { receiverId: userId, status: { in: ["PENDING", "CLARIFICATION_REQUESTED"] } } }),
    db.incident.count({ where: { assigneeId: userId, status: { notIn: [...DONE_STATUSES] } } }),
    db.serviceRequest.count({ where: { assigneeId: userId, status: { in: ["OPEN", "IN_PROGRESS"] } } }),
    db.techAsset.count({ where: { ownerId: userId } }),
  ]);
  return { ...EMPTY_WORK, tasks, leads, projects, checklistItems, handovers, incidents, serviceRequests, assets };
}

/**
 * V3 slice 4.4: the deals, handovers and projects that will move, named by reference only (D-XXXXXX, department, stage or status). No client
 * names, titles or amounts: the Administrator role grants no access to those (RULES 2.7). Read-only; same filters as `loadOpenWork`.
 */
export async function loadOpenRecords(userId: string, now: Date = new Date()) {
  const [deals, handovers, projects] = await Promise.all([
    db.lead.findMany({ where: { ownerId: userId, stage: { notIn: [...CLOSED_STAGES] } }, orderBy: { lastActivityAt: "desc" }, take: 10, select: { id: true, stage: true } }),
    db.handover.findMany({ where: { receiverId: userId, status: { in: ["PENDING", "CLARIFICATION_REQUESTED"] } }, orderBy: { sentAt: "asc" }, take: 10, select: { id: true, sentAt: true, toDepartment: { select: { name: true } } } }),
    db.project.findMany({ where: { ownerId: userId, status: { in: ["PLANNING", "ACTIVE", "ON_HOLD", "MAINTENANCE"] } }, orderBy: { updatedAt: "desc" }, take: 10, select: { id: true, status: true, department: { select: { name: true } } } }),
  ]);
  return openRecordRows(
    deals.map((d) => ({ ref: dealRef(d.id), stageLabel: STAGE_LABEL[d.stage] ?? d.stage })),
    handovers.map((h) => ({ ref: `H-${h.id.slice(-6).toUpperCase()}`, departmentName: h.toDepartment.name, waiting: ageLabel(h.sentAt, now) })),
    projects.map((p) => ({ ref: `P-${p.id.slice(-6).toUpperCase()}`, departmentName: p.department.name, statusLabel: projectStatusLabel(p.status) })),
  );
}

