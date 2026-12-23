"use server";
import { fail as formFail, issueField, runForm } from "@/lib/form-action";
import type { FormState } from "@/lib/form-state";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { returnPath } from "@/lib/return-to";
import { db } from "@/lib/db";
import { CHANGE_NOTIFY, decideExtension, decideLeaveChange, decideWithdrawExtension, WITHDRAWN_NOTE } from "@/lib/leave-change";
import { changeWatchers, recordPayAdjustments } from "@/lib/leave-change-server";
import { todayStr } from "@/lib/tasks";
import {
  LEAVE_NOTIFY, MANAGEMENT_SLUG, MAX_REASON, canViewLeave, chooseApproverDepartment, decideLeave, overlaps,
  validateLeaveDates, type LeaveAction,
} from "@/lib/leave";
import { checkBalance, loadOfferedTypes } from "@/lib/leave-balance-server";

/** Thrown inside a transaction when the leave balance would go below zero; the message is for the person. */
class BalanceError extends Error {}

/** Redirect back with a message. Never call inside try/catch (redirect throws). */
function back(path: string, kind: "error" | "ok", msg: string, keep?: Record<string, string>): never {
  const params = new URLSearchParams({ [kind]: msg, ...(keep ?? {}) });
  redirect(`${path}?${params.toString()}`);
}

const schema = z.object({
  leaveType: z.string(),
  startDate: z.string(),
  endDate: z.string(),
  reason: z.string().trim().max(MAX_REASON, `Reason is too long (max ${MAX_REASON})`).optional(),
  clientToken: z.string().min(8).max(80),
});

/** New-record form (<ActionForm>): errors come back as FormState next to the field; nothing typed goes into the URL. */
export async function submitLeave(_prev: FormState, formData: FormData): Promise<FormState> {
  return runForm(() => submitLeaveBody(formData));
}

async function submitLeaveBody(formData: FormData) {
  const user = await requireUser();
  const g = (k: string) => String(formData.get(k) ?? "");
  const raw = { leaveType: g("leaveType"), startDate: g("startDate"), endDate: g("endDate"), reason: g("reason") || undefined, clientToken: g("clientToken") };
  const fail = (m: string, field?: string): never => formFail(m, field);

  const parsed = schema.safeParse(raw);
  if (!parsed.success) fail(parsed.error.issues[0].message, issueField(parsed.error.issues) ?? undefined);
  const d = parsed.data!;

  // Retry-safe: the same form submission never creates a second request.
  const dup = await db.leaveRequest.findUnique({ where: { clientToken: d.clientToken } });
  if (dup) {
    if (dup.requesterId !== user.id) fail("Could not submit the request.");
    redirect(`/leave/${dup.id}`);
  }
  if (!(await loadOfferedTypes()).includes(d.leaveType)) fail("Choose a leave type.", "leaveType");
  const dateError = validateLeaveDates(d.startDate, d.endDate, todayStr());
  if (dateError) fail(dateError);
  const start = new Date(`${d.startDate}T00:00:00.000Z`);
  const end = new Date(`${d.endDate}T00:00:00.000Z`);

  // No second request over days already pending or approved.
  const clash = await db.leaveRequest.findMany({
    where: { requesterId: user.id, status: { in: ["PENDING", "APPROVED"] }, startDate: { lte: end }, endDate: { gte: start } },
    select: { startDate: true, endDate: true },
  });
  if (clash.some((c) => overlaps(c, { startDate: start, endDate: end }))) fail("You already have a pending or approved request that overlaps these dates.");

  // Approver department: decided now, from stored memberships, never from the form.
  const deptIds = user.memberships.map((m) => m.departmentId);
  const mgmt = await db.department.findUnique({ where: { slug: MANAGEMENT_SLUG }, select: { id: true } });
  const headRows = await db.departmentMembership.findMany({
    where: { type: "HEAD", departmentId: { in: [...deptIds, ...(mgmt ? [mgmt.id] : [])] }, user: { status: "ACTIVE" } },
    select: { departmentId: true, userId: true },
  });
  const headsByDept: Record<string, string[]> = {};
  for (const h of headRows) (headsByDept[h.departmentId] ??= []).push(h.userId);
  const approverDepartmentId = chooseApproverDepartment(user.id, deptIds, headsByDept, mgmt?.id ?? null);
  if (!approverDepartmentId) fail("There is nobody who can approve this yet. Ask an administrator to assign a department head.");

  const approvers = (headsByDept[approverDepartmentId!] ?? []).filter((id) => id !== user.id);
  let leaveId: string;
  try {
    const l = await db.$transaction(async (tx) => {
      // Leave balances: pending requests hold their days, so the new one must fit what is left.
      const short = await checkBalance(tx, user.id, { leaveType: d.leaveType, startDate: start, endDate: end, status: "PENDING" }, null);
      if (short) throw new BalanceError(short);
      const created = await tx.leaveRequest.create({
        data: { requesterId: user.id, leaveType: d.leaveType, startDate: start, endDate: end, reason: d.reason || null, approverDepartmentId: approverDepartmentId!, clientToken: d.clientToken },
      });
      for (const id of approvers) {
        await tx.notification.create({ data: { userId: id, type: "leave.submitted", title: "A leave request needs your decision", leaveId: created.id } });
      }
      await tx.auditEvent.create({ data: { actorUserId: user.id, action: "leave.submit", resourceType: "leave", resourceId: created.id, outcome: "success" } });
      return created;
    });
    leaveId = l.id;
  } catch (e) {
    if (e instanceof BalanceError) fail(e.message, "leaveType");
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      const again = await db.leaveRequest.findUnique({ where: { clientToken: d.clientToken } });
      if (again && again.requesterId === user.id) redirect(`/leave/${again.id}`);
    }
    console.error("submitLeave failed", e);
    fail("The request could not be saved. Nothing was sent; please try again.");
  }
  revalidatePath("/leave");
  redirect(`/leave/${leaveId!}`);
}

