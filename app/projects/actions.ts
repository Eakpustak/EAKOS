"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { insertTask } from "@/lib/services/tasks";
import { canAssignRole } from "@/lib/project-roles";
import { parseDueDate, todayStr } from "@/lib/tasks";
import {
  MAX_DESCRIPTION, MAX_NAME, acceptsMaintenanceWork, canAccessProject, canAddTask, canChangeMembers, canCreateFromHandover,
  canManageProject, decideProjectStatus, isProjectOpen, milestoneProgress, projectStartedNote,
} from "@/lib/projects";
import { UNFINISHED_DELIVERABLE } from "@/lib/project-delivery";
import { canAssignInto } from "@/lib/assignment";
import { suggestForProject } from "@/lib/pulse-server";
import { decideProjectCompletion, financeInvoiceNotice } from "@/lib/workflow";
import { applyEffects } from "@/lib/workflow-server";
import { FINANCE_SLUG } from "@/lib/expenses";
import { currentProjectBlocker, decideProjectBlocker } from "@/lib/blockers";
import { decideProjectOwnerChange, ownerChangedText } from "@/lib/reassign";

/** Redirect back with a message. Never call inside try/catch (redirect throws). */
function back(path: string, kind: "error" | "ok", msg: string, keep?: Record<string, string>): never {
  const params = new URLSearchParams({ [kind]: msg, ...(keep ?? {}) });
  redirect(`${path}?${params.toString()}`);
}

/** Active member of the department. Owners, members and assignees must pass this (never trust posted IDs). */
async function activeDeptMember(userId: string, departmentId: string) {
  if (!userId) return null;
  return db.user.findFirst({
    where: { id: userId, status: "ACTIVE", memberships: { some: { departmentId } } },
    select: { id: true, displayName: true },
  });
}

/** Load a project the user may read AND manage. Same reply for missing and forbidden-to-read. */
async function loadManageable(id: string, opts: { needOpen?: boolean; needMembers?: boolean; needTasks?: boolean } = {}) {
  const user = await requireUser();
  const project = await db.project.findUnique({ where: { id }, include: { members: { select: { userId: true } } } });
  if (!project || !canAccessProject(user, project)) redirect("/projects");
  if (!canManageProject(user, project)) back(`/projects/${id}`, "error", "Only the project owner or the department head can change this project.");
  if (opts.needOpen && !isProjectOpen(project.status)) {
    back(`/projects/${id}`, "error", acceptsMaintenanceWork(project.status)
      ? "Milestones are part of delivery. This project is delivered: move it to Maintenance and add maintenance tasks for follow-up work."
      : "This project is cancelled and can no longer change.");
  }
  if (opts.needMembers && !canChangeMembers(project.status)) back(`/projects/${id}`, "error", "This project is cancelled and can no longer change.");
  if (opts.needTasks && !canAddTask(project.status)) back(`/projects/${id}`, "error", "This project is cancelled and can no longer receive tasks.");
  return { user, project: project! };
}

function dateOrNull(v: string, path: string, keep?: Record<string, string>, allowPast = false): Date | null {
  if (!v) return null;
  const d = parseDueDate(v);
  if (!d) back(path, "error", "The date is not valid.", keep);
  if (!allowPast && v < todayStr()) back(path, "error", "The date cannot be in the past.", keep);
  return d;
}

// ---- create -----------------------------------------------------------------------------------

const createSchema = z.object({
  name: z.string().trim().min(1, "Project name is required").max(MAX_NAME, `Name is too long (max ${MAX_NAME})`),
  description: z.string().trim().max(MAX_DESCRIPTION, `Description is too long (max ${MAX_DESCRIPTION})`).optional(),
  departmentId: z.string().optional(),
  handoverId: z.string().optional(),
  ownerId: z.string().min(1, "Choose the delivery owner"),
  dueAt: z.string().optional(),
  status: z.enum(["PLANNING", "ACTIVE"]).default("PLANNING"),
  clientToken: z.string().min(8).max(80),
});

