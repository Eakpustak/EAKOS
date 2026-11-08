"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import bcrypt from "bcryptjs";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { validatePassword } from "@/lib/account";
import { todayStr } from "@/lib/tasks";
import { validateProfile } from "@/lib/employees";
import { droppedHeadships, normalizeMemberships, readMembershipForm, sameMemberships, type MembershipRow } from "@/lib/memberships";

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
  password: z.string().min(10, "Temporary password must be at least 10 characters").max(200),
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

  const existing = await db.user.findUnique({ where: { id }, select: { displayName: true } });
  if (!existing) back("error", "That person no longer exists.");

  try {
    await db.$transaction(async (tx) => {
      await tx.user.update({ where: { id }, data: { status } });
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
