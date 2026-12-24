import { Prisma } from "@prisma/client";
import { z } from "zod";
import { db } from "../db";
import { canAnswerFeasibility, canAskFeasibility, FEASIBILITY_KINDS, FEASIBILITY_TEXT_MAX, KIND_LABEL, KIND_SLUG } from "../feasibility";
import { canAccessLead, canManageLead, type LeadViewer } from "../lead-stages";
import { ServiceError } from "./errors";

/** Asking and answering "can we deliver this?" (lib/feasibility.ts). Same contract as lib/services/tasks.ts. */

const text = (what: string) => z.string().trim().min(10, what).max(FEASIBILITY_TEXT_MAX, `That is too long (max ${FEASIBILITY_TEXT_MAX})`);
type Tx = Prisma.TransactionClient;
const audit = (tx: Tx, actorUserId: string, action: string, leadId: string, kind: string) =>
  tx.auditEvent.create({ data: { actorUserId, action, resourceType: "lead", resourceId: leadId, outcome: "success", metadata: { kind } } });

async function run<T>(name: string, body: (tx: Tx) => Promise<T>): Promise<T> {
  try {
    return await db.$transaction(body);
  } catch (e) {
    if (e instanceof ServiceError) throw e;
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") throw new ServiceError("STALE", "That team was already asked and has not answered yet.");
    console.error(`${name} failed`, e instanceof Error ? e.name : "error");
    throw new ServiceError("FAILED", "That could not be saved. Nothing was changed.");
  }
}

async function leadFor(actor: LeadViewer, id: string) {
  const l = await db.lead.findUnique({ where: { id }, select: { id: true, ownerId: true, createdById: true, stage: true } });
  if (!l || !canAccessLead(actor, l)) throw new ServiceError("NOT_FOUND", "That deal does not exist, or you cannot open it.");
  return l;
}

/** `brief` is all the other team sees of the deal, so Sales decides what to share. */
export async function askFeasibility(actor: LeadViewer, leadId: string, input: { kind: unknown; brief: unknown }): Promise<void> {
  const lead = await leadFor(actor, leadId);
  if (!canAskFeasibility(actor, lead)) throw new ServiceError("FORBIDDEN", "The deal's owner or the Sales head can ask, once the deal is qualified and before it goes to delivery.");
  const kind = z.enum(FEASIBILITY_KINDS).safeParse(input.kind);
  if (!kind.success) throw new ServiceError("INVALID", "Choose which team to ask.", "kind");
  const brief = text("Describe what has to be delivered, how much and by when.").safeParse(input.brief ?? "");
  if (!brief.success) throw new ServiceError("INVALID", brief.error.issues[0].message, "brief");
  const heads = await db.user.findMany({ where: { status: "ACTIVE", id: { not: actor.id }, memberships: { some: { type: "HEAD", department: { slug: KIND_SLUG[kind.data] } } } }, select: { id: true } });
  if (!heads.length) throw new ServiceError("INVALID", `${KIND_LABEL[kind.data]} has no other department head who could answer. Ask an administrator to set one.`, "kind");
  await run("askFeasibility", async (tx) => {
    await tx.feasibilityCheck.create({ data: { leadId: lead.id, kind: kind.data, brief: brief.data, requestedById: actor.id } });
    await tx.leadInteraction.create({ data: { leadId: lead.id, actorId: actor.id, type: "NOTE", summary: `Asked ${KIND_LABEL[kind.data]} if this is feasible` } });
    for (const h of heads) await tx.notification.create({ data: { userId: h.id, type: "feasibility.requested", title: "A feasibility check needs your answer" } });
    await audit(tx, actor.id, "lead.feasibility_ask", lead.id, kind.data);
  });
}

export async function withdrawFeasibility(actor: LeadViewer, checkId: string): Promise<{ leadId: string }> {
  const c = await db.feasibilityCheck.findUnique({ where: { id: checkId } });
  if (!c) throw new ServiceError("NOT_FOUND", "That check does not exist.");
  const lead = await leadFor(actor, c.leadId);
  if (!canManageLead(actor, lead)) throw new ServiceError("FORBIDDEN", "Only the deal's owner or the Sales head can withdraw this.");
  await run("withdrawFeasibility", async (tx) => {
    const r = await tx.feasibilityCheck.updateMany({ where: { id: c.id, status: "PENDING" }, data: { status: "WITHDRAWN", decidedById: actor.id, decidedAt: new Date() } });
    if (r.count !== 1) throw new ServiceError("STALE", "This check was already answered or withdrawn.");
    await audit(tx, actor.id, "lead.feasibility_withdraw", c.leadId, c.kind);
  });
  return { leadId: c.leadId };
}

export async function answerFeasibility(actor: LeadViewer, checkId: string, input: { feasible: boolean; note: unknown }): Promise<void> {
  const c = await db.feasibilityCheck.findUnique({ where: { id: checkId }, include: { lead: { select: { ownerId: true } } } });
  // The same answer for "no such check" and "another team's", so ids cannot be probed.
  const mine = c && (c.requestedById === actor.id || canAnswerFeasibility(actor, c));
  if (!c || !mine) throw new ServiceError("NOT_FOUND", "That check does not exist, or it is not for your team.");
  if (!canAnswerFeasibility(actor, c)) throw new ServiceError("FORBIDDEN", "You asked this question, so someone else has to answer it.");
  const note = text(input.feasible ? "Say what it depends on: time, people, cost." : "Say why not, and what would make it possible.").safeParse(input.note ?? "");
  if (!note.success) throw new ServiceError("INVALID", note.error.issues[0].message, "note");
  await run("answerFeasibility", async (tx) => {
    const r = await tx.feasibilityCheck.updateMany({ where: { id: c.id, status: "PENDING" }, data: { status: input.feasible ? "FEASIBLE" : "NOT_FEASIBLE", decidedById: actor.id, decidedAt: new Date(), note: note.data } });
    if (r.count !== 1) throw new ServiceError("STALE", "This check was already answered or withdrawn.");
    await tx.leadInteraction.create({ data: { leadId: c.leadId, actorId: actor.id, type: "NOTE", summary: `${KIND_LABEL[c.kind]}: ${input.feasible ? "feasible" : "not feasible"}. ${note.data}` } });
    for (const userId of new Set([c.requestedById, c.lead.ownerId])) if (userId !== actor.id) await tx.notification.create({ data: { userId, type: "deal.feasibility", title: "A feasibility check on your deal was answered", leadId: c.leadId } });
    await audit(tx, actor.id, "lead.feasibility_answer", c.leadId, c.kind);
  });
}