export async function createProject(formData: FormData) {
  const user = await requireUser();
  const g = (k: string) => String(formData.get(k) ?? "");
  const raw = {
    name: g("name"), description: g("description") || undefined, departmentId: g("departmentId") || undefined,
    handoverId: g("handoverId") || undefined, ownerId: g("ownerId"), dueAt: g("dueAt") || undefined, status: g("status") || "PLANNING",
    clientToken: g("clientToken"),
  };
  const keep = {
    name: raw.name, description: raw.description ?? "", departmentId: raw.departmentId ?? "", handoverId: raw.handoverId ?? "",
    ownerId: raw.ownerId, dueAt: raw.dueAt ?? "", status: String(raw.status), clientToken: raw.clientToken,
  };
  const fail = (msg: string): never => back("/projects/new", "error", msg, keep);
  const parsed = createSchema.safeParse(raw);
  if (!parsed.success) fail(parsed.error.issues[0].message);
  const d = parsed.data!;

  // Retry-safe: the same form submission never creates a second project.
  const dup = await db.project.findUnique({ where: { clientToken: d.clientToken } });
  if (dup) {
    if (dup.createdById !== user.id) fail("Could not create the project.");
    redirect(`/projects/${dup.id}`);
  }

  let departmentId = d.departmentId ?? "";
  let handover: Awaited<ReturnType<typeof db.handover.findUnique>> = null;
  if (d.handoverId) {
    handover = await db.handover.findUnique({ where: { id: d.handoverId } });
    // Same reply for missing and not-yours so handover IDs cannot be probed.
    if (!handover || handover.receiverId !== user.id) fail("The handover could not be found.");
    const existing = await db.project.findUnique({ where: { handoverId: handover!.id }, select: { id: true } });
    const ok = canCreateFromHandover(user, handover!, !!existing);
    if (!ok.ok) fail(ok.message);
    departmentId = handover!.toDepartmentId;
  }
  // An administrator may start a project for any department; everyone else only for their own. The owner must belong to it either way.
  if (!departmentId || !canAssignInto(user, departmentId) || !(await db.department.findUnique({ where: { id: departmentId }, select: { id: true } }))) {
    fail("You can only create a project for a department you belong to.");
  }
  const owner = await activeDeptMember(d.ownerId, departmentId);
  if (!owner) fail("The delivery owner must be an active member of the delivering department.");
  const due = dateOrNull(d.dueAt ?? "", "/projects/new", keep);

  let projectId: string;
  try {
    const p = await db.$transaction(async (tx) => {
      const created = await tx.project.create({
        data: {
          name: d.name, description: d.description || null, departmentId, ownerId: owner!.id, createdById: user.id,
          handoverId: handover?.id ?? null, dueAt: due, clientToken: d.clientToken, status: d.status,
        },
      });
      await tx.projectEvent.create({ data: { projectId: created.id, actorId: user.id, type: "created", toStatus: d.status } });
      if (d.status === "ACTIVE") await suggestForProject(tx, { kind: "started" }, created, user.id);
      if (handover) {
        await tx.handoverEvent.create({ data: { handoverId: handover.id, actorId: user.id, type: "project_created", detail: { projectId: created.id } } });
        await tx.notification.create({ data: { userId: handover.senderId, type: "project.started", title: "Delivery has started on your handover", projectId: created.id } });
        if (handover.leadId) {
          await tx.leadInteraction.create({ data: { leadId: handover.leadId, actorId: user.id, type: "NOTE", summary: projectStartedNote(d.name, owner!.displayName) } });
          await tx.lead.update({ where: { id: handover.leadId }, data: { lastActivityAt: new Date() } });
        }
      }
      if (owner!.id !== user.id) {
        await tx.notification.create({ data: { userId: owner!.id, type: "project.assigned", title: "You were made delivery owner of a project", projectId: created.id } });
      }
      await tx.auditEvent.create({ data: { actorUserId: user.id, action: "project.create", resourceType: "project", resourceId: created.id, outcome: "success" } });
      return created;
    });
    projectId = p.id;
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      const again = await db.project.findFirst({
        where: { OR: [{ clientToken: d.clientToken }, ...(handover ? [{ handoverId: handover.id }] : [])] }, select: { id: true, createdById: true },
      });
      if (again && again.createdById === user.id) redirect(`/projects/${again.id}`);
      fail(handover ? "This handover already has a project." : "Could not create the project.");
    }
    console.error("createProject failed", e);
    fail("The project could not be saved. Nothing was created; please try again.");
  }
  revalidatePath("/projects");
  if (handover) { revalidatePath(`/handovers/${handover.id}`); revalidatePath("/handovers"); }
  redirect(`/projects/${projectId!}`);
}

