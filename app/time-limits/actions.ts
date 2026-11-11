"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { db } from "@/lib/db";
import { SLA_FIELDS, SLA_KEYS, fieldsOf, parseSlaForm, resolveSla, type SlaGroup } from "@/lib/sla";

function back(kind: "error" | "ok", msg: string, echo: Record<string, string> = {}): never {
  redirect(`/time-limits?${new URLSearchParams({ [kind]: msg, ...echo }).toString()}`);
}

/** One save path for both groups. Each group has its own right, so the head of Sales cannot change a delivery limit and the reverse. */
async function save(group: SlaGroup, permission: string, formData: FormData) {
  const user = await requireUser();
  if (!can(user, permission)) {
    await db.auditEvent.create({ data: { actorUserId: user.id, action: "sla.write", resourceType: "setting", resourceId: group, outcome: "denied" } });
    redirect("/");
  }
  // Only this group's fields are read from the form; anything else posted is ignored.
  const raw: Record<string, string> = {};
  for (const f of fieldsOf(group)) raw[f] = String(formData.get(f) ?? "").slice(0, 6);
  const parsed = parseSlaForm(group, raw);
  if (!parsed.ok) back("error", parsed.error, raw);
  const values = parsed.values;
  try {
    await db.$transaction(async (tx) => {
      const before = resolveSla(await tx.appSetting.findMany({ where: { key: { in: SLA_KEYS } }, select: { key: true, value: true } }), process.env.HANDOVER_ACK_HOURS).values;
      for (const f of fieldsOf(group)) {
        const key = SLA_FIELDS[f].key;
        const value = String(values[f]);
        await tx.appSetting.upsert({ where: { key }, update: { value, updatedById: user.id }, create: { key, value, updatedById: user.id } });
      }
      const from: Record<string, number> = {};
      const to: Record<string, number> = {};
      for (const f of fieldsOf(group)) { from[f] = before[f]; to[f] = values[f]!; }
      await tx.auditEvent.create({ data: { actorUserId: user.id, action: "sla.update", resourceType: "setting", resourceId: group, outcome: "success", metadata: { from, to } } });
    });
  } catch (e) {
    console.error("sla save failed", e);
    back("error", "The time limits could not be saved. Nothing was changed.", raw);
  }
  revalidatePath("/time-limits");
  revalidatePath("/");
  revalidatePath("/pipeline");
  revalidatePath("/handovers");
  back("ok", "The time limits were saved.");
}

/** Head of Sales & Marketing: how long an open deal may go without activity. */
export async function saveDealLimits(formData: FormData) { await save("deals", "sales.sla.manage", formData); }

/** Head of Technology: handover acknowledgement time and project update limit. */
export async function saveDeliveryLimits(formData: FormData) { await save("delivery", "tech.sla.manage", formData); }
