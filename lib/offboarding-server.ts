import { db } from "./db";
import { DONE_STATUSES } from "./incidents";
import { CLOSED_STAGES } from "./leads";
import { EMPTY_WORK, type OpenWork } from "./offboarding";

/** Open work that belongs to one person right now. Same definitions the offboarding action moves (keep the two in step). */
export async function loadOpenWork(userId: string): Promise<OpenWork> {
  const [tasks, leads, projects, checklistItems, handovers, incidents, serviceRequests, assets] = await Promise.all([
    db.task.count({ where: { assigneeId: userId, status: { in: ["TODO", "IN_PROGRESS", "BLOCKED"] } } }),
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
