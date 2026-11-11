import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  OFFBOARD_LEAD_TEXT, decideProjectOwnerChange, decideReceiverChange, openRecordRows, ownerChangedText, reassignRecipients, receiverChangedText, shouldTellNewPerson,
} from "../lib/reassign";

const read = (p: string) => readFileSync(p, "utf8");
const member = (id: string, dept = "tech") => ({ id, memberships: [{ departmentId: dept, type: "MEMBER" }] });
const head = (id: string, dept = "tech") => ({ id, memberships: [{ departmentId: dept, type: "HEAD" }] });
const cand = (id: string, over: Partial<{ status: string; departmentIds: string[] }> = {}) => ({ id, status: "ACTIVE", departmentIds: ["tech"], ...over });
const ho = (over = {}) => ({ status: "PENDING", senderId: "sales", receiverId: "rcv", toDepartmentId: "tech", ...over });
const pj = (over = {}) => ({ ownerId: "own", createdById: "own", departmentId: "tech", status: "ACTIVE", members: [], ...over });

test("receiver: the current receiver or a head of the receiving department, nobody else", () => {
  assert.deepEqual(decideReceiverChange(member("rcv"), ho(), cand("new")), { ok: true, from: "rcv", to: "new" });
  assert.deepEqual(decideReceiverChange(head("boss"), ho(), cand("new")), { ok: true, from: "rcv", to: "new" });
  for (const v of [member("sales", "sales"), head("salesHead", "sales"), member("colleague"), head("otherHead", "ops")]) {
    const r = decideReceiverChange(v, ho(), cand("new"));
    assert.equal(r.ok, false, v.id);
    assert.equal(r.ok ? null : r.code, "FORBIDDEN", v.id);
  }
});

test("receiver: only while PENDING", () => {
  for (const s of ["CLARIFICATION_REQUESTED", "ACCEPTED", "REJECTED", "COMPLETED", "CANCELLED"]) {
    const r = decideReceiverChange(head("boss"), ho({ status: s }), cand("new"));
    assert.equal(r.ok ? null : r.code, "STATE", s);
  }
});

test("receiver: the new person is active, in the receiving department, not the sender and not already the receiver", () => {
  const code = (c: ReturnType<typeof cand> | null) => { const r = decideReceiverChange(head("boss"), ho(), c); return r.ok ? null : r.code; };
  assert.equal(code(null), "CANDIDATE");
  assert.equal(code(cand("new", { status: "DEACTIVATED" })), "CANDIDATE");
  assert.equal(code(cand("new", { departmentIds: ["ops"] })), "CANDIDATE");
  assert.equal(code(cand("new", { departmentIds: [] })), "CANDIDATE");
  assert.equal(code(cand("sales")), "CANDIDATE", "sender cannot be receiver");
  assert.equal(code(cand("rcv")), "ALREADY");
});

test("project owner: the owner or a head of the project's department, while live", () => {
  assert.deepEqual(decideProjectOwnerChange(member("own"), pj(), cand("new")), { ok: true, from: "own", to: "new" });
  assert.deepEqual(decideProjectOwnerChange(head("boss"), pj(), cand("new")), { ok: true, from: "own", to: "new" });
  for (const v of [member("other"), member("sales", "sales"), head("salesHead", "sales"), head("opsHead", "ops")]) {
    const r = decideProjectOwnerChange(v, pj(), cand("new"));
    assert.equal(r.ok ? null : r.code, "FORBIDDEN", v.id);
  }
  for (const s of ["PLANNING", "ACTIVE", "ON_HOLD", "MAINTENANCE"]) assert.equal(decideProjectOwnerChange(head("boss"), pj({ status: s }), cand("new")).ok, true, s);
  for (const s of ["COMPLETED", "CANCELLED"]) {
    const r = decideProjectOwnerChange(head("boss"), pj({ status: s }), cand("new"));
    assert.equal(r.ok ? null : r.code, "STATE", s);
  }
});

test("project owner: the new person is active, in the project's department and not already the owner", () => {
  const code = (c: ReturnType<typeof cand> | null) => { const r = decideProjectOwnerChange(head("boss"), pj(), c); return r.ok ? null : r.code; };
  assert.equal(code(null), "CANDIDATE");
  assert.equal(code(cand("new", { status: "DEACTIVATED" })), "CANDIDATE");
  assert.equal(code(cand("new", { departmentIds: ["sales"] })), "CANDIDATE");
  assert.equal(code(cand("own")), "ALREADY");
});

