"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { Prisma } from "@prisma/client";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { can } from "@/lib/permissions";
import { MAX_APPS, validateAppLink } from "@/lib/app-links";

/** Redirect back to the manage page with a message. Never call inside try/catch (redirect throws). */
function back(kind: "error" | "ok", msg: string, keep?: Record<string, string>): never {
  redirect(`/apps/manage?${new URLSearchParams({ [kind]: msg, ...(keep ?? {}) }).toString()}`);
}
const g = (f: FormData, k: string) => String(f.get(k) ?? "");
const DUPLICATE = "An application with that name already exists.";
const isUnique = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";

/** Administrator only. A denied attempt is audited. */
async function requireManager() {
  const user = await requireUser();
  if (!can(user, "admin.apps.manage")) {
    await db.auditEvent.create({ data: { actorUserId: user.id, action: "app.write", resourceType: "app", outcome: "denied" } });
    redirect("/apps");
  }
  return user;
}

const read = (f: FormData) => ({ name: g(f, "name"), url: g(f, "url"), description: g(f, "description"), category: g(f, "category") });

export async function createApp(formData: FormData) {
  const user = await requireManager();
  const raw = read(formData);
  const v = validateAppLink(raw);
  if (!v.ok) back("error", v.error, { ...raw, url: "" });
  if ((await db.appLink.count()) >= MAX_APPS) back("error", `The list is full (${MAX_APPS} applications). Delete one you no longer use first.`, { ...raw, url: "" });
  try {
    await db.$transaction(async (tx) => {
      const a = await tx.appLink.create({ data: { name: v.name, nameKey: v.nameKey, url: v.url, description: v.description, category: v.category, createdById: user.id } });
      await tx.auditEvent.create({ data: { actorUserId: user.id, action: "app.create", resourceType: "app", resourceId: a.id, outcome: "success", metadata: { name: v.name } } });
    });
  } catch (e) {
    if (isUnique(e)) back("error", DUPLICATE, { ...raw, url: "" });
    console.error("createApp failed", e);
    back("error", "The application could not be added. Nothing was saved.", { ...raw, url: "" });
  }
  revalidatePath("/apps");
  revalidatePath("/apps/manage");
  back("ok", `${v.name} was added.`);
}

export async function updateApp(formData: FormData) {
  const user = await requireManager();
  const id = g(formData, "id");
  const existing = await db.appLink.findUnique({ where: { id }, select: { id: true, name: true } });
  if (!existing) back("error", "That application no longer exists.");
  const v = validateAppLink(read(formData));
  if (!v.ok) back("error", `${existing.name}: ${v.error}`);
  try {
    await db.$transaction(async (tx) => {
      await tx.appLink.update({ where: { id }, data: { name: v.name, nameKey: v.nameKey, url: v.url, description: v.description, category: v.category } });
      await tx.auditEvent.create({ data: { actorUserId: user.id, action: "app.update", resourceType: "app", resourceId: id, outcome: "success", metadata: { name: v.name } } });
    });
  } catch (e) {
    if (isUnique(e)) back("error", DUPLICATE);
    console.error("updateApp failed", e);
    back("error", "The change could not be saved. Nothing was changed.");
  }
  revalidatePath("/apps");
  revalidatePath("/apps/manage");
  back("ok", `${v.name} was updated.`);
}

/** Delete removes the link only. The application itself is not touched. */
export async function deleteApp(formData: FormData) {
  const user = await requireManager();
  const id = g(formData, "id");
  const existing = await db.appLink.findUnique({ where: { id }, select: { name: true } });
  if (!existing) back("ok", "It was already removed.");
  try {
    await db.$transaction(async (tx) => {
      await tx.appLink.delete({ where: { id } });
      await tx.auditEvent.create({ data: { actorUserId: user.id, action: "app.delete", resourceType: "app", resourceId: id, outcome: "success", metadata: { name: existing.name } } });
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2025") back("ok", "It was already removed.");
    console.error("deleteApp failed", e);
    back("error", "The application could not be deleted. Nothing was changed.");
  }
  revalidatePath("/apps");
  revalidatePath("/apps/manage");
  back("ok", `${existing.name} was removed from the list.`);
}
