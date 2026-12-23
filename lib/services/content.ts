import type { Prisma } from "@prisma/client";
import { db } from "../db";
import { audienceWhere, canAskToConfirm, mustConfirm, type AckItem } from "../content-ack";
import { canReadItem, type HubViewer } from "../hub";
import { ServiceError } from "./errors";

/** Confirming that a hub item was read (lib/content-ack.ts). Same contract as lib/services/tasks.ts. */

async function itemFor(actor: HubViewer, id: string): Promise<AckItem & { id: string }> {
  const i = await db.contentItem.findUnique({ where: { id }, include: { audiences: { select: { departmentId: true } } } });
  const item = i && { id: i.id, status: i.status, authorId: i.authorId, version: i.version, ackFromVersion: i.ackFromVersion, audienceScope: i.audienceScope, audienceDepartmentIds: i.audiences.map((a) => a.departmentId) };
  if (!item || !canReadItem(actor, item)) throw new ServiceError("NOT_FOUND", "That item is not available to you.");
  return item;
}

const audit = (tx: Prisma.TransactionClient, actorUserId: string, action: string, resourceId: string, version: number) =>
  tx.auditEvent.create({ data: { actorUserId, action, resourceType: "content", resourceId, outcome: "success", metadata: { version } } });

/** Asks the audience to confirm the current version. Everyone who has not confirmed it is told; asking twice changes nothing. */
export async function askToConfirm(actor: HubViewer, contentId: string): Promise<{ changed: boolean; asked: number }> {
  const item = await itemFor(actor, contentId);
  if (!canAskToConfirm(actor, item)) throw new ServiceError("FORBIDDEN", "Only someone who may publish this item can ask, and only while it is published.");
  if (item.ackFromVersion === item.version) return { changed: false, asked: 0 };
  return db.$transaction(async (tx) => {
    const r = await tx.contentItem.updateMany({ where: { id: item.id, version: item.version, status: "PUBLISHED", ackFromVersion: item.ackFromVersion }, data: { ackFromVersion: item.version } });
    if (r.count !== 1) throw new ServiceError("STALE", "This item changed since you opened it. Review it and try again.");
    const people = await tx.user.findMany({ where: { ...audienceWhere(item), id: { not: actor.id }, contentAcknowledgements: { none: { contentId: item.id, version: item.version } } }, select: { id: true } });
    await tx.notification.createMany({ data: people.map((p) => ({ userId: p.id, type: "content.confirm", title: "Please read a company hub item and confirm it", contentId: item.id })) });
    await audit(tx, actor.id, "content.confirm_asked", item.id, item.version);
    return { changed: true, asked: people.length };
  });
}

/** Stops asking. What people already confirmed is kept. */
export async function stopAskingToConfirm(actor: HubViewer, contentId: string): Promise<{ changed: boolean }> {
  const item = await itemFor(actor, contentId);
  if (!canAskToConfirm(actor, item)) throw new ServiceError("FORBIDDEN", "Only someone who may publish this item can change this.");
  if (item.ackFromVersion === null) return { changed: false };
  return db.$transaction(async (tx) => {
    const r = await tx.contentItem.updateMany({ where: { id: item.id, ackFromVersion: item.ackFromVersion }, data: { ackFromVersion: null } });
    if (r.count) await audit(tx, actor.id, "content.confirm_stopped", item.id, item.version);
    return { changed: r.count === 1 };
  });
}

/** `version` is the one the person had on screen: if the text changed meanwhile, they are asked to read it again. */
export async function confirmRead(actor: HubViewer, contentId: string, version: number): Promise<{ changed: boolean }> {
  const item = await itemFor(actor, contentId);
  const last = await db.contentAcknowledgement.aggregate({ where: { contentId: item.id, userId: actor.id }, _max: { version: true } });
  if (!mustConfirm(actor, item, last._max.version)) return { changed: false };
  if (version !== item.version) throw new ServiceError("STALE", "This item changed since you opened it. Read the new version, then confirm.");
  return db.$transaction(async (tx) => {
    const r = await tx.contentAcknowledgement.createMany({ data: [{ contentId: item.id, userId: actor.id, version }], skipDuplicates: true });
    if (r.count) await audit(tx, actor.id, "content.confirmed", item.id, version);
    return { changed: r.count === 1 };
  });
}

/** For whoever may publish the item: how many of today's audience confirmed, and who has not. */
export async function readReport(actor: HubViewer, contentId: string): Promise<{ total: number; waiting: string[] } | null> {
  const item = await itemFor(actor, contentId);
  if (!canAskToConfirm(actor, item) || item.ackFromVersion === null) return null;
  const people = await db.user.findMany({
    where: audienceWhere(item), orderBy: { displayName: "asc" },
    select: { displayName: true, contentAcknowledgements: { where: { contentId: item.id, version: { gte: item.ackFromVersion } }, take: 1, select: { id: true } } },
  });
  return { total: people.length, waiting: people.filter((p) => !p.contentAcknowledgements.length).map((p) => p.displayName) };
}