// ---- milestones --------------------------------------------------------------------------------

export async function addMilestone(formData: FormData) {
  const id = String(formData.get("projectId") ?? "");
  const path = `/projects/${id}`;
  const { user, project } = await loadManageable(id, { needOpen: true });
  const parsed = z.object({
    title: z.string().trim().min(1, "Name the milestone").max(200, "Title is too long (max 200)"),
    dueAt: z.string().optional(),
  }).safeParse({ title: String(formData.get("title") ?? ""), dueAt: String(formData.get("dueAt") ?? "") || undefined });
  if (!parsed.success) back(path, "error", parsed.error.issues[0].message);
  const due = dateOrNull(parsed.data!.dueAt ?? "", path);
  const count = await db.milestone.count({ where: { projectId: project.id } });
  if (count >= 50) back(path, "error", "A project can have at most 50 milestones.");
  try {
    await db.$transaction(async (tx) => {
      const m = await tx.milestone.create({ data: { projectId: project.id, title: parsed.data!.title, dueAt: due } });
      await tx.auditEvent.create({ data: { actorUserId: user.id, action: "project.milestone_add", resourceType: "project", resourceId: project.id, outcome: "success", metadata: { milestoneId: m.id } } });
    });
  } catch (e) {
    console.error("addMilestone failed", e);
    back(path, "error", "The milestone could not be saved. Nothing was changed.");
  }
  revalidatePath(path);
  back(path, "ok", "Milestone added.");
}

export async function setMilestone(formData: FormData) {
  const id = String(formData.get("projectId") ?? "");
  const path = `/projects/${id}`;
  const { user, project } = await loadManageable(id, { needOpen: true });
  const mid = String(formData.get("milestoneId") ?? "");
  const to = String(formData.get("to") ?? "");
  if (to !== "DONE" && to !== "OPEN" && to !== "REMOVE") back(path, "error", "That action is not valid.");
  const m = await db.milestone.findFirst({ where: { id: mid, projectId: project.id } });
  if (!m) back(path, "error", "That milestone no longer exists.");
  if (to !== "REMOVE" && m!.status === to) back(path, "ok", to === "DONE" ? "Already marked done." : "Already open.");
  try {
    await db.$transaction(async (tx) => {
      if (to === "REMOVE") {
        await tx.milestone.delete({ where: { id: m!.id } });
      } else {
        const res = await tx.milestone.updateMany({
          where: { id: m!.id, status: m!.status },
          data: to === "DONE" ? { status: "DONE", doneAt: new Date(), doneById: user.id } : { status: "OPEN", doneAt: null, doneById: null },
        });
        if (res.count !== 1) throw new Error("STALE");
      }
      if (to === "DONE") {
        const all = await tx.milestone.findMany({ where: { projectId: project.id }, select: { status: true } });
        await suggestForProject(tx, { kind: "progress", pct: milestoneProgress(all).pct }, project, user.id);
      }
      await tx.auditEvent.create({ data: { actorUserId: user.id, action: `project.milestone_${to.toLowerCase()}`, resourceType: "project", resourceId: project.id, outcome: "success", metadata: { milestoneId: m!.id } } });
    });
  } catch (e) {
    if (e instanceof Error && e.message === "STALE") back(path, "error", "This milestone changed since you opened it. Review it and try again.");
    console.error("setMilestone failed", e);
    back(path, "error", "That could not be saved. Nothing was changed.");
  }
  revalidatePath(path);
  back(path, "ok", to === "DONE" ? "Milestone marked done." : to === "OPEN" ? "Milestone reopened." : "Milestone removed.");
}

