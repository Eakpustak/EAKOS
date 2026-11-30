"use server";
import { adjustmentLineName } from "@/lib/leave-change";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { Prisma } from "@prisma/client";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { can } from "@/lib/permissions";
import { todayStr } from "@/lib/tasks";
import {
  MAX_LINES, computePayslip, decidePayslip, mayManageSalaryOf, mayReadPayslip, payslipPaidTitle, payslipReadyTitle, payslipVoidedTitle,
  periodEnd, periodLabel, periodStart, revisionInForce, unpaidDaysInPeriod, validatePeriod, validateRevision, withAdjustments, type Line, type PayslipAction,
} from "@/lib/salary";

/** Redirect back with a message. Never call inside try/catch (redirect throws). */
function back(path: string, kind: "error" | "ok", msg: string, keep?: Record<string, string>): never {
  redirect(`${path}?${new URLSearchParams({ [kind]: msg, ...(keep ?? {}) }).toString()}`);
}
const g = (f: FormData, k: string) => String(f.get(k) ?? "");
const deny = async (userId: string, action: string, resourceId?: string): Promise<never> => {
  await db.auditEvent.create({ data: { actorUserId: userId, action, resourceType: "salary", resourceId, outcome: "denied" } });
  redirect("/");
};

/** Add one salary revision for one person. HR head only, never for themselves. A revision is never edited afterwards. */
export async function addSalaryRevision(formData: FormData) {
  const user = await requireUser();
  const employeeId = g(formData, "employeeId");
  const keep: Record<string, string> = {};
  for (const [k, v] of formData.entries()) if (typeof v === "string" && k !== "employeeId") keep[k] = v.slice(0, 400);
  const path = `/salary/people/${encodeURIComponent(employeeId)}/new`;
  const fail = (m: string): never => back(path, "error", m, keep);

  // Same answer whether the person exists or not, so this form cannot be used to probe.
  if (!employeeId || !mayManageSalaryOf(user, employeeId)) return deny(user.id, "salary.revision_add");
  const token = g(formData, "clientToken");
  if (token.length < 8 || token.length > 80) fail("Could not submit the form. Reload and try again.");
  const dup = await db.salaryRevision.findUnique({ where: { clientToken: token }, select: { employeeId: true, createdById: true } });
  if (dup) {
    if (dup.createdById !== user.id || dup.employeeId !== employeeId) fail("Could not submit the form.");
    back(`/salary/people/${encodeURIComponent(employeeId)}`, "ok", "Salary saved.");
  }
  const subject = await db.user.findUnique({ where: { id: employeeId }, select: { status: true } });
  if (!subject || subject.status !== "ACTIVE") fail("Choose an active person.");

  const rows = (prefix: string) => Array.from({ length: MAX_LINES }, (_, i) => ({ name: g(formData, `${prefix}Name${i}`), amount: g(formData, `${prefix}Amount${i}`) }));
  const v = validateRevision({ currency: g(formData, "currency"), basic: g(formData, "basic"), effectiveFrom: g(formData, "effectiveFrom"), reason: g(formData, "reason"), allowances: rows("allowance"), deductions: rows("deduction") }, todayStr());
  if (!v.ok) return fail(v.error);

  try {
    await db.$transaction(async (tx) => {
      const r = await tx.salaryRevision.create({
        data: {
          employeeId, effectiveFrom: v.effectiveFrom, currency: v.currency, basicMinor: v.basicMinor, reason: v.reason, createdById: user.id, clientToken: token,
          components: { create: v.lines.map((l, position) => ({ kind: l.kind, name: l.name, amountMinor: l.amountMinor, position })) },
        },
      });
      // Amounts are never written to the audit log.
      await tx.auditEvent.create({ data: { actorUserId: user.id, action: "salary.revision_add", resourceType: "salary", resourceId: r.id, outcome: "success", metadata: { employeeId, effectiveFrom: g(formData, "effectiveFrom"), lines: v.lines.length } } });
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") back(`/salary/people/${encodeURIComponent(employeeId)}`, "ok", "Salary saved.");
    console.error("addSalaryRevision failed", e);
    fail("The salary could not be saved. Nothing was changed; please try again.");
  }
  revalidatePath("/salary");
  back(`/salary/people/${encodeURIComponent(employeeId)}`, "ok", "Salary saved.");
}

/** Make DRAFT payslips for a month for every active person who has a salary in force and no live payslip yet. Never for the actor. */
export async function generatePayslips(formData: FormData) {
  const user = await requireUser();
  if (!can(user, "hr.salary.manage")) return deny(user.id, "salary.generate");
  const period = g(formData, "period");
  const path = `/salary/payroll/${encodeURIComponent(period)}`;
  const bad = validatePeriod(period, todayStr());
  if (bad) back("/salary", "error", bad, { view: "payroll" });

  const people = await db.user.findMany({
    where: { status: "ACTIVE", id: { not: user.id } }, orderBy: { displayName: "asc" }, take: 2000,
    select: { id: true, displayName: true, salaryRevisions: { select: { id: true, effectiveFrom: true, createdAt: true, currency: true, basicMinor: true, components: { orderBy: { position: "asc" }, select: { kind: true, name: true, amountMinor: true } } } } },
  });
  const ids = people.map((p) => p.id);
  const [existing, leaves, carried] = await Promise.all([
    db.payslip.findMany({ where: { period, employeeId: { in: ids }, status: { not: "VOID" } }, select: { employeeId: true } }),
    db.leaveRequest.findMany({
      where: { requesterId: { in: ids }, status: "APPROVED", leaveType: "Unpaid", startDate: { lte: new Date(`${periodEnd(period)}T00:00:00.000Z`) }, endDate: { gte: new Date(`${periodStart(period)}T00:00:00.000Z`) } },
      select: { requesterId: true, startDate: true, endDate: true },
    }),
    // UI/UX Phase 6b: pay owed or recovered for earlier, already-issued months. Not yet on a live payslip (never applied, or the
    // payslip that carried it was voided). Only months before this one, so a month never adjusts itself.
    db.payAdjustment.findMany({
      where: { employeeId: { in: ids }, period: { lt: period }, OR: [{ appliedPayslipId: null }, { appliedPayslip: { status: "VOID" } }] },
      orderBy: [{ period: "asc" }, { createdAt: "asc" }],
      select: { id: true, employeeId: true, period: true, days: true, amountMinor: true, currency: true },
    }),
  ]);
  const applyIds = new Map<string, string[]>();
  const has = new Set(existing.map((e) => e.employeeId));
  const rows: Prisma.PayslipCreateManyInput[] = [];
  let noSalary = 0;
  const failed: string[] = [];
  for (const p of people) {
    if (has.has(p.id)) continue;
    const rev = revisionInForce(p.salaryRevisions, periodStart(period));
    if (!rev) { noSalary++; continue; }
    const lines: Line[] = rev.components.map((c) => ({ kind: c.kind as Line["kind"], name: c.name, amountMinor: c.amountMinor }));
    const calc = computePayslip({ period, basicMinor: rev.basicMinor, lines, unpaidLeaveDays: unpaidDaysInPeriod(leaves.filter((l) => l.requesterId === p.id), period) });
    if (!calc.ok) { failed.push(p.displayName); continue; }
    // A carried adjustment in another currency than this month's salary is left for HR to settle by hand.
    const adj = carried.filter((a) => a.employeeId === p.id && a.currency === rev.currency);
    const withAdj = withAdjustments(calc.figures, lines, adj.map((a) => ({ name: adjustmentLineName(a, periodLabel), amountMinor: a.amountMinor })));
    if (!withAdj.ok) { failed.push(p.displayName); continue; }
    if (adj.length) applyIds.set(p.id, adj.map((a) => a.id));
    const f = withAdj.figures;
    rows.push({
      employeeId: p.id, period, currency: rev.currency, basicMinor: f.basicMinor, allowancesMinor: f.allowancesMinor, deductionsMinor: f.deductionsMinor, grossMinor: f.grossMinor,
      unpaidLeaveDays: f.unpaidLeaveDays, daysInMonth: f.daysInMonth, lopMinor: f.lopMinor, netMinor: f.netMinor, lines: withAdj.lines as unknown as Prisma.InputJsonValue, revisionId: rev.id, createdById: user.id,
    });
  }
  let created = 0;
  try {
    await db.$transaction(async (tx) => {
      // skipDuplicates: if another session made one in the meantime, the partial unique index keeps the month to one live payslip.
      created = rows.length ? (await tx.payslip.createMany({ data: rows, skipDuplicates: true })).count : 0;
      // Mark each carried adjustment with the draft that now holds it. If a draft is discarded the link is cleared (ON DELETE SET NULL).
      if (applyIds.size) {
        const made = await tx.payslip.findMany({ where: { period, status: "DRAFT", employeeId: { in: [...applyIds.keys()] } }, select: { id: true, employeeId: true } });
        for (const m of made) await tx.payAdjustment.updateMany({ where: { id: { in: applyIds.get(m.employeeId) ?? [] } }, data: { appliedPayslipId: m.id } });
      }
      await tx.auditEvent.create({ data: { actorUserId: user.id, action: "salary.generate", resourceType: "salary", outcome: "success", metadata: { period, created, noSalary, alreadyMade: has.size, failed: failed.length } } });
    });
  } catch (e) {
    console.error("generatePayslips failed", e);
    back(path, "error", "The payslips could not be made. Nothing was changed; please try again.");
  }
  revalidatePath("/salary");
  const parts = [`${created} draft${created === 1 ? "" : "s"} made`];
  if (has.size) parts.push(`${has.size} already had one`);
  if (noSalary) parts.push(`${noSalary} skipped: no salary in force on the 1st`);
  if (failed.length) parts.push(`${failed.length} skipped: deductions exceed pay (${failed.slice(0, 5).join(", ")}${failed.length > 5 ? "…" : ""})`);
  back(path, "ok", `${parts.join("; ")}.`);
}

/** Publish every draft of a month in one go. Each one is status-guarded and tells its employee. */
export async function publishDrafts(formData: FormData) {
  const user = await requireUser();
  if (!can(user, "hr.salary.manage")) return deny(user.id, "salary.publish");
  const period = g(formData, "period");
  const path = `/salary/payroll/${encodeURIComponent(period)}`;
  if (validatePeriod(period, todayStr())) back("/salary", "error", "Choose a month.", { view: "payroll" });
  const drafts = await db.payslip.findMany({ where: { period, status: "DRAFT", employeeId: { not: user.id } }, select: { id: true, employeeId: true }, take: 2000 });
  let done = 0;
  try {
    await db.$transaction(async (tx) => {
      const now = new Date();
      for (const d of drafts) {
        const res = await tx.payslip.updateMany({ where: { id: d.id, status: "DRAFT" }, data: { status: "PUBLISHED", publishedAt: now, publishedById: user.id } });
        if (res.count !== 1) continue;
        done++;
        await tx.notification.create({ data: { userId: d.employeeId, type: "payslip.published", title: payslipReadyTitle(period), payslipId: d.id } });
      }
      await tx.auditEvent.create({ data: { actorUserId: user.id, action: "salary.publish_all", resourceType: "salary", outcome: "success", metadata: { period, published: done } } });
    });
  } catch (e) {
    console.error("publishDrafts failed", e);
    back(path, "error", "That could not be saved. Nothing was changed.");
  }
  revalidatePath("/salary");
  back(path, "ok", done ? `${done} payslip${done === 1 ? "" : "s"} published. Each person has been told.` : "There were no drafts to publish.");
}

const SUCCESS: Record<PayslipAction, string> = {
  publish: "Payslip published. The employee has been told.", pay: "Marked as paid. The employee has been told.",
  void: "Payslip voided. A corrected one can now be made for the month.", discard: "Draft discarded.",
};

/** One entry point for publish, pay, void and discard on a single payslip. Roles come from stored data; the write is status-guarded. */
export async function actOnPayslip(formData: FormData) {
  const user = await requireUser();
  const id = g(formData, "payslipId");
  const action = g(formData, "action");
  const path = `/salary/payslips/${encodeURIComponent(id)}`;
  const p = await db.payslip.findUnique({ where: { id } });
  // Same reply for missing and forbidden so IDs cannot be probed.
  if (!p || !mayReadPayslip(user, p)) redirect("/salary");

  const dec = decidePayslip(user, p, action, g(formData, "text"));
  if (!dec.ok) back(path, dec.code === "ALREADY_DONE" ? "ok" : "error", dec.message);
  const ok = dec as Extract<typeof dec, { ok: true }>;
  const act = action as PayslipAction;
  const now = new Date();
  try {
    await db.$transaction(async (tx) => {
      if (act === "discard") {
        const res = await tx.payslip.deleteMany({ where: { id: p.id, status: "DRAFT" } });
        if (res.count !== 1) throw new Error("STALE");
      } else {
        const data: Prisma.PayslipUncheckedUpdateManyInput =
          act === "publish" ? { status: "PUBLISHED", publishedAt: now, publishedById: user.id }
          : act === "pay" ? { status: "PAID", paidAt: now, paidById: user.id, paymentRef: ok.note }
          : { status: "VOID", voidedAt: now, voidedById: user.id, voidReason: ok.note };
        const res = await tx.payslip.updateMany({ where: { id: p.id, status: p.status }, data });
        if (res.count !== 1) throw new Error("STALE");
        if (act === "publish") await tx.notification.create({ data: { userId: p.employeeId, type: "payslip.published", title: payslipReadyTitle(p.period), payslipId: p.id } });
        if (act === "pay") await tx.notification.create({ data: { userId: p.employeeId, type: "payslip.paid", title: payslipPaidTitle(p.period), payslipId: p.id } });
        if (act === "void") await tx.notification.create({ data: { userId: p.employeeId, type: "payslip.void", title: payslipVoidedTitle(p.period) } });
      }
      await tx.auditEvent.create({ data: { actorUserId: user.id, action: `salary.payslip_${act}`, resourceType: "payslip", resourceId: p.id, outcome: "success", metadata: { period: p.period, from: p.status, to: ok.to ?? "DELETED" } } });
    });
  } catch (e) {
    if (e instanceof Error && e.message === "STALE") back(path, "error", "This payslip changed since you opened it. Review it and try again.");
    console.error("actOnPayslip failed", e);
    back(path, "error", "That could not be saved. Nothing was changed.");
  }
  revalidatePath("/salary");
  if (act === "discard") back(`/salary/payroll/${p.period}`, "ok", SUCCESS[act]);
  back(path, "ok", SUCCESS[act]);
}
