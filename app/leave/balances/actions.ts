"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { can } from "@/lib/permissions";
import { parseAdjustmentForm } from "@/lib/leave-balance";

/** The HR head adds a signed adjustment to one person's balance of one type for one year. Never their own; never edited afterwards. */
export async function addLeaveAdjustment(formData: FormData) {
  const user = await requireUser();
  if (!can(user, "hr.leave_balances.manage")) redirect("/leave");
  const userId = String(formData.get("userId") ?? "");
  const path = `/leave/balances/${encodeURIComponent(userId)}`;
  const back = (kind: "error" | "ok", msg: string): never => redirect(`${path}?${new URLSearchParams({ [kind]: msg }).toString()}`);

  if (userId === user.id) back("error", "You can't adjust your own leave balance. Another head of Human Resources has to.");
  const [person, policy] = await Promise.all([
    db.user.findUnique({ where: { id: userId }, select: { id: true, status: true } }),
    db.leavePolicy.findUnique({ where: { id: String(formData.get("policyId") ?? "") } }),
  ]);
  if (!person) redirect("/leave/balances");
  if (!policy || policy.annualDays === null) back("error", "Choose a leave type that has a yearly quota.");
  const p = parseAdjustmentForm({ days: String(formData.get("days") ?? ""), year: String(formData.get("year") ?? ""), reason: String(formData.get("reason") ?? "") }, new Date().getUTCFullYear());
  if (!p.ok) back("error", p.message);
  const v = (p as Extract<typeof p, { ok: true }>).value;

  await db.$transaction(async (tx) => {
    const a = await tx.leaveBalanceAdjustment.create({ data: { userId, policyId: policy!.id, year: v.year, days: v.days, reason: v.reason, createdById: user.id } });
    // Generic title: the reason may be personal, so it stays on the page.
    await tx.notification.create({ data: { userId, type: "leave.balance_adjusted", title: "Your leave balance was adjusted" } });
    await tx.auditEvent.create({ data: { actorUserId: user.id, action: "leave.balance.adjust", resourceType: "leave_adjustment", resourceId: a.id, outcome: "success", metadata: { userId, policy: policy!.name, year: v.year, days: v.days } } });
  });
  revalidatePath(path); revalidatePath("/leave/balances");
  back("ok", `${v.days > 0 ? "+" : ""}${v.days} ${policy!.name} day${Math.abs(v.days) === 1 ? "" : "s"} for ${v.year} saved. The person has been told.`);
}