// ---- status --------------------------------------------------------------------------------------

export async function changeProjectStatus(formData: FormData) {
  const id = String(formData.get("projectId") ?? "");
  const path = `/projects/${id}`;
  const { user, project } = await loadManageable(id);
  const openMilestones = await db.milestone.count({ where: { projectId: project.id, status: "OPEN" } });
  const unfinished = { projectId: project.id, status: { in: [...UNFINISHED_DELIVERABLE] } };
  const dec = decideProjectStatus(user, project, String(formData.get("status") ?? ""), openMilestones, await db.deliverable.count({ where: unfinished }));
  if (!dec.ok) back(path, dec.code === "ALREADY_DONE" ? "ok" : "error", dec.message);
  const ok = dec as Extract<typeof dec, { ok: true }>;
  try {
    await db.$transaction(async (tx) => {
      const res = await tx.project.updateMany({
        where: { id: project.id, status: project.status },
        // completedAt is the delivery date: it is set on completion and kept through Maintenance (never cleared).
        data: ok.completes ? { status: ok.to, completedAt: new Date() } : { status: ok.to },
      });
      if (res.count !== 1) throw new Error("STALE");
      // Counted again now that the project row is locked: a deliverable added a moment ago is not missed.
      if (ok.completes && project.status !== "MAINTENANCE" && (await tx.deliverable.count({ where: unfinished })) > 0) throw new Error("STALE");
      const note = String(formData.get("note") ?? "").trim().slice(0, 1000) || null;
      await tx.projectEvent.create({ data: { projectId: project.id, actorId: user.id, type: "status", fromStatus: project.status, toStatus: ok.to, note } });
      if (ok.to === "ACTIVE" && project.status === "PLANNING") await suggestForProject(tx, { kind: "started" }, project, user.id);
      if (ok.to === "COMPLETED" && project.status !== "MAINTENANCE") await suggestForProject(tx, { kind: "completed" }, project, user.id);
      if (project.ownerId !== user.id) {
        await tx.notification.create({ data: { userId: project.ownerId, type: "project.status", title: "A project you own changed status", projectId: project.id } });
      }
      // V3 slice 1.5: finishing a project that came from a deal completes the deal and tells Finance to invoice. Never blocks the project:
      // a deal that is not in DELIVERY (paused, cancelled, already completed, or no deal) is left alone.
      if (ok.completes && project.status !== "MAINTENANCE") {
        const link = await tx.project.findUnique({ where: { id: project.id }, select: { handover: { select: { leadId: true } } } });
        const leadId = link?.handover?.leadId ?? null;
        const lead = leadId ? await tx.lead.findUnique({ where: { id: leadId }, select: { id: true, ownerId: true, createdById: true, stage: true, heldFromStage: true, organizationName: true } }) : null;
        if (lead) {
          const done = decideProjectCompletion(user, {
            lead, actorName: user.displayName,
            // The project was just completed above, so judge it as it was a moment ago (ACTIVE) and by the project action's own manage check.
            project: { id: project.id, ownerId: project.ownerId, status: project.status, name: project.name, viewerManages: true },
          });
          if (done.kind === "complete") {
            await applyEffects(tx, done.decision.effects, user.id, new Date());
            const finance = await tx.departmentMembership.findMany({ where: { type: "HEAD", department: { slug: FINANCE_SLUG }, user: { status: "ACTIVE" }, userId: { not: user.id } }, select: { userId: true } });
            // Links to the deal page (notificationPath maps `deal.*` + leadId to /deals/<id>). Finance may open a COMPLETED deal there.
            for (const f of new Set(finance.map((m) => m.userId))) {
              await tx.notification.create({ data: { userId: f, type: "deal.delivered", title: financeInvoiceNotice(lead.organizationName), leadId: lead.id } });
            }
          }
        }
      }
      await tx.auditEvent.create({ data: { actorUserId: user.id, action: "project.status", resourceType: "project", resourceId: project.id, outcome: "success", metadata: { from: project.status, to: ok.to } } });
    });
  } catch (e) {
    if (e instanceof Error && e.message === "STALE") back(path, "error", "This project changed since you opened it. Review it and try again.");
    console.error("changeProjectStatus failed", e);
    back(path, "error", "That could not be saved. Nothing was changed.");
  }
  revalidatePath(path);
  revalidatePath("/projects");
  if (ok.completes) { revalidatePath("/pipeline"); revalidatePath("/leads"); }
  back(path, "ok", "Project status updated.");
}