const SUCCESS: Record<LeaveAction, string> = {
  approve: "Leave approved. The requester has been notified.",
  reject: "Leave rejected. The requester has been notified.",
  cancel: "Leave request cancelled.",
};

/** One entry point for approve, reject and cancel. The role comes from stored data; the write is status-guarded. */
export async function actOnLeave(formData: FormData) {
  const user = await requireUser();
  const id = String(formData.get("leaveId") ?? "");
  const action = String(formData.get("action") ?? "");
  const path = returnPath(formData, `/leave/${id}`);

  const l = await db.leaveRequest.findUnique({ where: { id } });
  // Same reply for missing and forbidden so IDs cannot be probed.
  if (!l || !canViewLeave(user, l)) redirect("/leave");

  const dec = decideLeave(user, l, action, String(formData.get("text") ?? ""), todayStr());
  if (!dec.ok) back(path, dec.code === "ALREADY_DONE" ? "ok" : "error", dec.message);
  const ok = dec as Extract<typeof dec, { ok: true }>;
  const act = action as LeaveAction;
  const notify = LEAVE_NOTIFY[act];

  try {
    await db.$transaction(async (tx) => {
      const decided = act === "approve" || act === "reject";
      // Leave balances: re-checked at approval, because a type's quota or the person's other leave may have changed since the request.
      if (act === "approve") {
        const short = await checkBalance(tx, l.requesterId, { leaveType: l.leaveType, startDate: l.startDate, endDate: l.endDate, status: "APPROVED" }, l.id);
        if (short) throw new BalanceError(short);
      }
      const res = await tx.leaveRequest.updateMany({
        where: { id: l.id, status: l.status },
        data: { status: ok.to, ...(decided ? { decidedById: user.id, decidedAt: new Date(), decisionNote: ok.note } : {}) },
      });
      if (res.count !== 1) throw new Error("STALE");
      // Phase 6b: a cancelled leave cannot be extended. Close any waiting extension so it leaves the approvers' queue.
      if (act === "cancel") {
        await tx.leaveChange.updateMany({ where: { leaveId: l.id, status: "PENDING" }, data: { status: "REJECTED", decidedById: user.id, decidedAt: new Date(), decisionNote: "The leave was cancelled." } });
      }
      const targets = notify.to === "requester"
        ? [l.requesterId]
        : (await tx.departmentMembership.findMany({ where: { type: "HEAD", departmentId: l.approverDepartmentId, userId: { not: l.requesterId }, user: { status: "ACTIVE" } }, select: { userId: true } })).map((x) => x.userId);
      for (const uid of targets) {
        await tx.notification.create({ data: { userId: uid, type: `leave.${act}`, title: notify.title, leaveId: l.id } });
      }
      await tx.auditEvent.create({ data: { actorUserId: user.id, action: `leave.${act}`, resourceType: "leave", resourceId: l.id, outcome: "success", metadata: { from: l.status, to: ok.to } } });
    });
  } catch (e) {
    if (e instanceof Error && e.message === "STALE") back(path, "error", "This request changed since you opened it. Review it and try again.");
    if (e instanceof BalanceError) back(path, "error", `It can't be approved: ${e.message}`);
    console.error("actOnLeave failed", e);
    back(path, "error", "That could not be saved. Nothing was changed.");
  }
  revalidatePath("/leave");
  revalidatePath("/approvals");
  revalidatePath("/");
  back(path, "ok", SUCCESS[act]);
}

