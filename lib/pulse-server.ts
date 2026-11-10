import type { Prisma } from "@prisma/client";
import { db } from "./db";
import { suggestProjectCompleted, suggestProjectProgress, suggestProjectStarted, type SuggestedPulse } from "./pulse";
import { progressPoint } from "./projects";

export async function isPulseContributor(userId: string): Promise<boolean> {
  return !!(await db.pulseContributor.findUnique({ where: { userId }, select: { id: true } }));
}

type Tx = Prisma.TransactionClient;

/** Writes a suggestion once (the unique sourceKey makes a repeat a no-op). It waits IN_REVIEW for the Administrator. */
async function put(tx: Tx, s: SuggestedPulse, project: { id: string; departmentId: string }, actorId: string) {
  await tx.pulseUpdate.createMany({
    data: [{
      sourceKey: s.sourceKey, title: s.title, summary: s.summary, category: s.category, status: "IN_REVIEW",
      eventAt: new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`),
      authorId: actorId, projectId: project.id, departmentId: project.departmentId, progressPct: s.progressPct,
    }],
    skipDuplicates: true,
  });
}

/** Called inside the transaction that changes the project. */
export async function suggestForProject(
  tx: Tx, event: { kind: "started" } | { kind: "completed" } | { kind: "progress"; pct: number },
  project: { id: string; name: string; departmentId: string }, actorId: string,
) {
  const dep = await tx.department.findUnique({ where: { id: project.departmentId }, select: { name: true } });
  const p = { id: project.id, name: project.name, departmentName: dep?.name ?? "The team" };
  if (event.kind === "started") return put(tx, suggestProjectStarted(p), project, actorId);
  if (event.kind === "completed") return put(tx, suggestProjectCompleted(p), project, actorId);
  const point = progressPoint(event.pct);
  const s = point ? suggestProjectProgress(p, point) : null;
  if (s) await put(tx, s, project, actorId);
}