// ---- blocker (V3 slice 4.3) --------------------------------------------------------------------------

/** Set (or replace) and clear share one path: the rule is `decideProjectBlocker`, the write is one event. No notification: the note is
 *  read where it is needed (the deal's Delivery tab and the Sales owner's My Work), and free text stays out of notifications (RULES 3). */
async function writeBlocker(formData: FormData, action: "set" | "clear") {
  const id = String(formData.get("projectId") ?? "");
  const path = `/projects/${id}`;
  const { user, project } = await loadManageable(id);
  let result = "done" as "done" | "none"; // assigned inside the transaction callback; the cast stops TypeScript narrowing it to "done"
  try {
    await db.$transaction(async (tx) => {
      const events = await tx.projectEvent.findMany({
        where: { projectId: project.id, type: { in: ["blocker", "blocker_cleared"] } },
        orderBy: { createdAt: "desc" }, take: 1, select: { type: true, note: true, createdAt: true },
      });
      const dec = decideProjectBlocker(user, project, action, formData.get("reason"), currentProjectBlocker(events));
      if (!dec.ok) {
        if (dec.code === "NOT_BLOCKED") { result = "none"; return; }
        throw new Error(`REFUSED:${dec.message}`);
      }
      await tx.projectEvent.create({ data: { projectId: project.id, actorId: user.id, type: dec.type, note: dec.note } });
      await tx.auditEvent.create({ data: { actorUserId: user.id, action: action === "set" ? "project.blocker.set" : "project.blocker.clear", resourceType: "project", resourceId: project.id, outcome: "success" } });
    });
  } catch (e) {
    if (e instanceof Error && e.message.startsWith("REFUSED:")) back(path, "error", e.message.slice("REFUSED:".length));
    console.error("writeBlocker failed", e);
    back(path, "error", "That could not be saved. Nothing was changed.");
  }
  revalidatePath(path);
  revalidatePath("/");
  if (result === "none") back(path, "ok", "This project has no blocker to clear.");
  back(path, "ok", action === "set" ? "Blocker saved." : "Blocker cleared.");
}

export async function setProjectBlocker(formData: FormData) { return writeBlocker(formData, "set"); }
export async function clearProjectBlocker(formData: FormData) { return writeBlocker(formData, "clear"); }

// ---- owner (V3 slice 4.4) ----------------------------------------------------------------------------

/** Change the delivery owner. Rules in lib/reassign.ts. One transaction: guarded write on the owner as read, an `owner_changed` history line
 *  naming both people, a notice to the new owner and to the old one (not to whoever did it), and an audit event. */
