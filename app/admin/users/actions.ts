"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import bcrypt from "bcryptjs";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { validatePassword } from "@/lib/account";
import { endSessions } from "@/lib/sessions-server";
import { removeDiscordLink } from "@/lib/services/discord-link";
import { notifyAboutTask } from "@/lib/services/notifications";
import { releaseReviews } from "@/lib/services/tasks";
import { ackOnAssign } from "@/lib/task-ack";
import { OPEN_STATUSES, todayStr } from "@/lib/tasks";
import { validateProfile } from "@/lib/employees";
import { droppedHeadships, normalizeMemberships, readMembershipForm, sameMemberships, type MembershipRow } from "@/lib/memberships";
import { canTakeHandover, describeWork, validateOffboard, validateReactivation } from "@/lib/offboarding";
import { loadOpenWork } from "@/lib/offboarding-server";
import { DONE_STATUSES } from "@/lib/incidents";
import { CLOSED_STAGES } from "@/lib/leads";
import { OFFBOARD_LEAD_TEXT, shouldTellNewPerson } from "@/lib/reassign";
import { isSystemAccount } from "@/lib/enquiry";

/** Redirect back with a message. Never call inside try/catch (redirect throws). */
function back(kind: "error" | "ok", msg: string, keep?: Record<string, string>): never {
  const params = new URLSearchParams({ [kind]: msg, ...(keep ?? {}) });
  redirect(`/admin/users?${params.toString()}`);
}

/** Same, for one person's page. */
function backToPerson(id: string, kind: "error" | "ok", msg: string): never {
  redirect(`/admin/users/${encodeURIComponent(id)}?${new URLSearchParams({ [kind]: msg }).toString()}`);
}

const createSchema = z.object({
  email: z.string().trim().email("Enter a valid email address").transform((s) => s.toLowerCase()),
  displayName: z.string().trim().min(1, "Full name is required").max(120, "Name is too long (max 120)"),
  password: z.string().min(10, "Temporary password must be at least 10 characters").max(200, "Temporary password is too long (max 200)"),
});

export async function createUser(formData: FormData) {
  const admin = await requireAdmin();
  const raw = {
    email: String(formData.get("email") ?? ""),
    displayName: String(formData.get("displayName") ?? ""),
    password: String(formData.get("password") ?? ""),
  };
  const form = readMembershipForm(formData);
  // Preserve non-secret input on a validation error so the admin isn't retyping everything.
  const keep: Record<string, string> = {
    email: raw.email, displayName: raw.displayName,
    depts: form.member.join(","), heads: form.head.join(","), primary: form.primary ?? "",
  };
  const parsed = createSchema.safeParse(raw);
  if (!parsed.success) back("error", parsed.error.issues[0].message, keep);
  const d = parsed.data;
  const weak = validatePassword(d.password, { email: d.email, displayName: d.displayName });
  if (weak) back("error", weak.replace("Password", "Temporary password"), keep);

  const valid = new Set((await db.department.findMany({ select: { id: true } })).map((x) => x.id));
  const norm = normalizeMemberships(form, valid);
  if (!norm.ok) back("error", norm.error, keep);

  if (await db.user.findUnique({ where: { email: d.email } })) {
    back("error", "A person with that email already exists.", keep);
  }

  let created: { id: string; displayName: string };
  try {
    created = await db.$transaction(async (tx) => {
      const u = await tx.user.create({
        data: {
          email: d.email,
          displayName: d.displayName,
          passwordHash: await bcrypt.hash(d.password, 12),
          mustChangePassword: true,
          memberships: { create: norm.rows.map((r) => ({ departmentId: r.departmentId, type: r.type, isPrimary: r.isPrimary })) },
        },
      });
      await tx.auditEvent.create({
        data: { actorUserId: admin.id, action: "user.create", resourceType: "user", resourceId: u.id, outcome: "success", metadata: { departments: norm.rows } },
      });
      return u;
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      back("error", "A person with that email already exists.", keep);
    }
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2003") {
      back("error", "One of those departments no longer exists.", keep);
    }
    console.error("createUser failed", e);
    back("error", "The person could not be added. Nothing was created; please try again.", keep);
  }
  revalidatePath("/admin/users");
  const n = norm.rows.length;
  back("ok", `${created.displayName} was added to ${n} department${n === 1 ? "" : "s"}.`);
}

