import "./setup";
import { makeDepartment, makePerson } from "./setup";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { db } from "../../lib/db";

after(() => db.$disconnect());

test("every migration in the repository is applied, none failed", async () => {
  const rows = await db.$queryRaw<{ migration_name: string }[]>`SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`;
  const inRepo = readdirSync("prisma/migrations").filter((d) => /^\d{14}_/.test(d)).sort();
  assert.deepEqual(rows.map((r) => r.migration_name).sort(), inRepo);
});

test("only one extension can wait per leave; a decided one makes room for the next", async () => {
  const d = await makeDepartment();
  const p = await makePerson({ departmentId: d.id });
  const day = (s: string) => new Date(`${s}T00:00:00.000Z`);
  const leave = await db.leaveRequest.create({ data: { requesterId: p.id, leaveType: "Casual", startDate: day("2027-01-04"), endDate: day("2027-01-05"), status: "APPROVED", approverDepartmentId: d.id } });
  const ask = () => db.leaveChange.create({ data: { leaveId: leave.id, kind: "EXTEND", fromEnd: day("2027-01-05"), toEnd: day("2027-01-06"), status: "PENDING", requestedById: p.id, reason: "More days" } });
  const r = await Promise.allSettled([ask(), ask()]);
  assert.equal(r.filter((x) => x.status === "fulfilled").length, 1);
  // Closing one always needs a note (CHECK LeaveChange_reject_chk). "Withdraw extension" once failed on this in production.
  const close = (decisionNote: string | null) => db.leaveChange.updateMany({ where: { leaveId: leave.id }, data: { status: "REJECTED", decidedById: p.id, decidedAt: new Date(), decisionNote } });
  await assert.rejects(close(null), /LeaveChange_reject_chk/);
  await close("Withdrawn by the requester.");
  await ask();
});

test("a guarded update lets exactly one of two simultaneous decisions through", async () => {
  const d = await makeDepartment();
  const p = await makePerson({ departmentId: d.id });
  const leave = await db.leaveRequest.create({ data: { requesterId: p.id, leaveType: "Casual", startDate: new Date(), endDate: new Date(), approverDepartmentId: d.id } });
  const decide = (status: "APPROVED" | "REJECTED") => db.leaveRequest.updateMany({ where: { id: leave.id, status: "PENDING" }, data: { status } });
  const [a, b] = await Promise.all([decide("APPROVED"), decide("REJECTED")]);
  assert.equal(a.count + b.count, 1);
});