export async function reassignProjectOwner(formData: FormData) {
  const id = String(formData.get("projectId") ?? "");
  const path = `/projects/${id}`;
  const { user, project } = await loadManageable(id);
  const newId = String(formData.get("ownerId") ?? "");
  const person = newId
    ? await db.user.findUnique({ where: { id: newId }, select: { id: true, displayName: true, status: true, memberships: { select: { departmentId: true } } } })
    : null;
  const dec = decideProjectOwnerChange(user, project, person ? { id: person.id, status: person.status, departmentIds: person.memberships.map((m) => m.departmentId) } : null);
  if (!dec.ok) back(path, dec.code === "ALREADY" ? "ok" : "error", dec.message);
  const ok = dec as Extract<typeof dec, { ok: true }>;
  const before = await db.user.findUnique({ where: { id: ok.from }, select: { displayName: true } });
  try {
    await db.$transaction(async (tx) => {
      const res = await tx.project.updateMany({ where: { id: project.id, ownerId: ok.from, status: project.status }, data: { ownerId: ok.to } });
      if (res.count !== 1) throw new Error("STALE");
      await tx.projectEvent.create({ data: { projectId: project.id, actorId: user.id, type: "owner_changed", note: ownerChangedText(before?.displayName ?? "previous owner", person!.displayName) } });
      await tx.notification.create({ data: { userId: ok.to, type: "project.assigned", title: "You were made delivery owner of a project", projectId: project.id } });
      if (ok.from !== user.id) await tx.notification.create({ data: { userId: ok.from, type: "project.reassigned", title: "A project you owned was given to someone else", projectId: project.id } });
      await tx.auditEvent.create({ data: { actorUserId: user.id, action: "project.reassign", resourceType: "project", resourceId: project.id, outcome: "success", metadata: { from: ok.from, to: ok.to } } });
    });
  } catch (e) {
    if (e instanceof Error && e.message === "STALE") back(path, "error", "This project changed since you opened it. Review it and try again.");
    console.error("reassignProjectOwner failed", e);
    back(path, "error", "That could not be saved. Nothing was changed.");
  }
  revalidatePath(path);
  revalidatePath("/projects");
  revalidatePath("/");
  back(path, "ok", "Project owner changed.");
}

// ---- members ---------------------------------------------------------------------------------------