/**
 * Replace a person's department memberships: which departments, head or member in each, and which is
 * primary. The stored rows are replaced inside one transaction, so a failure leaves them unchanged.
 * Existing work is untouched; access is re-derived from the new memberships on the next request.
 */
export async function updateMemberships(formData: FormData) {
  const admin = await requireAdmin();
  const id = String(formData.get("id") ?? "");
  if (!id) back("error", "Choose a person first.");

  const target = await db.user.findUnique({
    where: { id },
    select: { displayName: true, memberships: { select: { departmentId: true, type: true, isPrimary: true } } },
  });
  if (!target) back("error", "That person no longer exists.");

  const valid = new Set((await db.department.findMany({ select: { id: true } })).map((x) => x.id));
  const norm = normalizeMemberships(readMembershipForm(formData), valid);
  if (!norm.ok) backToPerson(id, "error", norm.error);

  const before: MembershipRow[] = target.memberships.map((m) => ({ departmentId: m.departmentId, type: m.type, isPrimary: m.isPrimary }));
  if (sameMemberships(before, norm.rows)) backToPerson(id, "ok", "No changes to save.");

  try {
    await db.$transaction(async (tx) => {
      await tx.departmentMembership.deleteMany({ where: { userId: id, departmentId: { notIn: norm.rows.map((r) => r.departmentId) } } });
      for (const r of norm.rows) {
        await tx.departmentMembership.upsert({
          where: { userId_departmentId: { userId: id, departmentId: r.departmentId } },
          update: { type: r.type, isPrimary: r.isPrimary },
          create: { userId: id, departmentId: r.departmentId, type: r.type, isPrimary: r.isPrimary },
        });
      }
      await tx.auditEvent.create({
        data: { actorUserId: admin.id, action: "user.departments", resourceType: "user", resourceId: id, outcome: "success", metadata: { before, after: norm.rows } },
      });
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2003") {
      backToPerson(id, "error", "One of those departments no longer exists. Reload and try again.");
    }
    console.error("updateMemberships failed", e);
    backToPerson(id, "error", "The departments could not be saved. Nothing was changed.");
  }

  // Approvals and head-only views depend on a head existing. Say so if this change left a department without one.
  const lost = droppedHeadships(before, norm.rows);
  const headless: string[] = [];
  for (const departmentId of lost) {
    const others = await db.departmentMembership.count({ where: { departmentId, type: "HEAD", userId: { not: id }, user: { status: "ACTIVE" } } });
    if (others === 0) headless.push((await db.department.findUnique({ where: { id: departmentId }, select: { name: true } }))?.name ?? "a department");
  }
  revalidatePath("/admin/users");
  revalidatePath(`/admin/users/${id}`);
  const warn = headless.length ? ` Warning: ${headless.join(", ")} now ${headless.length === 1 ? "has" : "have"} no active head, so requests that need that head's approval cannot be decided until one is assigned.` : "";
  backToPerson(id, "ok", `Departments updated for ${target.displayName}.${warn}`);
}

/** Designation and joining date. Admin only; no-op saves write nothing; every change is audited. */
export async function updateProfile(formData: FormData) {
  const admin = await requireAdmin();
  const id = String(formData.get("id") ?? "");
  if (!id) back("error", "Choose a person first.");
  const target = await db.user.findUnique({ where: { id }, select: { displayName: true, designation: true, joinedOn: true } });
  if (!target) back("error", "That person no longer exists.");

  const v = validateProfile(String(formData.get("designation") ?? ""), String(formData.get("joinedOn") ?? ""), todayStr());
  if (!v.ok) backToPerson(id, "error", v.error);
  const beforeJoined = target.joinedOn ? target.joinedOn.toISOString().slice(0, 10) : null;
  if (v.designation === target.designation && v.joinedOn === beforeJoined) backToPerson(id, "ok", "No changes to save.");

  try {
    await db.$transaction([
      db.user.update({ where: { id }, data: { designation: v.designation, joinedOn: v.joinedOn ? new Date(`${v.joinedOn}T00:00:00.000Z`) : null } }),
      db.auditEvent.create({
        data: { actorUserId: admin.id, action: "user.profile", resourceType: "user", resourceId: id, outcome: "success", metadata: { before: { designation: target.designation, joinedOn: beforeJoined }, after: { designation: v.designation, joinedOn: v.joinedOn } } },
      }),
    ]);
  } catch (e) {
    console.error("updateProfile failed", e);
    backToPerson(id, "error", "The profile could not be saved. Nothing was changed.");
  }
  revalidatePath("/directory");
  revalidatePath(`/directory/${id}`);
  revalidatePath(`/admin/users/${id}`);
  backToPerson(id, "ok", `Profile updated for ${target.displayName}.`);
}

export async function setUserStatus(formData: FormData) {
  const admin = await requireAdmin();
  const id = String(formData.get("id") ?? "");
  const status = formData.get("status") === "ACTIVE" ? "ACTIVE" : "DEACTIVATED";
  if (!id) back("error", "Choose a person first.");
  if (id === admin.id) back("error", "You cannot deactivate your own account.");

  const existing = await db.user.findUnique({ where: { id }, select: { displayName: true, email: true } });
  if (!existing) back("error", "That person no longer exists.");
  if (isSystemAccount(existing.email)) back("error", "This is a system account for website enquiries. It cannot be activated or changed.");

  try {
    await db.$transaction(async (tx) => {
      await tx.user.update({ where: { id }, data: { status } });
      if (status === "DEACTIVATED") await removeDiscordLink(tx, id);
      await tx.auditEvent.create({
        data: { actorUserId: admin.id, action: `user.${status.toLowerCase()}`, resourceType: "user", resourceId: id, outcome: "success" },
      });
    });
  } catch (e) {
    console.error("setUserStatus failed", e);
    back("error", "The status could not be changed. Nothing was changed.");
  }
  revalidatePath("/admin/users");
  back("ok", `${existing.displayName} was ${status === "ACTIVE" ? "reactivated" : "deactivated"}.`);
}

/**
 * Admin sets a new TEMPORARY password for someone else (there is no email, so this is the
 * "forgot password" path). It ends all of that person's sign-ins and forces them to choose their own
 * password at the next sign-in. Audited. An admin changes their own password in /settings instead.
 */
export async function resetUserPassword(formData: FormData) {
  const admin = await requireAdmin();
  const id = String(formData.get("id") ?? "");
  const password = String(formData.get("password") ?? "");
  if (!id) back("error", "Choose a person first.");
  if (id === admin.id) back("error", "Change your own password in Account settings.");

  const target = await db.user.findUnique({ where: { id }, select: { displayName: true, email: true } });
  if (!target) back("error", "That person no longer exists.");
  if (isSystemAccount(target.email)) back("error", "This is a system account for website enquiries. It cannot be given a password.");
  const weak = validatePassword(password, { email: target.email, displayName: target.displayName });
  if (weak) back("error", weak.replace("Password", "Temporary password"));

  const passwordHash = await bcrypt.hash(password, 12);
  try {
    await db.$transaction(async (tx) => {
      await tx.user.update({
        where: { id },
        data: { passwordHash, passwordChangedAt: new Date(), mustChangePassword: true },
      });
      await tx.auditEvent.create({
        data: { actorUserId: admin.id, action: "user.password_reset", resourceType: "user", resourceId: id, outcome: "success" },
      });
    });
  } catch (e) {
    console.error("resetUserPassword failed", e);
    back("error", "The password could not be reset. Nothing was changed.");
  }
  revalidatePath("/admin/users");
  back("ok", `A temporary password was set for ${target.displayName}. Share it privately; they must choose a new one when they sign in.`);
}

/**
 * Admin signs someone else out on every device (a lost or stolen laptop). Their password still works: if it may be known to
 * someone, reset it instead, which also ends every sign-in. The person is told, and it is audited.
 */
export async function signOutPerson(formData: FormData) {
  const admin = await requireAdmin();
  const id = String(formData.get("id") ?? "");
  if (!id) back("error", "Choose a person first.");
  if (id === admin.id) backToPerson(id, "error", "Sign yourself out everywhere in Account settings.");
  const target = await db.user.findUnique({ where: { id }, select: { displayName: true, status: true } });
  if (!target) back("error", "That person no longer exists.");
  if (target.status !== "ACTIVE") backToPerson(id, "ok", `${target.displayName} has no access, so there is nothing to sign out.`);
  try {
    await db.$transaction(async (tx) => {
      await endSessions(tx, id);
      await tx.notification.create({ data: { userId: id, type: "account.signed_out", title: "An administrator signed you out on all devices" } });
      await tx.auditEvent.create({ data: { actorUserId: admin.id, action: "user.sign_out_everywhere", resourceType: "user", resourceId: id, outcome: "success" } });
    });
  } catch (e) {
    console.error("signOutPerson failed", e);
    backToPerson(id, "error", "They could not be signed out. Nothing was changed; please try again.");
  }
  revalidatePath(`/admin/users/${id}`);
  backToPerson(id, "ok", `${target.displayName} is signed out on every device. They can sign in again with their password.`);
}

/**
 * OFFBOARD: the person leaves and ALL access ends in one transaction (rules and reasons in lib/offboarding.ts).
 * Admin only. The administrator must type the person's email to confirm. Nothing the person created is deleted.
 * Open work moves to the chosen colleague; incidents, service requests and asset ownership become unassigned.
 */
export async function offboardPerson(formData: FormData) {
  const admin = await requireAdmin();
  const id = String(formData.get("id") ?? "");
  if (!id) back("error", "Choose a person first.");
  const target = await db.user.findUnique({
    where: { id },
    select: { id: true, displayName: true, email: true, status: true, systemRole: true, memberships: { select: { departmentId: true, type: true, isPrimary: true } } },
  });
  if (!target) back("error", "That person no longer exists.");

  const takeoverId = String(formData.get("takeoverId") ?? "");
  const takeover = takeoverId
    ? await db.user.findUnique({ where: { id: takeoverId }, select: { id: true, status: true, memberships: { select: { departmentId: true } } } })
    : null;
  const work = await loadOpenWork(id);
  const otherActiveAdmins = await db.user.count({ where: { systemRole: "ADMIN", status: "ACTIVE", id: { not: id } } });
  const plan = validateOffboard(
    { reason: String(formData.get("reason") ?? ""), note: String(formData.get("note") ?? ""), confirmEmail: String(formData.get("confirmEmail") ?? ""), takeoverId },
    { actorId: admin.id, target, otherActiveAdmins, work, takeover },
  );
  if (!plan.ok) backToPerson(id, "error", plan.error);

  const now = new Date();
  const to = plan.takeoverId;
  const moved = { tasks: 0, leads: 0, projects: 0, checklistItems: 0, handovers: 0, incidents: 0, serviceRequests: 0, assets: 0 };
  let handoversLeft = 0;
  try {
    await db.$transaction(async (tx) => {
      // 1. Move or release open work FIRST, while the person is still ACTIVE (any rule that checks the new owner sees a valid account).
      if (to) {
        const tasks = await tx.task.findMany({ where: { assigneeId: id, status: { in: [...OPEN_STATUSES] } }, select: { id: true } });
        // The new owner cannot also be the reviewer of the same task.
        await releaseReviews(tx, admin.id, to, tasks.map((t) => t.id));
        for (const t of tasks) {
          await tx.task.update({ where: { id: t.id }, data: { assigneeId: to, ...ackOnAssign(admin.id, to) } });
          await notifyAboutTask(tx, { taskId: t.id, actorId: admin.id, to: [to], type: "task.assigned", title: "A task was assigned to you" });
          await tx.taskEvent.create({ data: { taskId: t.id, actorId: admin.id, type: "reassigned", detail: { from: id, to, reason: "offboarding" } } });
        }
        moved.tasks = tasks.length;
        // V3 slice 4.4: every moved deal gets its history line and the new owner a notice, like a manual reassignment (history was silent before).
        const leads = await tx.lead.findMany({ where: { ownerId: id, stage: { notIn: [...CLOSED_STAGES] } }, select: { id: true } });
        for (const l of leads) {
          await tx.lead.update({ where: { id: l.id }, data: { ownerId: to, lastActivityAt: now } });
          await tx.leadInteraction.create({ data: { leadId: l.id, actorId: admin.id, type: "OWNER", summary: OFFBOARD_LEAD_TEXT } });
          if (shouldTellNewPerson(admin.id, to)) await tx.notification.create({ data: { userId: to, type: "lead.assigned", title: "A lead was assigned to you", leadId: l.id } });
        }
        moved.leads = leads.length;
        const projects = await tx.project.findMany({ where: { ownerId: id, status: { in: ["PLANNING", "ACTIVE", "ON_HOLD", "MAINTENANCE"] } }, select: { id: true } });
        for (const p of projects) {
          await tx.project.update({ where: { id: p.id }, data: { ownerId: to } });
          await tx.projectEvent.create({ data: { projectId: p.id, actorId: admin.id, type: "owner_changed", note: "Owner changed because the previous owner left the company." } });
          if (shouldTellNewPerson(admin.id, to)) await tx.notification.create({ data: { userId: to, type: "project.assigned", title: "You were made delivery owner of a project", projectId: p.id } });
        }
        moved.projects = projects.length;
        moved.checklistItems = (await tx.caseItem.updateMany({ where: { ownerId: id, status: "OPEN", case: { status: "OPEN" } }, data: { ownerId: to } })).count;
        const handovers = await tx.handover.findMany({ where: { receiverId: id, status: { in: ["PENDING", "CLARIFICATION_REQUESTED"] } }, select: { id: true, status: true, senderId: true, toDepartmentId: true } });
        const takeoverDepts = takeover?.memberships.map((m) => m.departmentId) ?? [];
        for (const h of handovers) {
          if (canTakeHandover(h, { id: to, departmentIds: takeoverDepts })) {
            // The new receiver gets a full acknowledgement window (slice 4.4), and is told.
            await tx.handover.update({ where: { id: h.id }, data: { receiverId: to, ...(h.status === "PENDING" ? { sentAt: now } : {}) } });
            if (shouldTellNewPerson(admin.id, to)) await tx.notification.create({ data: { userId: to, type: "handover.received", title: "A handover needs your response", handoverId: h.id } });
            await tx.handoverEvent.create({ data: { handoverId: h.id, actorId: admin.id, type: "receiver_changed", detail: { text: "Receiver changed because the previous receiver left the company.", from: id, to } } });
            moved.handovers++;
          } else handoversLeft++;
        }
      }
      moved.incidents = (await tx.incident.updateMany({ where: { assigneeId: id, status: { notIn: [...DONE_STATUSES] } }, data: { assigneeId: null } })).count;
      moved.serviceRequests = (await tx.serviceRequest.updateMany({ where: { assigneeId: id, status: { in: ["OPEN", "IN_PROGRESS"] } }, data: { assigneeId: null } })).count;
      moved.assets = (await tx.techAsset.updateMany({ where: { ownerId: id }, data: { ownerId: null } })).count;

      await releaseReviews(tx, admin.id, id);

      // 2. Remove every kind of access.
      await tx.departmentMembership.deleteMany({ where: { userId: id } });
      await tx.pulseContributor.deleteMany({ where: { userId: id } });
      await tx.companyAccess.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: now, revokedById: admin.id } });
      // No more email to a former employee: switch it off and skip anything still queued for them.
      await tx.notification.updateMany({ where: { userId: id, emailStatus: { in: ["PENDING", "SENDING"] } }, data: { emailStatus: "SKIPPED", emailError: "Person left the company" } });
      await tx.user.update({
        where: { id },
        data: {
          status: "DEACTIVATED", passwordHash: null, passwordChangedAt: now, mustChangePassword: false, systemRole: "MEMBER", emailNotifications: false,
          offboardedAt: now, offboardReason: plan.reason, offboardNote: plan.note, offboardedById: admin.id,
        },
      });
      await removeDiscordLink(tx, id);
      await tx.auditEvent.create({
        data: {
          actorUserId: admin.id, action: "user.offboard", resourceType: "user", resourceId: id, outcome: "success",
          metadata: { reason: plan.reason, hadAdminRole: target.systemRole === "ADMIN", departmentsRemoved: target.memberships, workMovedTo: to, moved, handoversLeft },
        },
      });
    });
  } catch (e) {
    console.error("offboardPerson failed", e);
    backToPerson(id, "error", "Access could NOT be removed. Nothing was changed; please try again.");
  }

  // Say so if a department now has nobody to approve its requests.
  const headless: string[] = [];
  for (const departmentId of droppedHeadships(target.memberships, [])) {
    const others = await db.departmentMembership.count({ where: { departmentId, type: "HEAD", user: { status: "ACTIVE" } } });
    if (others === 0) headless.push((await db.department.findUnique({ where: { id: departmentId }, select: { name: true } }))?.name ?? "a department");
  }
  revalidatePath("/admin/users");
  revalidatePath(`/admin/users/${id}`);
  revalidatePath("/directory");
  const movedText = describeWork({ tasks: moved.tasks, leads: moved.leads, projects: moved.projects, checklistItems: moved.checklistItems, handovers: moved.handovers, incidents: moved.incidents, serviceRequests: moved.serviceRequests, assets: moved.assets });
  const warn = [
    handoversLeft ? ` ${handoversLeft} handover${handoversLeft === 1 ? " was" : "s were"} NOT moved (the chosen person is not in the receiving department, or sent it); the receiving department's head must deal with ${handoversLeft === 1 ? "it" : "them"}.` : "",
    headless.length ? ` Warning: ${headless.join(", ")} now ${headless.length === 1 ? "has" : "have"} no active head, so requests that need that head's approval cannot be decided until one is assigned.` : "",
  ].join("");
  backToPerson(id, "ok", `${target.displayName} was offboarded: sign-in, departments and roles are gone and they can no longer open anything.${movedText ? ` Handled: ${movedText}.` : ""}${warn}`);
}

