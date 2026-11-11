"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { db } from "@/lib/db";
import { ENQUIRY_SOURCE } from "@/lib/enquiry";
import { PAUSED_KEY, checkRulesForm, fixedKey, serializePaused } from "@/lib/enquiry-assign";
import { SALES_SLUG } from "@/lib/lead-stages";

function back(kind: "error" | "ok", msg: string): never {
  redirect(`/intake?${new URLSearchParams({ [kind]: msg }).toString()}`);
}

/** Head of Sales & Marketing: who is in the rotation for new website enquiries, and an optional fixed owner. */
export async function saveIntakeRules(formData: FormData) {
  const user = await requireUser();
  if (!can(user, "sales.intake.manage")) {
    await db.auditEvent.create({ data: { actorUserId: user.id, action: "enquiry.rules.update", resourceType: "setting", outcome: "denied" } });
    redirect("/");
  }
  // The people come from the database; posted ids are only checked against them, never trusted.
  const members = await db.departmentMembership.findMany({ where: { department: { slug: SALES_SLUG }, user: { status: "ACTIVE" } }, select: { userId: true } });
  const memberIds = members.map((m) => m.userId);
  const checked = checkRulesForm({
    pausedIds: formData.getAll("paused").map((v) => String(v).slice(0, 64)),
    fixedOwnerId: String(formData.get("fixedOwner") ?? "").slice(0, 64),
  }, memberIds);
  if (!checked.ok) back("error", checked.error);
  const { pausedIds, fixedOwnerId } = checked.value;
  try {
    await db.$transaction(async (tx) => {
      const before = await tx.appSetting.findMany({ where: { key: { in: [PAUSED_KEY, fixedKey(ENQUIRY_SOURCE)] } }, select: { key: true, value: true } });
      await tx.appSetting.upsert({ where: { key: PAUSED_KEY }, update: { value: serializePaused(pausedIds), updatedById: user.id }, create: { key: PAUSED_KEY, value: serializePaused(pausedIds), updatedById: user.id } });
      if (fixedOwnerId) await tx.appSetting.upsert({ where: { key: fixedKey(ENQUIRY_SOURCE) }, update: { value: fixedOwnerId, updatedById: user.id }, create: { key: fixedKey(ENQUIRY_SOURCE), value: fixedOwnerId, updatedById: user.id } });
      else await tx.appSetting.deleteMany({ where: { key: fixedKey(ENQUIRY_SOURCE) } });
      // Ids only (no names): who was paused or fixed is read from the settings; the log says that it changed, by whom, and from what.
      await tx.auditEvent.create({ data: { actorUserId: user.id, action: "enquiry.rules.update", resourceType: "setting", outcome: "success", metadata: { before: before.map((b) => ({ key: b.key, value: b.value })), pausedIds, fixedOwnerId } } });
    });
  } catch (e) {
    console.error("saveIntakeRules failed", e);
    back("error", "The rules could not be saved. Nothing was changed.");
  }
  revalidatePath("/intake");
  back("ok", "The assignment rules were saved.");
}
