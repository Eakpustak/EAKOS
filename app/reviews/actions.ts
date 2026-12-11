"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { can } from "@/lib/permissions";
import { DEPT } from "@/lib/dept-rules";
import { MAX_REVIEW_TEXT, availableReviewActions, parseCycleForm, parseRating, reviewRole, reviewerFor, type Heads } from "@/lib/reviews";

const g = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
function back(path: string, kind: "error" | "ok", msg: string): never {
  redirect(`${path}?${kind}=${encodeURIComponent(msg)}`);
}
const day = (s: string) => new Date(`${s}T00:00:00.000Z`);

async function requireHr() {
  const user = await requireUser();
  if (!can(user, "hr.reviews.manage")) redirect("/reviews");
  return user;
}

export async function createCycle(formData: FormData) {
  const user = await requireHr();
  const v = parseCycleForm({ name: g(formData, "name"), periodStart: g(formData, "periodStart"), periodEnd: g(formData, "periodEnd"), dueOn: g(formData, "dueOn") });
  if (!v.ok) back("/reviews", "error", v.error);
  const ok = v as Extract<typeof v, { ok: true }>;
  const c = await db.reviewCycle.create({ data: { name: ok.name, periodStart: day(ok.periodStart), periodEnd: day(ok.periodEnd), dueOn: day(ok.dueOn), createdById: user.id } });
  await db.auditEvent.create({ data: { actorUserId: user.id, action: "review.cycle_create", resourceType: "review_cycle", resourceId: c.id, outcome: "success" } });
  redirect(`/reviews/cycles/${c.id}`);
}

/** Open a DRAFT cycle: one review for every active person who has a reviewer. Guarded so a double click opens it once. */
export async function openCycle(formData: FormData) {
  const user = await requireHr();
  const id = g(formData, "id");
  const path = `/reviews/cycles/${encodeURIComponent(id)}`;
  const people = await db.user.findMany({ where: { status: "ACTIVE" }, select: { id: true, memberships: { select: { departmentId: true, type: true, isPrimary: true, department: { select: { slug: true } } } } } });
  const heads: Heads = { byDept: new Map(), management: [], hr: [] };
  for (const p of people) for (const m of p.memberships) {
    if (m.type !== "HEAD") continue;
    heads.byDept.set(m.departmentId, [...(heads.byDept.get(m.departmentId) ?? []), p.id]);
    if (m.department?.slug === DEPT.MANAGEMENT) heads.management.push(p.id);
    if (m.department?.slug === DEPT.HR) heads.hr.push(p.id);
  }
  const plan = people.map((p) => ({ employeeId: p.id, reviewerId: reviewerFor({ id: p.id, primaryDeptId: (p.memberships.find((m) => m.isPrimary) ?? p.memberships[0])?.departmentId ?? null }, heads) }));
  const rows = plan.filter((x): x is { employeeId: string; reviewerId: string } => !!x.reviewerId);
  const skipped = plan.length - rows.length;
  const opened = await db.$transaction(async (tx) => {
    const r = await tx.reviewCycle.updateMany({ where: { id, status: "DRAFT" }, data: { status: "OPEN", openedAt: new Date() } });
    if (!r.count) return false;
    await tx.performanceReview.createMany({ data: rows.map((x) => ({ cycleId: id, ...x })), skipDuplicates: true });
    await tx.notification.createMany({ data: rows.map((x) => ({ userId: x.employeeId, type: "review.open", title: "Your performance review is open" })) });
    const reviewers = [...new Set(rows.map((x) => x.reviewerId))];
    await tx.notification.createMany({ data: reviewers.map((uid) => ({ userId: uid, type: "review.to_write", title: "You have performance reviews to write" })) });
    await tx.auditEvent.create({ data: { actorUserId: user.id, action: "review.cycle_open", resourceType: "review_cycle", resourceId: id, outcome: "success", metadata: { reviews: rows.length, skipped } } });
    return true;
  }, { timeout: 30_000 });
  if (!opened) back(path, "error", "This cycle is already open or closed.");
  revalidatePath("/reviews"); revalidatePath(path);
  back(path, "ok", `Opened: ${rows.length} reviews.${skipped ? ` ${skipped} people have no possible reviewer (no department head, Management head or HR head) and got none.` : ""}`);
}

export async function closeCycle(formData: FormData) {
  const user = await requireHr();
  const id = g(formData, "id");
  const path = `/reviews/cycles/${encodeURIComponent(id)}`;
  const r = await db.reviewCycle.updateMany({ where: { id, status: "OPEN" }, data: { status: "CLOSED", closedAt: new Date() } });
  if (r.count) await db.auditEvent.create({ data: { actorUserId: user.id, action: "review.cycle_close", resourceType: "review_cycle", resourceId: id, outcome: "success" } });
  revalidatePath(path);
  back(path, r.count ? "ok" : "error", r.count ? "Closed. Reviews are now read-only." : "This cycle is not open.");
}

/** Self review, reviewer draft, share, acknowledge: each checked against lib/reviews.ts and guarded on the review's state. */
export async function actOnReview(formData: FormData) {
  const user = await requireUser();
  const id = g(formData, "id");
  const path = `/reviews/${encodeURIComponent(id)}`;
  const action = g(formData, "action");
  const r = await db.performanceReview.findUnique({ where: { id }, include: { cycle: { select: { status: true } } } });
  if (!r) redirect("/reviews");
  const role = reviewRole(user.id, can(user, "hr.reviews.manage"), r);
  if (!role) redirect("/reviews");
  if (!availableReviewActions(role, r, r.cycle.status).includes(action as never)) back(path, "error", "That is not possible right now.");
  const text = g(formData, "text");
  if (text.length > MAX_REVIEW_TEXT) back(path, "error", `Keep it under ${MAX_REVIEW_TEXT} characters.`);
  let count = 0;
  if (action === "self") {
    const rating = parseRating(g(formData, "rating"));
    if (!text || !rating) back(path, "error", "Write your self review and choose a rating.");
    count = (await db.performanceReview.updateMany({ where: { id, selfSubmittedAt: null }, data: { selfText: text, selfRating: rating, selfSubmittedAt: new Date() } })).count;
    if (count) await db.notification.create({ data: { userId: r.reviewerId, type: "review.self_done", title: "A self review is ready for you" } });
  } else if (action === "manager") {
    const rating = g(formData, "rating") ? parseRating(g(formData, "rating")) : null;
    count = (await db.performanceReview.updateMany({ where: { id, sharedAt: null }, data: { managerText: text || null, managerRating: rating } })).count;
  } else if (action === "share") {
    count = (await db.performanceReview.updateMany({ where: { id, sharedAt: null, managerText: { not: null }, managerRating: { not: null } }, data: { sharedAt: new Date() } })).count;
    if (count) await db.notification.create({ data: { userId: r.employeeId, type: "review.shared", title: "Your performance review was shared with you" } });
  } else if (action === "acknowledge") {
    count = (await db.performanceReview.updateMany({ where: { id, sharedAt: { not: null }, acknowledgedAt: null }, data: { acknowledgedAt: new Date(), employeeComment: text || null } })).count;
  }
  if (!count) back(path, "error", "Someone changed this review meanwhile. Check and try again.");
  await db.auditEvent.create({ data: { actorUserId: user.id, action: `review.${action}`, resourceType: "review", resourceId: id, outcome: "success" } });
  revalidatePath(path); revalidatePath("/reviews");
  back(path, "ok", action === "manager" ? "Draft saved. The person cannot see it until you share it." : "Saved.");
}