test("history lines name both people; notices go to the new person and the old one, never the actor twice", () => {
  assert.equal(ownerChangedText("Asha", "Ravi"), "Owner changed from Asha to Ravi.");
  assert.match(receiverChangedText("Asha", "Ravi"), /^Receiver changed from Asha to Ravi\./);
  assert.match(OFFBOARD_LEAD_TEXT, /left the company/);
  assert.deepEqual(reassignRecipients("boss", "old", "new"), { to: "new", from: "old" });
  assert.deepEqual(reassignRecipients("old", "old", "new"), { to: "new", from: null }, "the old owner did it themselves");
  assert.equal(shouldTellNewPerson("boss", "new"), true);
  assert.equal(shouldTellNewPerson("boss", "boss"), false);
});

test("offboarding list: references only, capped, with the overflow counted", () => {
  const deals = Array.from({ length: 8 }, (_, i) => ({ ref: `D-00000${i}`, stageLabel: "Qualified" }));
  const handovers = [{ ref: "H-1", departmentName: "Technology", waiting: "3d" }, { ref: "H-2", departmentName: "Technology", waiting: "1h" }];
  const projects = [{ ref: "P-1", departmentName: "Technology", statusLabel: "Active" }, { ref: "P-2", departmentName: "Operations", statusLabel: "On hold" }];
  const { rows, more } = openRecordRows(deals, handovers, projects, 10);
  assert.equal(rows.length, 10);
  assert.equal(more, 2);
  assert.deepEqual(rows[8], { kind: "handover", ref: "H-1", detail: "Technology, waiting 3d" });
  assert.deepEqual(openRecordRows([], [], [], 10), { rows: [], more: 0 });
  assert.deepEqual(Object.keys(rows[0]).sort(), ["detail", "kind", "ref"], "no title, client or amount fields");
});

test("wiring: both actions use the rule, write guarded, log history, audit, and keep the reason out of notices", () => {
  const ho = read("app/handovers/actions.ts");
  const hBlock = ho.slice(ho.indexOf("export async function reassignReceiver"));
  assert.match(hBlock, /decideReceiverChange\(user, h,/);
  assert.match(hBlock, /updateMany\(\{ where: \{ id: h\.id, status: "PENDING", receiverId: h\.receiverId \}, data: \{ receiverId: ok\.to, sentAt: now \}/);
  assert.match(hBlock, /type: "receiver_changed"/);
  assert.match(hBlock, /if \(ok\.from !== user\.id\) await tx\.notification\.create/);
  assert.match(hBlock, /action: "handover\.reassign"/);

  const pr = read("app/projects/actions.ts");
  const pBlock = pr.slice(pr.indexOf("export async function reassignProjectOwner"), pr.indexOf("// ---- members"));
  assert.match(pBlock, /loadManageable\(id\)/);
  assert.match(pBlock, /decideProjectOwnerChange\(user, project,/);
  assert.match(pBlock, /updateMany\(\{ where: \{ id: project\.id, ownerId: ok\.from, status: project\.status \}/);
  assert.match(pBlock, /type: "owner_changed"/);
  assert.match(pBlock, /if \(ok\.from !== user\.id\) await tx\.notification\.create/);
  assert.match(pBlock, /action: "project\.reassign"/);

  const pure = read("lib/reassign.ts");
  for (const bad of ["./db", "next/", "@prisma/client", "Date.now", "new Date(", "./auth"]) assert.ok(!pure.includes(bad), bad);
});

test("offboarding: moved deals, projects and handovers leave history and tell the new person; the list shows no names", () => {
  const a = read("app/admin/users/actions.ts");
  const off = a.slice(a.indexOf("export async function offboardPerson"), a.indexOf("export async function reactivatePerson"));
  assert.match(off, /leadInteraction\.create\(\{ data: \{ leadId: l\.id, actorId: admin\.id, type: "OWNER", summary: OFFBOARD_LEAD_TEXT \}/);
  assert.match(off, /type: "lead\.assigned"/);
  assert.match(off, /type: "project\.assigned"/);
  assert.match(off, /type: "handover\.received"/);
  assert.match(off, /h\.status === "PENDING" \? \{ sentAt: now \}/);
  assert.equal((off.match(/shouldTellNewPerson\(admin\.id, to\)/g) ?? []).length, 3);
  const s = read("lib/offboarding-server.ts");
  const rec = s.slice(s.indexOf("export async function loadOpenRecords"));
  assert.doesNotMatch(rec, /organizationName|title:|name: true \}[\s\S]{0,0}client/);
  assert.doesNotMatch(rec, /\.(create|update|updateMany|delete|upsert)\(/);
});
