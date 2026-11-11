import { db } from "./db";
import { DEPT } from "./dept-rules";
import { OPEN_STAGES } from "./lead-stages";
import { loadSla } from "./sla-server";
import { OPEN_PROJECT_STATES } from "./sla";
import { escalationKey, escalationLink, planEscalations, type Candidate, type EscalationKind, type Planned } from "./escalation";

/**
 * V3 slice 4.2: finds handovers, deals and projects past their time limit and notifies the owner, then the head at twice the limit.
 * Reads with narrow selects (ids, dates, owner and department only), so nothing is loaded that a notification would not need.
 * Each notice is written with its idempotency row in ONE transaction: the unique key on `Escalation` makes a second run, or a second
 * server process, fail the insert and skip, so there is never a double notice and never a notice without its record.
 * A kind that fails to load is reported in `failed` and does not stop the other two (RULES 5: no swallowed errors; the worker logs it).
 */
const MAX_PER_KIND = 300;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

export type EscalationRun = { planned: number; sent: number; skipped: number; failed: string[] };

const code = (e: unknown): string | undefined => (e as { code?: string } | null)?.code;

export async function runEscalations(now: Date = new Date()): Promise<EscalationRun> {
  const run: EscalationRun = { planned: 0, sent: 0, skipped: 0, failed: [] };
  let sla;
  try { sla = (await loadSla()).values; } catch { run.failed.push("settings"); return run; }

  const loaders: Record<EscalationKind, () => Promise<Candidate[]>> = {
    handover: async () => {
      const limitMs = sla.ackHours * HOUR_MS;
      const rows = await db.handover.findMany({
        where: { status: "PENDING", sentAt: { lte: new Date(now.getTime() - limitMs) } },
        orderBy: { sentAt: "asc" }, take: MAX_PER_KIND, select: { id: true, sentAt: true, receiverId: true, toDepartmentId: true },
      });
      const [active, heads] = await Promise.all([activeAmong(rows.map((r) => r.receiverId)), headsByDepartment(rows.map((r) => r.toDepartmentId))]);
      return rows.map((r) => ({ kind: "handover" as const, itemId: r.id, clockStart: r.sentAt, limitMs, ownerId: active.has(r.receiverId) ? r.receiverId : null, headIds: heads.get(r.toDepartmentId) ?? [] }));
    },
    deal: async () => {
      const limitMs = sla.dealStageDays * DAY_MS;
      const rows = await db.lead.findMany({
        where: { stage: { in: [...OPEN_STAGES] }, lastActivityAt: { lte: new Date(now.getTime() - limitMs) } },
        orderBy: { lastActivityAt: "asc" }, take: MAX_PER_KIND, select: { id: true, lastActivityAt: true, ownerId: true },
      });
      const sales = await db.department.findUnique({ where: { slug: DEPT.SALES }, select: { id: true } });
      const [active, heads] = await Promise.all([activeAmong(rows.map((r) => r.ownerId)), headsByDepartment(sales ? [sales.id] : [])]);
      const headIds = sales ? heads.get(sales.id) ?? [] : [];
      return rows.map((r) => ({ kind: "deal" as const, itemId: r.id, clockStart: r.lastActivityAt, limitMs, ownerId: active.has(r.ownerId) ? r.ownerId : null, headIds }));
    },
    project: async () => {
      const limitMs = sla.projectUpdateDays * DAY_MS;
      const rows = await db.project.findMany({
        where: { status: { in: OPEN_PROJECT_STATES as ("PLANNING" | "ACTIVE")[] }, updatedAt: { lte: new Date(now.getTime() - limitMs) } },
        orderBy: { updatedAt: "asc" }, take: MAX_PER_KIND,
        select: { id: true, updatedAt: true, ownerId: true, departmentId: true, events: { orderBy: { createdAt: "desc" }, take: 1, select: { createdAt: true } } },
      });
      const [active, heads] = await Promise.all([activeAmong(rows.map((r) => r.ownerId)), headsByDepartment(rows.map((r) => r.departmentId))]);
      return rows.map((r) => {
        const last = r.events[0]?.createdAt;
        return { kind: "project" as const, itemId: r.id, clockStart: last && last.getTime() > r.updatedAt.getTime() ? last : r.updatedAt, limitMs, ownerId: active.has(r.ownerId) ? r.ownerId : null, headIds: heads.get(r.departmentId) ?? [] };
      });
    },
  };

  for (const kind of Object.keys(loaders) as EscalationKind[]) {
    let planned: Planned[];
    try {
      const candidates = await loaders[kind]();
      if (candidates.length === 0) continue;
      const done = await db.escalation.findMany({ where: { kind, itemId: { in: candidates.map((c) => c.itemId) } }, select: { kind: true, itemId: true, level: true, clockStart: true } });
      planned = planEscalations(candidates, now, new Set(done.map((d) => escalationKey(d.kind, d.itemId, d.level, d.clockStart))));
    } catch (e) {
      console.error(`[escalation] could not load ${kind}s:`, e instanceof Error ? e.message : e);
      run.failed.push(kind);
      continue;
    }
    run.planned += planned.length;
    for (const p of planned) {
      try {
        await db.$transaction(async (tx) => {
          await tx.escalation.create({ data: { kind: p.kind, itemId: p.itemId, level: p.level, clockStart: p.clockStart, recipientIds: p.recipientIds } });
          await tx.notification.createMany({ data: p.recipientIds.map((userId) => ({ userId, type: p.type, title: p.title, ...escalationLink(p.kind, p.itemId) })) });
        });
        run.sent++;
      } catch (e) {
        // P2002: another run already sent this notice. P2003: the item was deleted since it was read. Both mean "nothing to do".
        if (code(e) === "P2002" || code(e) === "P2003") run.skipped++;
        else { console.error(`[escalation] could not notify for ${p.kind}:`, e instanceof Error ? e.message : e); run.failed.push(p.kind); }
      }
    }
  }
  return run;
}

async function activeAmong(ids: string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows = await db.user.findMany({ where: { id: { in: [...new Set(ids)] }, status: "ACTIVE" }, select: { id: true } });
  return new Set(rows.map((r) => r.id));
}

async function headsByDepartment(departmentIds: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (departmentIds.length === 0) return out;
  const rows = await db.departmentMembership.findMany({ where: { type: "HEAD", departmentId: { in: [...new Set(departmentIds)] }, user: { status: "ACTIVE" } }, select: { departmentId: true, userId: true } });
  for (const r of rows) out.set(r.departmentId, [...(out.get(r.departmentId) ?? []), r.userId]);
  return out;
}