// ---- UI/UX Phase 6b: change the end date of approved leave (rules in lib/leave-change.ts) ---------------------------------------------

const CHANGE_OK = {
  RETURN_EARLY: "Welcome back. Your leave now ends the day before you return, and your approver and HR have been told.",
  SHORTEN: "Leave shortened. Your approver and HR have been told.",
  EXTEND: "Extension asked. Your leave keeps its current dates until a head of the approving department decides.",
} as const;

/**
 * The requester returns early, shortens, or asks to extend. Return early and shorten only give days back, so they apply at once:
 * the end date moves, `originalEndDate` keeps the first approved end, and the approvers and HR are told. An extension is stored as
 * PENDING and goes to the approving department's heads. Unpaid leave that moves inside an already-issued payslip month records a
 * PayAdjustment for the next payslip (never rewriting the issued one) and tells HR. Everything is in one transaction, guarded on
 * the leave's status and end date as read, so a double submit or a concurrent change writes nothing.
 */
export async function requestLeaveChange(formData: FormData) {
  const user = await requireUser();
  const id = String(formData.get("leaveId") ?? "");
  const path = `/leave/${id}`;
  const l = await db.leaveRequest.findUnique({ where: { id } });
  if (!l || !canViewLeave(user, l)) redirect("/leave");
  const pending = await db.leaveChange.count({ where: { leaveId: l.id, status: "PENDING" } });
  const kind = String(formData.get("kind") ?? "");
  const dec = decideLeaveChange(user, l, kind, String(formData.get("date") ?? ""), String(formData.get("reason") ?? ""), todayStr(), pending > 0);
  if (!dec.ok) back(path, "error", dec.message);
  const ok = dec as Extract<typeof dec, { ok: true }>;

  // An extension must not run into another pending or approved leave of the same person.
  if (ok.kind === "EXTEND") {
    const from = new Date(l.endDate.getTime() + 86_400_000);
    const clash = await db.leaveRequest.count({ where: { id: { not: l.id }, requesterId: user.id, status: { in: ["PENDING", "APPROVED"] }, startDate: { lte: ok.toEnd }, endDate: { gte: from } } });
    if (clash > 0) back(path, "error", "The extra days overlap another leave request of yours.");
  }

  let payNote = "";
  try {
    await db.$transaction(async (tx) => {
      const watchers = await changeWatchers(tx, l);
      // Leave balances: an extension is checked when asked (so nobody waits on one that can't be approved) and again when approved.
      if (ok.kind === "EXTEND") {
        const short = await checkBalance(tx, l.requesterId, { leaveType: l.leaveType, startDate: l.startDate, endDate: ok.toEnd, status: "APPROVED" }, l.id);
        if (short) throw new BalanceError(short);
      }
      const change = await tx.leaveChange.create({
        data: { leaveId: l.id, kind: ok.kind, fromEnd: l.endDate, toEnd: ok.toEnd, status: ok.status, reason: ok.reason, requestedById: user.id },
      });
      if (ok.status === "APPLIED") {
        const res = await tx.leaveRequest.updateMany({
          where: { id: l.id, status: "APPROVED", endDate: l.endDate },
          data: { endDate: ok.toEnd, ...(l.originalEndDate ? {} : { originalEndDate: l.endDate }) },
        });
        if (res.count !== 1) throw new Error("STALE");
        for (const uid of new Set([...watchers.approvers, ...watchers.hr])) {
          await tx.notification.create({ data: { userId: uid, type: `leave.${ok.kind === "RETURN_EARLY" ? "returned_early" : "shortened"}`, title: CHANGE_NOTIFY.applied, leaveId: l.id } });
        }
        const pay = await recordPayAdjustments(tx, l, l.endDate, ok.toEnd, change.id);
        if (pay.adjusted.length || pay.drafts.length) {
          for (const uid of watchers.hr) await tx.notification.create({ data: { userId: uid, type: "leave.pay_adjusted", title: CHANGE_NOTIFY.payAdjusted, leaveId: l.id } });
          if (pay.adjusted.length) payNote = " The unpaid days given back will be added to your next payslip.";
        }
      } else {
        for (const uid of watchers.approvers) await tx.notification.create({ data: { userId: uid, type: "leave.extension_requested", title: CHANGE_NOTIFY.extensionAsked, leaveId: l.id } });
      }
      await tx.auditEvent.create({
        data: { actorUserId: user.id, action: `leave.change.${ok.kind.toLowerCase()}`, resourceType: "leave", resourceId: l.id, outcome: "success", metadata: { fromEnd: l.endDate.toISOString().slice(0, 10), toEnd: ok.toEnd.toISOString().slice(0, 10), status: ok.status } },
      });
    });
  } catch (e) {
    if (e instanceof Error && e.message === "STALE") back(path, "error", "This leave changed since you opened it. Review it and try again.");
    if (e instanceof BalanceError) back(path, "error", e.message);
    // The partial unique index allows one waiting extension per leave.
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") back(path, "ok", "An extension is already waiting for a decision.");
    console.error("requestLeaveChange failed", e);
    back(path, "error", "That could not be saved. Nothing was changed.");
  }
  revalidatePath("/leave"); revalidatePath("/approvals"); revalidatePath("/"); revalidatePath("/hr"); revalidatePath("/presence");
  back(path, "ok", CHANGE_OK[ok.kind] + payNote);
}

