import type { Prisma } from "@prisma/client";
import { db } from "./db";
import { DONE_STATUSES } from "./incidents";
import { TECHNOLOGY_SLUG } from "./checklists";
import {
  INCIDENT_OPENED_TITLE, INCIDENT_RECOVERED_TITLE, incidentDescription, incidentTitle, planEvent, recoveryNote,
} from "./monitoring";
import type { KumaEvent } from "./monitoring";

export type IngestResult = { duplicate: boolean; monitorId: string; status: string; incidentId: string | null; opened: boolean };

const isUnique = (e: unknown) => typeof e === "object" && !!e && "code" in e && (e as { code: unknown }).code === "P2002";

/**
 * Apply one Uptime Kuma event. One transaction: history row, current state, incident, notifications, audit.
 *
 * Duplicates are harmless: the history row has a unique key built from monitor, status and time, and a second delivery
 * of the same event does nothing. Two different DOWN events racing each other cannot open two incidents: the database
 * allows one unresolved incident per monitor, and the loser is retried once and then finds the winner's incident.
 */
export async function ingestEvent(e: KumaEvent): Promise<IngestResult> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await db.$transaction((tx) => apply(tx, e));
    } catch (err) {
      if (attempt === 0 && isUnique(err)) continue;
      throw err;
    }
  }
}

async function recipients(tx: Prisma.TransactionClient, ownerId: string | null, extra: (string | null)[] = []): Promise<string[]> {
  const heads = await tx.departmentMembership.findMany({
    where: { type: "HEAD", department: { slug: TECHNOLOGY_SLUG }, user: { status: "ACTIVE" } }, select: { userId: true },
  });
  const wanted = new Set<string>(heads.map((h) => h.userId));
  for (const id of [ownerId, ...extra]) if (id) wanted.add(id);
  if (wanted.size === 0) return [];
  const active = await tx.user.findMany({ where: { id: { in: [...wanted] }, status: "ACTIVE" }, select: { id: true } });
  return active.map((u) => u.id);
}

async function apply(tx: Prisma.TransactionClient, e: KumaEvent): Promise<IngestResult> {
  const seen = await tx.monitorEvent.findUnique({ where: { dedupeKey: e.dedupeKey }, select: { monitorId: true } });
  if (seen) {
    const m = await tx.monitor.findUnique({ where: { id: seen.monitorId }, select: { id: true, status: true } });
    return { duplicate: true, monitorId: seen.monitorId, status: m?.status ?? "UNKNOWN", incidentId: null, opened: false };
  }

  let m = await tx.monitor.findUnique({ where: { externalId: e.externalId } });
  if (!m) m = await tx.monitor.create({ data: { externalId: e.externalId, name: e.name, url: e.url, kind: e.kind } });
  else if (m.name !== e.name || m.url !== e.url || m.kind !== e.kind) m = await tx.monitor.update({ where: { id: m.id }, data: { name: e.name, url: e.url, kind: e.kind } });

  const plan = planEvent({ status: m.status, lastEventAt: m.lastEventAt, autoIncidents: m.autoIncidents }, e);
  await tx.monitorEvent.create({
    data: {
      monitorId: m.id, status: e.status, occurredAt: e.at, message: e.message, pingMs: e.pingMs, dedupeKey: e.dedupeKey,
      previousStatus: plan.apply && plan.changed ? m.status : null,
    },
  });
  if (plan.apply) {
    await tx.monitor.update({
      where: { id: m.id },
      data: { status: plan.newStatus, lastEventAt: e.at, lastPingMs: e.pingMs, ...(plan.changed ? { lastStatusChangeAt: e.at } : {}) },
    });
  }

  let incidentId: string | null = null, opened = false;
  const open = await tx.incident.findFirst({ where: { monitorId: m.id, status: { notIn: [...DONE_STATUSES] } }, select: { id: true, status: true, assigneeId: true } });
  incidentId = open?.id ?? null;

  const owner = m.assetId ? (await tx.techAsset.findUnique({ where: { id: m.assetId }, select: { ownerId: true } }))?.ownerId ?? null : null;

  if (plan.openIncident && !open) {
    const inc = await tx.incident.create({
      data: { title: incidentTitle(m.name), description: incidentDescription(m, e.message, e.at), severity: m.severity, assetId: m.assetId, monitorId: m.id },
      select: { id: true },
    });
    await tx.incidentEvent.create({ data: { incidentId: inc.id, actorId: null, action: "detected", toStatus: "OPEN", comment: e.message } });
    for (const uid of await recipients(tx, owner)) await tx.notification.create({ data: { userId: uid, type: "incident.opened", title: INCIDENT_OPENED_TITLE, incidentId: inc.id } });
    incidentId = inc.id; opened = true;
  } else if (plan.noteRecovery && open) {
    await tx.incidentEvent.create({ data: { incidentId: open.id, actorId: null, action: "recovered", fromStatus: open.status, toStatus: open.status, comment: recoveryNote(e.message) } });
    for (const uid of await recipients(tx, owner, [open.assigneeId])) await tx.notification.create({ data: { userId: uid, type: "incident.recovered", title: INCIDENT_RECOVERED_TITLE, incidentId: open.id } });
  }

  await tx.auditEvent.create({
    data: { actorUserId: null, action: "monitoring.event", resourceType: "monitor", resourceId: m.id, outcome: "success", metadata: { status: e.status, changed: plan.changed, applied: plan.apply, incidentId, opened } },
  });
  return { duplicate: false, monitorId: m.id, status: plan.newStatus, incidentId, opened };
}
