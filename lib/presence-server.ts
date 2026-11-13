import { db } from "./db";
import { APP_TIME_ZONE } from "./tasks";
import {
  RECENT_LOGINS, RETENTION_DAYS, addDays, dayKey, lastDays, planBeat, presenceReadWhere,
  type PresenceState, type PresenceViewer,
} from "./presence";

/**
 * Presence tracking, database side (docs/PRESENCE.md). The rules live in lib/presence.ts; this file only reads and writes.
 * Nothing here decides who may look: callers check `canViewTeamPresence` / `maySeePresenceOf` BEFORE calling a reader.
 */

export type BeatResult = { recorded: boolean };

/** One heartbeat from a signed-in person. Safe to retry and safe with two tabs open: at most one beat advances `lastSeenAt` from a given value. */
export async function recordBeat(userId: string, state: PresenceState, now: Date = new Date()): Promise<BeatResult> {
  const prev = await db.presenceStatus.findUnique({ where: { userId }, select: { lastSeenAt: true } });
  const plan = planBeat(prev?.lastSeenAt ?? null, state, now);
  if (plan.kind === "skip") return { recorded: false };
  const day = dayKey(now, APP_TIME_ZONE);
  const active = plan.kind === "credit" && plan.state === "ACTIVE" ? plan.seconds : 0;
  const away = plan.kind === "credit" && plan.state === "AWAY" ? plan.seconds : 0;
  const stamp = { lastSeenAt: now, lastState: state, ...(state === "ACTIVE" ? { lastActiveAt: now } : {}) };

  let recorded = false;
  try {
    recorded = await db.$transaction(async (tx) => {
      if (!prev) {
        await tx.presenceStatus.create({ data: { userId, ...stamp } });
      } else {
        // Claim: only the beat that still sees the old `lastSeenAt` goes on to credit time. A parallel beat gets count 0 and stops.
        const claimed = await tx.presenceStatus.updateMany({ where: { userId, lastSeenAt: prev.lastSeenAt }, data: stamp });
        if (claimed.count === 0) return false;
      }
      await tx.presenceDay.upsert({
        where: { userId_day: { userId, day } },
        create: { userId, day, firstSeenAt: now, lastSeenAt: now, activeSeconds: active, awaySeconds: away },
        update: { lastSeenAt: now, activeSeconds: { increment: active }, awaySeconds: { increment: away } },
      });
      return true;
    });
  } catch (e) {
    // Two first-ever beats racing on the unique key: the other one won, this one is a duplicate.
    if ((e as { code?: string })?.code === "P2002") return { recorded: false };
    throw e;
  }

  // Retention: once per person per day (their first beat of the day), delete day rows older than the window. Never blocks the beat.
  if (recorded && (!prev?.lastSeenAt || dayKey(prev.lastSeenAt, APP_TIME_ZONE) !== day)) {
    try { await db.presenceDay.deleteMany({ where: { userId, day: { lt: addDays(day, -RETENTION_DAYS) } } }); } catch (e) { console.error("presence prune failed", e); }
  }
  return { recorded };
}

/** Called after a successful password sign-in. A failure here must never stop the sign-in, so the caller wraps it. */
export async function recordLogin(userId: string, now: Date = new Date()): Promise<void> {
  await db.presenceStatus.upsert({
    where: { userId },
    create: { userId, lastLoginAt: now, loginCount: 1 },
    update: { lastLoginAt: now, loginCount: { increment: 1 } },
  });
}

/** Writes who looked at whose activity. Skipped when the same person logged the same view in the last 10 minutes, so a refresh does not flood the log. */
export async function auditView(actorId: string, action: "presence.view_team" | "presence.view_person", resourceId: string | null, outcome: "success" | "denied" = "success"): Promise<void> {
  try {
    const since = new Date(Date.now() - 10 * 60 * 1000);
    const dup = await db.auditEvent.findFirst({ where: { actorUserId: actorId, action, resourceType: "presence", resourceId, outcome, createdAt: { gte: since } }, select: { id: true } });
    if (dup) return;
    await db.auditEvent.create({ data: { actorUserId: actorId, action, resourceType: "presence", resourceId, outcome } });
  } catch (e) { console.error("presence audit failed", e); }
}

const dayStart = (day: string) => new Date(`${day}T00:00:00.000Z`);

/** People the viewer may see, with their live status and the figures for `day`. `departmentId` narrows further and can never widen the viewer's scope. */
export async function readTeam(viewer: PresenceViewer, day: string, departmentId: string) {
  const where = presenceReadWhere(viewer);
  const people = await db.user.findMany({
    where: departmentId ? { AND: [where, { memberships: { some: { departmentId } } }] } : where,
    orderBy: { displayName: "asc" },
    take: 1000,
    select: {
      id: true, displayName: true, designation: true,
      memberships: { select: { isPrimary: true, type: true, department: { select: { id: true, name: true } } } },
      presenceStatus: { select: { lastSeenAt: true, lastState: true, lastLoginAt: true } },
      presenceDays: { where: { day: { in: lastDays(day, 7) } }, select: { day: true, firstSeenAt: true, lastSeenAt: true, activeSeconds: true, awaySeconds: true } },
    },
  });
  const ids = people.map((p) => p.id);
  const leave = ids.length === 0 ? [] : await db.leaveRequest.findMany({
    where: { requesterId: { in: ids }, status: "APPROVED", startDate: { lte: dayStart(day) }, endDate: { gte: dayStart(day) } },
    select: { requesterId: true, leaveType: true },
  });
  return { people, onLeave: new Map(leave.map((l) => [l.requesterId, l.leaveType])) };
}

/** One person's page: live status, last sign-ins, and the last 14 days. The caller has already checked `maySeePresenceOf`. */
export async function readPerson(subjectId: string, today: string) {
  const days = lastDays(today);
  const [status, rows, logins, leave] = await Promise.all([
    db.presenceStatus.findUnique({ where: { userId: subjectId }, select: { lastSeenAt: true, lastState: true, lastLoginAt: true, loginCount: true } }),
    db.presenceDay.findMany({ where: { userId: subjectId, day: { in: days } }, select: { day: true, firstSeenAt: true, lastSeenAt: true, activeSeconds: true, awaySeconds: true } }),
    db.auditEvent.findMany({ where: { actorUserId: subjectId, action: "auth.login", outcome: "success" }, orderBy: { createdAt: "desc" }, take: RECENT_LOGINS, select: { createdAt: true } }),
    db.leaveRequest.findMany({
      where: { requesterId: subjectId, status: "APPROVED", startDate: { lte: dayStart(days[0]) }, endDate: { gte: dayStart(days[days.length - 1]) } },
      select: { startDate: true, endDate: true, leaveType: true },
    }),
  ]);
  return { days, status, rows, logins: logins.map((l) => l.createdAt), leave };
}