export async function addMember(formData: FormData) {
  const id = String(formData.get("projectId") ?? "");
  const path = `/projects/${id}`;
  const { user, project } = await loadManageable(id, { needMembers: true });
  const person = await activeDeptMember(String(formData.get("userId") ?? ""), project.departmentId);
  if (!person) back(path, "error", "Only active members of the delivering department can be added.");
  // The role comes from the configured list and must be active; a posted id is never trusted.
  const role = await db.projectRole.findUnique({ where: { id: String(formData.get("roleId") ?? "") }, select: { id: true, name: true, active: true } });
  if (!canAssignRole(role)) back(path, "error", "Choose a project role from the list.");
  if (person!.id === project.ownerId || project.members.some((m) => m.userId === person!.id)) back(path, "ok", `${person!.displayName} is already on this project.`);
  try {
    await db.$transaction(async (tx) => {
      await tx.projectMember.create({ data: { projectId: project.id, userId: person!.id, roleId: role!.id } });
      await tx.notification.create({ data: { userId: person!.id, type: "project.member", title: "You were added to a project", projectId: project.id } });
      await tx.auditEvent.create({ data: { actorUserId: user.id, action: "project.member_add", resourceType: "project", resourceId: project.id, outcome: "success", metadata: { userId: person!.id, roleId: role!.id } } });
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") back(path, "ok", `${person!.displayName} is already on this project.`);
    console.error("addMember failed", e);
    back(path, "error", "The member could not be added. Nothing was changed.");
  }
  revalidatePath(path);
  back(path, "ok", `${person!.displayName} added as ${role!.name}.`);
}

/** Change a member's role. Owner or department head only; the new role must be active; a no-op writes nothing. */
export async function changeMemberRole(formData: FormData) {
  const id = String(formData.get("projectId") ?? "");
  const path = `/projects/${id}`;
  const { user, project } = await loadManageable(id, { needMembers: true });
  const uid = String(formData.get("userId") ?? "");
  const role = await db.projectRole.findUnique({ where: { id: String(formData.get("roleId") ?? "") }, select: { id: true, name: true, active: true } });
  if (!canAssignRole(role)) back(path, "error", "Choose a project role from the list.");
  const current = await db.projectMember.findUnique({ where: { projectId_userId: { projectId: project.id, userId: uid } }, select: { id: true, roleId: true, user: { select: { displayName: true } } } });
  if (!current) back(path, "error", "That person is not a member of this project.");
  if (current!.roleId === role!.id) back(path, "ok", "No changes to save.");
  try {
    await db.$transaction([
      db.projectMember.update({ where: { id: current!.id }, data: { roleId: role!.id } }),
      db.auditEvent.create({ data: { actorUserId: user.id, action: "project.member_role", resourceType: "project", resourceId: project.id, outcome: "success", metadata: { userId: uid, from: current!.roleId, to: role!.id } } }),
    ]);
  } catch (e) {
    console.error("changeMemberRole failed", e);
    back(path, "error", "That could not be saved. Nothing was changed.");
  }
  revalidatePath(path);
  back(path, "ok", `${current!.user.displayName} is now ${role!.name}.`);
}

export async function removeMember(formData: FormData) {
  const id = String(formData.get("projectId") ?? "");
  const path = `/projects/${id}`;
  const { user, project } = await loadManageable(id, { needMembers: true });
  const uid = String(formData.get("userId") ?? "");
  try {
    await db.$transaction(async (tx) => {
      const res = await tx.projectMember.deleteMany({ where: { projectId: project.id, userId: uid } });
      if (res.count === 1) {
        await tx.auditEvent.create({ data: { actorUserId: user.id, action: "project.member_remove", resourceType: "project", resourceId: project.id, outcome: "success", metadata: { userId: uid } } });
      }
    });
  } catch (e) {
    console.error("removeMember failed", e);
    back(path, "error", "That could not be saved. Nothing was changed.");
  }
  revalidatePath(path);
  back(path, "ok", "Member removed.");
}

// ---- tasks ---------------------------------------------------------------------------------------------

export async function createProjectTask(formData: FormData) {
  const id = String(formData.get("projectId") ?? "");
  const path = `/projects/${id}`;
  const { user, project } = await loadManageable(id, { needTasks: true });
  // On a delivered project (Completed or Maintenance) every new task is maintenance work and stays on this project.
  const maintenance = acceptsMaintenanceWork(project.status);
  const parsed = z.object({
    title: z.string().trim().min(1, "Describe the task").max(200, "Title is too long (max 200)"),
    assigneeId: z.string().min(1, "Choose who will do it"),
    dueAt: z.string().optional(),
    clientToken: z.string().min(8).max(80),
  }).safeParse({
    title: String(formData.get("title") ?? ""), assigneeId: String(formData.get("assigneeId") ?? ""),
    dueAt: String(formData.get("dueAt") ?? "") || undefined, clientToken: String(formData.get("clientToken") ?? ""),
  });
  if (!parsed.success) back(path, "error", parsed.error.issues[0].message);
  const d = parsed.data!;
  const dup = await db.task.findUnique({ where: { clientToken: d.clientToken } });
  if (dup) {
    if (dup.creatorId !== user.id) back(path, "error", "Could not create the task.");
    back(path, "ok", "Task already created.");
  }
  const due = dateOrNull(d.dueAt ?? "", path);
  // Tasks go to the owner or a listed member who is still active in the department.
  const eligible = d.assigneeId === project.ownerId || project.members.some((m) => m.userId === d.assigneeId);
  const assignee = eligible ? await activeDeptMember(d.assigneeId, project.departmentId) : null;
  if (!assignee) back(path, "error", "Assign the task to the project owner or a project member who is active in the department.");
  try {
    await db.$transaction(async (tx) => {
      const t = await insertTask(tx, user.id, {
        title: d.title, priority: "NORMAL", dueAt: due, assigneeId: assignee!.id, departmentId: project.departmentId, projectId: project.id, maintenance, clientToken: d.clientToken,
      });
      await tx.auditEvent.create({ data: { actorUserId: user.id, action: "project.task_create", resourceType: "project", resourceId: project.id, outcome: "success", metadata: { taskId: t.id } } });
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") back(path, "ok", "Task already created.");
    console.error("createProjectTask failed", e);
    back(path, "error", "The task could not be saved. Nothing was created.");
  }
  revalidatePath(path);
  revalidatePath("/tasks");
  back(path, "ok", "Task created.");
}