/**
 * Bring an offboarded (or deactivated) person back. Offboarding erased the password and the departments, so the administrator
 * sets a new temporary password here and then adds the departments again on the same page.
 */
export async function reactivatePerson(formData: FormData) {
  const admin = await requireAdmin();
  const id = String(formData.get("id") ?? "");
  const password = String(formData.get("password") ?? "");
  if (!id) back("error", "Choose a person first.");
  const target = await db.user.findUnique({ where: { id }, select: { displayName: true, email: true, status: true } });
  if (!target) back("error", "That person no longer exists.");
  if (isSystemAccount(target.email)) backToPerson(id, "error", "This is a system account for website enquiries. It cannot be reactivated.");
  const notAllowed = validateReactivation(target);
  if (notAllowed) backToPerson(id, "error", notAllowed);
  const weak = validatePassword(password, { email: target.email, displayName: target.displayName });
  if (weak) backToPerson(id, "error", weak.replace("Password", "Temporary password"));
  const passwordHash = await bcrypt.hash(password, 12);
  try {
    await db.$transaction(async (tx) => {
      await tx.user.update({
        where: { id },
        data: { status: "ACTIVE", passwordHash, passwordChangedAt: new Date(), mustChangePassword: true, emailNotifications: true, offboardedAt: null, offboardReason: null, offboardNote: null, offboardedById: null },
      });
      await tx.auditEvent.create({ data: { actorUserId: admin.id, action: "user.reactivate", resourceType: "user", resourceId: id, outcome: "success" } });
    });
  } catch (e) {
    console.error("reactivatePerson failed", e);
    backToPerson(id, "error", "The person could not be reactivated. Nothing was changed.");
  }
  revalidatePath("/admin/users");
  revalidatePath(`/admin/users/${id}`);
  revalidatePath("/directory");
  backToPerson(id, "ok", `${target.displayName} is active again with a temporary password. They have no departments yet: add them below, then share the password privately.`);
}

