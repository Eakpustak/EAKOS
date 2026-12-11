"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { Prisma } from "@prisma/client";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { can } from "@/lib/permissions";
import { availableEquipmentActions, nextStatus, validateEquipment, type EquipmentAction } from "@/lib/equipment";

const g = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
function back(path: string, kind: "error" | "ok", msg: string): never {
  redirect(`${path}?${kind}=${encodeURIComponent(msg)}`);
}
async function requireManager() {
  const user = await requireUser();
  if (!can(user, "people.equipment.manage")) redirect("/equipment");
  return user;
}

export async function addEquipment(formData: FormData) {
  const user = await requireManager();
  const v = validateEquipment({ tag: g(formData, "tag"), name: g(formData, "name"), category: g(formData, "category"), serial: g(formData, "serial"), purchasedOn: g(formData, "purchasedOn"), notes: g(formData, "notes") });
  if (!v.ok) back("/equipment", "error", v.error);
  const ok = v as Extract<typeof v, { ok: true }>;
  try {
    await db.$transaction(async (tx) => {
      const e = await tx.equipment.create({ data: { tag: ok.tag, name: ok.name, category: ok.category, serial: ok.serial, purchasedOn: ok.purchasedOn ? new Date(`${ok.purchasedOn}T00:00:00Z`) : null, notes: ok.notes } });
      await tx.equipmentEvent.create({ data: { equipmentId: e.id, actorId: user.id, action: "add" } });
      await tx.auditEvent.create({ data: { actorUserId: user.id, action: "equipment.add", resourceType: "equipment", resourceId: e.id, outcome: "success" } });
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") back("/equipment", "error", "That asset tag is already used.");
    throw e;
  }
  revalidatePath("/equipment");
  back("/equipment", "ok", `${ok.tag} added.`);
}

/** Assign, return, repair, back from repair, retire. Guarded on the current status so two people cannot both act. */
export async function actOnEquipment(formData: FormData) {
  const user = await requireManager();
  const id = g(formData, "id");
  const path = `/equipment/${encodeURIComponent(id)}`;
  const action = g(formData, "action") as EquipmentAction;
  const e = await db.equipment.findUnique({ where: { id } });
  if (!e) redirect("/equipment");
  if (!availableEquipmentActions(e.status).includes(action)) back(path, "error", "That is not possible right now.");
  let holderId: string | null = null;
  if (action === "assign") {
    const p = await db.user.findUnique({ where: { id: g(formData, "userId") }, select: { id: true, status: true } });
    if (!p || p.status !== "ACTIVE") back(path, "error", "Choose an active person.");
    holderId = p!.id;
  }
  const note = g(formData, "note").slice(0, 300) || null;
  const done = await db.$transaction(async (tx) => {
    const r = await tx.equipment.updateMany({ where: { id, status: e.status }, data: { status: nextStatus(action), holderId, assignedAt: holderId ? new Date() : null } });
    if (!r.count) return false;
    await tx.equipmentEvent.create({ data: { equipmentId: id, actorId: user.id, action, toUserId: holderId, note } });
    await tx.auditEvent.create({ data: { actorUserId: user.id, action: `equipment.${action}`, resourceType: "equipment", resourceId: id, outcome: "success" } });
    if (holderId && holderId !== user.id) await tx.notification.create({ data: { userId: holderId, type: "equipment.assigned", title: "Equipment was handed to you" } });
    return true;
  });
  if (!done) back(path, "error", "Someone changed this item meanwhile. Check and try again.");
  revalidatePath("/equipment"); revalidatePath(path);
  back(path, "ok", "Saved.");
}
