"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { Prisma } from "@prisma/client";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { validateRoleName } from "@/lib/project-roles";

/** Redirect back with a message. Never call inside try/catch (redirect throws). */
function back(kind: "error" | "ok", msg: string): never {
  redirect(`/admin/project-roles?${new URLSearchParams({ [kind]: msg }).toString()}`);
}

export async function createRole(formData: FormData) {
  const admin = await requireAdmin();
  const v = validateRoleName(String(formData.get("name") ?? ""));
  if (!v.ok) back("error", v.error);
  try {
    const last = await db.projectRole.aggregate({ _max: { sortOrder: true } });
    const role = await db.projectRole.create({ data: { name: v.name, nameKey: v.nameKey, sortOrder: (last._max.sortOrder ?? 0) + 10 } });
    await db.auditEvent.create({ data: { actorUserId: admin.id, action: "project_role.create", resourceType: "project_role", resourceId: role.id, outcome: "success", metadata: { name: v.name } } });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") back("error", `A role called "${v.name}" already exists.`);
    console.error("createRole failed", e);
    back("error", "The role could not be saved. Nothing was changed.");
  }
  revalidatePath("/admin/project-roles");
  back("ok", `Role "${v.name}" added.`);
}

export async function renameRole(formData: FormData) {
  const admin = await requireAdmin();
  const id = String(formData.get("id") ?? "");
  const v = validateRoleName(String(formData.get("name") ?? ""));
  if (!v.ok) back("error", v.error);
  const role = await db.projectRole.findUnique({ where: { id }, select: { name: true } });
  if (!role) back("error", "That role no longer exists.");
  if (role!.name === v.name) back("ok", "No changes to save.");
  try {
    await db.$transaction([
      db.projectRole.update({ where: { id }, data: { name: v.name, nameKey: v.nameKey } }),
      db.auditEvent.create({ data: { actorUserId: admin.id, action: "project_role.rename", resourceType: "project_role", resourceId: id, outcome: "success", metadata: { from: role!.name, to: v.name } } }),
    ]);
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") back("error", `A role called "${v.name}" already exists.`);
    console.error("renameRole failed", e);
    back("error", "The role could not be saved. Nothing was changed.");
  }
  revalidatePath("/admin/project-roles");
  back("ok", `Role renamed to "${v.name}".`);
}

/** Retire or restore a role. Roles are never deleted: existing members keep showing theirs. */
export async function setRoleActive(formData: FormData) {
  const admin = await requireAdmin();
  const id = String(formData.get("id") ?? "");
  const active = formData.get("active") === "1";
  const role = await db.projectRole.findUnique({ where: { id }, select: { name: true, active: true } });
  if (!role) back("error", "That role no longer exists.");
  if (role!.active === active) back("ok", "No changes to save.");
  try {
    await db.$transaction([
      db.projectRole.update({ where: { id }, data: { active } }),
      db.auditEvent.create({ data: { actorUserId: admin.id, action: active ? "project_role.restore" : "project_role.retire", resourceType: "project_role", resourceId: id, outcome: "success", metadata: { name: role!.name } } }),
    ]);
  } catch (e) {
    console.error("setRoleActive failed", e);
    back("error", "The role could not be saved. Nothing was changed.");
  }
  revalidatePath("/admin/project-roles");
  back("ok", active ? `"${role!.name}" can be assigned again.` : `"${role!.name}" retired. Existing members keep it; it cannot be given to anyone new.`);
}