/**
 * Login security: turn off someone's two-step sign-in when they lost their phone and their recovery codes. Admin only, never for
 * yourself (use Account settings), audited, and the person is told. Their password still works, so they can set it up again.
 */
export async function resetTwoStep(formData: FormData) {
  const admin = await requireAdmin();
  const id = String(formData.get("id") ?? "");
  if (!id) back("error", "Choose a person first.");
  if (id === admin.id) backToPerson(id, "error", "Turn your own two-step sign-in off in Account settings.");
  const target = await db.user.findUnique({ where: { id }, select: { displayName: true, totpEnabledAt: true } });
  if (!target) back("error", "That person no longer exists.");
  if (!target.totpEnabledAt) backToPerson(id, "ok", `${target.displayName} does not use two-step sign-in.`);
  await db.$transaction([
    db.user.update({ where: { id }, data: { totpSecretEnc: null, totpEnabledAt: null, totpLastStep: null, totpRecoveryHashes: [], totpPendingEnc: null } }),
    db.notification.create({ data: { userId: id, type: "account.two_step_off", title: "An administrator turned off two-step sign-in for your account" } }),
    db.auditEvent.create({ data: { actorUserId: admin.id, action: "user.two_step_reset", resourceType: "user", resourceId: id, outcome: "success" } }),
  ]);
  revalidatePath(`/admin/users/${id}`);
  backToPerson(id, "ok", `Two-step sign-in is off for ${target.displayName}. They sign in with their password and can set it up again in Account settings.`);
}
