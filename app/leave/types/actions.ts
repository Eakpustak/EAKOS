"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { Prisma } from "@prisma/client";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { can } from "@/lib/permissions";
import { DAY_COUNTS, DAY_COUNT_SETTING, parsePolicyForm } from "@/lib/leave-balance";

const PATH = "/leave/types";
function back(kind: "error" | "ok", msg: string): never {
  redirect(`${PATH}?${new URLSearchParams({ [kind]: msg }).toString()}`);
}
async function manager() {
  const user = await requireUser();
  if (!can(user, "hr.leave_types.manage")) redirect("/leave");
  return user;
}
const fields = (f: FormData) => Object.fromEntries(["name", "annualDays", "carryForwardMax", "sortOrder"].map((k) => [k, String(f.get(k) ?? "")]));

export async function createLeaveType(formData: FormData) {
  const user = await manager();
  const p = parsePolicyForm(fields(formData), true);
  if (!p.ok) back("error", p.message);
  const v = (p as Extract<typeof p, { ok: true }>).value;
  try {
    await db.$transaction(async (tx) => {
      const t = await tx.leavePolicy.create({ data: { name: v.name, annualDays: v.annualDays, carryForwardMax: v.carryForwardMax, sortOrder: v.sortOrder, createdById: user.id } });
      await tx.auditEvent.create({ data: { actorUserId: user.id, action: "leave.type.create", resourceType: "leave_type", resourceId: t.id, outcome: "success", metadata: { name: v.name, annualDays: v.annualDays, carryForwardMax: v.carryForwardMax } } });
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") back("error", `A leave type called "${v.name}" already exists.`);
    console.error("createLeaveType failed", e);
    back("error", "The leave type could not be saved. Nothing was changed.");
  }
  revalidatePath(PATH); revalidatePath("/leave");
  back("ok", `Leave type "${v.name}" added.`);
}

/** Quota, carry-forward, order and active can change; the name cannot, because requests match a type by name. */
export async function updateLeaveType(formData: FormData) {
  const user = await manager();
  const id = String(formData.get("id") ?? "");
  const before = await db.leavePolicy.findUnique({ where: { id } });
  if (!before) back("error", "That leave type no longer exists.");
  const p = parsePolicyForm(fields(formData), false);
  if (!p.ok) back("error", `${before!.name}: ${p.message}`);
  const v = (p as Extract<typeof p, { ok: true }>).value;
  const active = formData.get("active") === "on";
  await db.$transaction(async (tx) => {
    await tx.leavePolicy.update({ where: { id }, data: { annualDays: v.annualDays, carryForwardMax: v.carryForwardMax, sortOrder: v.sortOrder, active } });
    await tx.auditEvent.create({
      data: {
        actorUserId: user.id, action: "leave.type.update", resourceType: "leave_type", resourceId: id, outcome: "success",
        metadata: { name: before!.name, from: { annualDays: before!.annualDays, carryForwardMax: before!.carryForwardMax, active: before!.active }, to: { annualDays: v.annualDays, carryForwardMax: v.carryForwardMax, active } },
      },
    });
  });
  revalidatePath(PATH); revalidatePath("/leave");
  back("ok", `"${before!.name}" saved.${!active && before!.active ? " It is no longer offered for new requests; existing requests keep it." : ""}`);
}

export async function setDayCount(formData: FormData) {
  const user = await manager();
  const value = String(formData.get("dayCount") ?? "");
  if (!(DAY_COUNTS as string[]).includes(value)) back("error", "Choose how leave days are counted.");
  await db.$transaction(async (tx) => {
    await tx.appSetting.upsert({ where: { key: DAY_COUNT_SETTING }, create: { key: DAY_COUNT_SETTING, value, updatedById: user.id }, update: { value, updatedById: user.id } });
    await tx.auditEvent.create({ data: { actorUserId: user.id, action: "leave.day_count.set", resourceType: "setting", resourceId: DAY_COUNT_SETTING, outcome: "success", metadata: { value } } });
  });
  revalidatePath(PATH); revalidatePath("/leave");
  back("ok", "Saved. Balances are worked out again with the new rule.");
}
