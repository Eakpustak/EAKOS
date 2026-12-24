import { db } from "./db";
import type { SessionUser } from "./tasks";
import { canAccessTask } from "./tasks";
import { isTaskHelper } from "./task-helpers";
import { canAccessProject } from "./projects";
import { canViewService } from "./service-requests";
import { canViewExpense } from "./expenses";
import { canViewPurchase } from "./purchases";
import type { ParentType } from "./attachments";

/**
 * Loads the parent and applies ITS access rule. Returns null for "missing" and "forbidden" alike, so ids cannot be probed.
 * `status` is the parent's status where it has one (expense, purchase, service, task), for the removal rule.
 */
export async function parentAccess(user: SessionUser, type: ParentType, id: string): Promise<{ status: string | null } | null> {
  switch (type) {
    case "task": {
      const t = await db.task.findUnique({ where: { id }, include: { helpers: { select: { userId: true } } } });
      return t && (canAccessTask(user, t) || isTaskHelper(user, t)) ? { status: t.status } : null;
    }
    case "project": {
      const p = await db.project.findUnique({ where: { id }, include: { members: { select: { userId: true } } } });
      return p && canAccessProject(user, p) ? { status: p.status } : null;
    }
    case "service": {
      const r = await db.serviceRequest.findUnique({ where: { id } });
      return r && canViewService(user, r) ? { status: r.status } : null;
    }
    case "expense": {
      const e = await db.expense.findUnique({ where: { id } });
      return e && canViewExpense(user, e) ? { status: e.status } : null;
    }
    case "purchase": {
      const p = await db.purchaseRequest.findUnique({ where: { id } });
      return p && canViewPurchase(user, p) ? { status: p.status } : null;
    }
  }
}

export function listAttachments(type: ParentType, id: string) {
  return db.attachment.findMany({
    where: { parentType: type, parentId: id }, orderBy: { createdAt: "asc" }, take: 50,
    select: { id: true, fileName: true, mimeType: true, sizeBytes: true, createdAt: true, uploadedById: true, parentType: true, uploadedBy: { select: { displayName: true } } },
  });
}