/**
 * The requester withdraws an extension that is still waiting. The leave keeps its dates, the request leaves the approvers' queue and
 * they are told. Guarded on PENDING, so a decision made at the same moment wins and nothing is overwritten.
 */
export async function withdrawLeaveExtension(formData: FormData) {
  const user = await requireUser();
  const id = String(formData.get("changeId") ?? "");
  const c = await db.leaveChange.findUnique({ where: { id }, include: { leave: true } });
  if (!c || !canViewLeave(user, c.leave)) redirect("/leave");
  const l = c.leave;
  const path = `/leave/${l.id}`;
  const dec = decideWithdrawExtension(user, l, c);
  if (!dec.ok) back(path, dec.code === "ALREADY_DONE" ? "ok" : "error", dec.message);

  try {
    await db.$transaction(async (tx) => {
      const res = await tx.leaveChange.updateMany({ where: { id: c.id, status: "PENDING" }, data: { status: "REJECTED", decidedById: user.id, decidedAt: new Date(), decisionNote: WITHDRAWN_NOTE } });
      if (res.count !== 1) throw new Error("STALE");
      const { approvers } = await changeWatchers(tx, l);
      for (const uid of approvers) await tx.notification.create({ data: { userId: uid, type: "leave.extension_withdrawn", title: CHANGE_NOTIFY.extensionWithdrawn, leaveId: l.id } });
      await tx.auditEvent.create({ data: { actorUserId: user.id, action: "leave.extension.withdraw", resourceType: "leave", resourceId: l.id, outcome: "success", metadata: { changeId: c.id, toEnd: c.toEnd.toISOString().slice(0, 10) } } });
    });
  } catch (e) {
    if (e instanceof Error && e.message === "STALE") back(path, "error", "This extension was decided before you withdrew it. Nothing was changed.");
    console.error("withdrawLeaveExtension failed", e);
    back(path, "error", "That could not be saved. Nothing was changed.");
  }
  revalidatePath("/leave"); revalidatePath("/approvals"); revalidatePath("/");
  back(path, "ok", "Extension withdrawn. Your leave keeps its current dates.");
}

