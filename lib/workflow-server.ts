import type { Prisma } from "@prisma/client";
import type { Effects } from "./workflow";
import { projectDraftFromHandover } from "./projects";

/**
 * V3 slice 1.3: writes what `decideTransition` described, inside the CALLER's transaction. It never opens one of its own, so the stage change,
 * the timeline line, the notifications and the review flags either all happen or none do, together with whatever the calling action writes.
 *
 * Throws `Error("STALE")` when the deal is no longer in a stage the decision was made for (someone else moved it first). The action catches that
 * exactly as it did before, so the transaction rolls back and the person is told to reload.
 */
export type Tx = Prisma.TransactionClient;

export async function applyEffects(tx: Tx, e: Effects, actorId: string, now: Date = new Date()): Promise<void> {
  const s = e.stage;
  const res = await tx.lead.updateMany({
    where: { id: e.leadId, stage: { in: e.guard } },
    data: {
      lastActivityAt: now,
      ...(s ? {
        stage: s.to,
        // keep: pausing, resuming, delivery and completion leave the date the deal was won alone.
        ...(s.closedAt === "keep" ? {} : { closedAt: s.closedAt === "now" ? now : null }),
        lostReason: s.lostReason,
        closeReason: s.closeReason,
        heldFromStage: s.heldFromStage,
        ...(s.clearFollowUp ? { nextFollowUpAt: null } : {}),
      } : {}),
    },
  });
  if (res.count !== 1) throw new Error("STALE");
  if (e.timeline) await tx.leadInteraction.create({ data: { leadId: e.leadId, actorId, type: e.timeline.type, summary: e.timeline.summary } });
  for (const n of e.notifications) {
    await tx.notification.create({ data: { userId: n.userId, type: n.type, title: n.title, ...n.link } });
  }
  const f = e.reviewFlags;
  if (f.handoverId) await tx.handoverEvent.create({ data: { handoverId: f.handoverId, actorId, type: "deal_review", detail: { text: f.note } } });
  if (f.projectId) await tx.projectEvent.create({ data: { projectId: f.projectId, actorId, type: "deal_review", note: f.note } });
  // A quotation for a deal already at PROPOSAL changes nothing about the deal; its own action audits the quotation.
  if (s) await tx.auditEvent.create({ data: { actorUserId: actorId, action: e.audit.action, resourceType: "lead", resourceId: e.leadId, outcome: "success", metadata: e.audit.metadata } });
}

/** The open delivery handover and unfinished project of a deal, in the shape `DealContext` wants. Used by every action that may flag them. */
export async function loadDealWork(tx: Pick<Tx, "handover" | "project">, leadId: string) {
  const handover = await tx.handover.findFirst({
    where: { leadId, status: { in: ["PENDING", "CLARIFICATION_REQUESTED", "ACCEPTED"] } },
    orderBy: { createdAt: "desc" },
    select: { id: true, receiverId: true, senderId: true, status: true, title: true },
  });
  const project = await tx.project.findFirst({
    where: { handover: { leadId }, status: { notIn: ["COMPLETED", "CANCELLED"] } },
    orderBy: { createdAt: "desc" },
    select: { id: true, ownerId: true, status: true, name: true },
  });
  return { handover, project };
}

/**
 * V3 slice 1.4: the project an accepted delivery handover starts. Runs inside the caller's transaction (`actOnHandover`), after the handover's
 * guarded status update succeeded, so the handover, the project and the deal's move to DELIVERY all happen or none do.
 *
 * Idempotency is the database's: `Project.handoverId` and `Project.clientToken` are unique. A second create for the same handover throws
 * Prisma P2002, which rolls the caller's transaction back; the action then looks the project up and shows it.
 * It writes only the project's own records. The sender is already told by `handover.accepted`, and the deal's timeline and owner notification
 * come from `applyEffects`, so nothing is written twice for one accept.
 */
export async function createProjectFromHandover(
  tx: Tx,
  h: { id: string; title: string; deliverable: string; toDepartmentId: string },
  actor: { id: string },
  ownerId: string,
  now: Date = new Date(),
): Promise<{ id: string }> {
  const draft = projectDraftFromHandover(h);
  const project = await tx.project.create({
    data: {
      name: draft.name, description: draft.description, status: draft.status,
      departmentId: h.toDepartmentId, ownerId, createdById: actor.id, handoverId: h.id, clientToken: `handover-${h.id}`,
    },
  });
  await tx.projectEvent.create({ data: { projectId: project.id, actorId: actor.id, type: "created", toStatus: draft.status } });
  await tx.handoverEvent.create({ data: { handoverId: h.id, actorId: actor.id, type: "project_created", detail: { projectId: project.id } } });
  if (ownerId !== actor.id) {
    await tx.notification.create({ data: { userId: ownerId, type: "project.assigned", title: "You were made delivery owner of a project", projectId: project.id } });
  }
  await tx.auditEvent.create({ data: { actorUserId: actor.id, action: "project.create", resourceType: "project", resourceId: project.id, outcome: "success", metadata: { handoverId: h.id, via: "handover.accept", at: now.toISOString() } } });
  return { id: project.id };
}
