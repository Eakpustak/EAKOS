import { Prisma } from "@prisma/client";
import { z } from "zod";
import { db } from "../db";
import { canDecideFor, MAX_DECISION_TEXT, MAX_DECISION_TITLE, visibleDecisionWhere, type DecisionPlace } from "../decisions";
import { OPEN_PROJECT_STATUSES } from "../projects";
import type { HubViewer } from "../hub";
import { visibleMeetingWhere } from "../meetings";
import { parseDueDate, todayStr } from "../tasks";
import { ServiceError } from "./errors";

/** Recording decisions (lib/decisions.ts). There is no edit and no delete on purpose. Same contract as lib/services/tasks.ts. */

const schema = z.object({
  title: z.string().trim().min(1, "Give the decision a short title").max(MAX_DECISION_TITLE, `Title is too long (max ${MAX_DECISION_TITLE})`),
  decision: z.string().trim().min(3, "Write what was decided").max(MAX_DECISION_TEXT, `That is too long (max ${MAX_DECISION_TEXT})`),
  context: z.string().trim().max(MAX_DECISION_TEXT, `That is too long (max ${MAX_DECISION_TEXT})`).optional(),
  place: z.string().max(80),
  decidedOn: z.string(),
  meetingId: z.string().max(60).optional(),
  replacesId: z.string().max(60).optional(),
  clientToken: z.string().min(8).max(80),
});
/** `place`: "COMPANY", "DEPARTMENT:<id>" or "PROJECT:<id>". Ignored when `replacesId` is given: the new decision belongs where the old one did. */
export type DecisionInput = z.input<typeof schema>;

const projectSelect = { id: true, ownerId: true, createdById: true, departmentId: true, status: true, members: { select: { userId: true } } } as const;

async function placeFor(scope: string, id: string): Promise<DecisionPlace | null> {
  if (scope === "COMPANY") return { scope };
  if (!id) return null;
  if (scope === "DEPARTMENT") return (await db.department.findUnique({ where: { id }, select: { id: true } })) ? { scope, departmentId: id } : null;
  const project = scope === "PROJECT" ? await db.project.findUnique({ where: { id }, select: projectSelect }) : null;
  return project ? { scope: "PROJECT", project } : null;
}

export async function recordDecision(actor: HubViewer, input: DecisionInput): Promise<{ id: string; created: boolean }> {
  const r = schema.safeParse(input);
  if (!r.success) throw new ServiceError("INVALID", r.error.issues[0].message, String(r.error.issues[0].path[0] ?? "") || null);
  const d = r.data;
  const mine = async () => {
    const e = await db.decision.findUnique({ where: { clientToken: d.clientToken }, select: { id: true, decidedById: true } });
    if (e && e.decidedById !== actor.id) throw new ServiceError("INVALID", "The decision could not be saved.");
    return e ? { id: e.id, created: false } : null;
  };
  const before = await mine();
  if (before) return before;

  const day = parseDueDate(d.decidedOn);
  if (!day) throw new ServiceError("INVALID", "Choose the day it was decided.", "decidedOn");
  if (d.decidedOn > todayStr()) throw new ServiceError("INVALID", "The day cannot be in the future.", "decidedOn");

  const old = d.replacesId ? await db.decision.findFirst({ where: { AND: [{ id: d.replacesId }, visibleDecisionWhere(actor)] }, include: { replacedBy: { select: { id: true } } } }) : null;
  if (d.replacesId && !old) throw new ServiceError("NOT_FOUND", "That decision does not exist, or you cannot open it.");
  if (old?.replacedBy) throw new ServiceError("STALE", "That decision was already replaced. Open the newest one and replace that.");
  const [scope, id = ""] = old ? [old.scope, old.departmentId ?? old.projectId ?? ""] : d.place.split(":");
  const place = await placeFor(scope, id);
  // One answer for "no such place" and "not yours to decide", so ids cannot be probed.
  if (!place || !canDecideFor(actor, place)) throw new ServiceError("FORBIDDEN", "You can record decisions for departments you head and projects you manage. Company decisions need the right to publish to everyone.", "place");
  if (d.meetingId && !(await db.meeting.findFirst({ where: { AND: [{ id: d.meetingId }, visibleMeetingWhere({ ...actor })] }, select: { id: true } }))) throw new ServiceError("INVALID", "That meeting does not exist, or you were not part of it.");

  try {
    const made = await db.$transaction(async (tx) => {
      const x = await tx.decision.create({
        data: {
          title: d.title, decision: d.decision, context: d.context || null, decidedOn: day, decidedById: actor.id, clientToken: d.clientToken, scope: place.scope,
          departmentId: place.scope === "DEPARTMENT" ? place.departmentId : null, projectId: place.scope === "PROJECT" ? place.project.id : null,
          meetingId: d.meetingId || null, replacesId: old?.id ?? null,
        },
      });
      await tx.auditEvent.create({ data: { actorUserId: actor.id, action: old ? "decision.replace" : "decision.record", resourceType: "decision", resourceId: x.id, outcome: "success", ...(old ? { metadata: { replaces: old.id } } : {}) } });
      return x;
    });
    return { id: made.id, created: true };
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      const again = await mine();
      if (again) return again;
      throw new ServiceError("STALE", "Someone replaced that decision a moment ago. Open the newest one.");
    }
    console.error("recordDecision failed", e instanceof Error ? e.name : "error");
    throw new ServiceError("FAILED", "The decision could not be saved. Nothing was recorded; please try again.");
  }
}

/** Places this person may record a decision for, for the form. */
export async function decisionPlaces(actor: HubViewer): Promise<{ value: string; label: string }[]> {
  const heads = actor.memberships.filter((m) => m.type === "HEAD").map((m) => m.departmentId);
  const [departments, projects] = await Promise.all([
    heads.length ? db.department.findMany({ where: { id: { in: heads } }, orderBy: { name: "asc" }, select: { id: true, name: true } }) : [],
    db.project.findMany({ where: { status: { in: OPEN_PROJECT_STATUSES }, OR: [{ ownerId: actor.id }, { departmentId: { in: heads } }] }, orderBy: { name: "asc" }, take: 200, select: { id: true, name: true } }),
  ]);
  return [
    ...(canDecideFor(actor, { scope: "COMPANY" }) ? [{ value: "COMPANY", label: "Whole company" }] : []),
    ...departments.map((d) => ({ value: `DEPARTMENT:${d.id}`, label: `Department: ${d.name}` })),
    ...projects.map((p) => ({ value: `PROJECT:${p.id}`, label: `Project: ${p.name}` })),
  ];
}