/**
 * A head of the approving department approves or rejects an extension. Approving moves the end date (guarded on the end date the
 * extension was asked from), keeps `originalEndDate`, and records any pay adjustment for unpaid leave. The requester is told either
 * way; HR is told when the leave is already in progress.
 */
export async function decideLeaveExtension(formData: FormData) {
  const user = await requireUser();
  const id = String(formData.get("changeId") ?? "");
  const c = await db.leaveChange.findUnique({ where: { id }, include: { leave: true } });
  if (!c || !canViewLeave(user, c.leave)) redirect("/leave");
  const l = c.leave;
  const path = returnPath(formData, `/leave/${l.id}`);
  const action = String(formData.get("action") ?? "");
  const dec = decideExtension(user, l, c, action, String(formData.get("text") ?? ""));
  if (!dec.ok) back(path, dec.code === "ALREADY_DONE" ? "ok" : "error", dec.message);
  const ok = dec as Extract<typeof dec, { ok: true }>;
  const today = todayStr();

  try {
    await db.$transaction(async (tx) => {
      const now = new Date();
      const res = await tx.leaveChange.updateMany({ where: { id: c.id, status: "PENDING" }, data: { status: ok.to, decidedById: user.id, decidedAt: now, decisionNote: ok.note } });
      if (res.count !== 1) throw new Error("STALE");
      if (ok.to === "APPROVED") {
        const short = await checkBalance(tx, l.requesterId, { leaveType: l.leaveType, startDate: l.startDate, endDate: c.toEnd, status: "APPROVED" }, l.id);
        if (short) throw new BalanceError(short);
        const moved = await tx.leaveRequest.updateMany({
          where: { id: l.id, status: "APPROVED", endDate: c.fromEnd },
          data: { endDate: c.toEnd, ...(l.originalEndDate ? {} : { originalEndDate: l.endDate }) },
        });
        if (moved.count !== 1) throw new Error("STALE");
        const pay = await recordPayAdjustments(tx, l, c.fromEnd, c.toEnd, c.id);
        if (pay.adjusted.length || pay.drafts.length) {
          const { hr } = await changeWatchers(tx, l);
          for (const uid of hr) await tx.notification.create({ data: { userId: uid, type: "leave.pay_adjusted", title: CHANGE_NOTIFY.payAdjusted, leaveId: l.id } });
        }
      }
      await tx.notification.create({ data: { userId: l.requesterId, type: `leave.extension_${ok.to.toLowerCase()}`, title: ok.to === "APPROVED" ? CHANGE_NOTIFY.extensionApproved : CHANGE_NOTIFY.extensionRejected, leaveId: l.id } });
      if (l.startDate.toISOString().slice(0, 10) <= today) {
        const { hr } = await changeWatchers(tx, l);
        for (const uid of hr.filter((x) => x !== user.id)) await tx.notification.create({ data: { userId: uid, type: "leave.extension_decided", title: CHANGE_NOTIFY.extensionDecidedHr, leaveId: l.id } });
      }
      await tx.auditEvent.create({ data: { actorUserId: user.id, action: `leave.extension.${ok.to === "APPROVED" ? "approve" : "reject"}`, resourceType: "leave", resourceId: l.id, outcome: "success", metadata: { changeId: c.id, toEnd: c.toEnd.toISOString().slice(0, 10) } } });
    });
  } catch (e) {
    if (e instanceof Error && e.message === "STALE") back(path, "error", "This leave changed since the extension was asked. Nothing was changed.");
    if (e instanceof BalanceError) back(path, "error", `The extension can't be approved: ${e.message}`);
    console.error("decideLeaveExtension failed", e);
    back(path, "error", "That could not be saved. Nothing was changed.");
  }
  revalidatePath("/leave"); revalidatePath("/approvals"); revalidatePath("/"); revalidatePath("/hr"); revalidatePath("/presence");
  back(path, "ok", ok.to === "APPROVED" ? "Extension approved. The requester has been told." : "Extension rejected. The requester has been told.");
}
