import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { approvalItems, followUpItems, handoverItems, incidentItems, myWork, overdueInvoiceItems, quoteItems, sortMyWork, taskItems } from "../lib/my-work";

const TODAY = "2026-11-11";
const d = (s: string) => new Date(`${s}T00:00:00Z`);

test("handovers: a pending one is mine only as receiver, a clarification only as sender; an old pending one is overdue", () => {
  const rows = [
    { id: "a", title: "A", status: "PENDING", sentAt: d("2026-11-05"), senderId: "s", receiverId: "me" },
    { id: "b", title: "B", status: "PENDING", sentAt: d("2026-11-11"), senderId: "s", receiverId: "me" },
    { id: "c", title: "C", status: "PENDING", sentAt: d("2026-11-05"), senderId: "me", receiverId: "r" },
    { id: "d", title: "D", status: "CLARIFICATION_REQUESTED", sentAt: d("2026-11-10"), senderId: "me", receiverId: "r" },
    { id: "e", title: "E", status: "CLARIFICATION_REQUESTED", sentAt: d("2026-11-10"), senderId: "s", receiverId: "me" },
    { id: "f", title: "F", status: "ACCEPTED", sentAt: d("2026-11-10"), senderId: "me", receiverId: "me" },
  ];
  const items = handoverItems(rows, "me", d("2026-11-10"));
  assert.deepEqual(items.map((i) => [i.key, i.overdue]), [["ho-a", true], ["ho-b", false], ["ho-d", false]]);
  assert.equal(items[0].href, "/handovers/a");
});

test("follow-ups: only overdue and due today, linking to the deal; upcoming, none and closed are left out", () => {
  const l = (id: string, stage: string, n: string | null) => ({ id, organizationName: id, stage, nextFollowUpAt: n ? d(n) : null, lastActivityAt: d("2026-11-01") });
  const items = followUpItems([l("o", "NEW", "2026-11-09"), l("t", "QUALIFIED", TODAY), l("u", "NEW", "2026-11-20"), l("n", "NEW", null), l("w", "WON", "2026-11-01")], TODAY);
  assert.deepEqual(items.map((i) => [i.key, i.overdue, i.href]), [["fu-o", true, "/deals/o"], ["fu-t", false, "/deals/t"]]);
});

test("tasks: only open ones; overdue by date", () => {
  const t = (id: string, status: string, due: string | null) => ({ id, title: id, status, dueAt: due ? d(due) : null, updatedAt: d("2026-11-01") });
  const items = taskItems([t("a", "TODO", "2026-11-10"), t("b", "DONE", "2026-11-01"), t("c", "BLOCKED", null), t("d", "CANCELLED", null)], TODAY);
  assert.deepEqual(items.map((i) => [i.key, i.overdue, i.detail]), [["tk-a", true, "To do"], ["tk-c", false, "Blocked"]]);
});

test("approvals: one item per non-empty queue", () => {
  const q = [{ key: "leave" as const, label: "Leave to decide", href: "/leave?view=review" }, { key: "expense-pay" as const, label: "Expenses to pay", href: "/expenses?view=pay" }];
  const items = approvalItems(q, [3, 0], new Date());
  assert.deepEqual(items.map((i) => [i.title, i.href]), [["3 leave to decide", "/leave?view=review"]]);
});

test("quotes: only SENT ones expiring within 7 days or already expired; invoices: only issued and past due", () => {
  const q = (id: string, status: string, v: string) => ({ id, number: id, status, validUntil: d(v), clientName: "C" });
  assert.deepEqual(quoteItems([q("a", "SENT", "2026-11-10"), q("b", "SENT", "2026-11-18"), q("c", "SENT", "2026-11-19"), q("d", "DRAFT", "2026-11-12")], TODAY).map((i) => [i.key, i.overdue]), [["qt-a", true], ["qt-b", false]]);
  const v = (id: string, status: string, due: string) => ({ id, number: id, status, dueDate: d(due), clientName: "C" });
  assert.deepEqual(overdueInvoiceItems([v("a", "SENT", "2026-11-10"), v("b", "PAID", "2026-11-01"), v("c", "SENT", TODAY), v("d", "PARTIALLY_PAID", "2026-10-01"), v("e", "DRAFT", "2026-10-01")], TODAY).map((i) => i.key), ["iv-a", "iv-d"]);
});

test("sort: overdue first (oldest due first), then due today, then newest", () => {
  const base = { kind: "task" as const, title: "", detail: "", href: "/" };
  const items = [
    { ...base, key: "new", dueAt: null, overdue: false, at: d("2026-11-10") },
    { ...base, key: "old", dueAt: null, overdue: false, at: d("2026-11-01") },
    { ...base, key: "today", dueAt: TODAY, overdue: false, at: d("2026-11-01") },
    { ...base, key: "late2", dueAt: "2026-11-09", overdue: true, at: d("2026-11-01") },
    { ...base, key: "late1", dueAt: "2026-11-05", overdue: true, at: d("2026-11-01") },
  ];
  assert.deepEqual(sortMyWork(items, TODAY).map((i) => i.key), ["late1", "late2", "today", "new", "old"]);
  assert.deepEqual(sortMyWork([...items].reverse(), TODAY).map((i) => i.key), ["late1", "late2", "today", "new", "old"], "input order never matters");
});

test("myWork merges, drops duplicate keys and does not mutate its inputs", () => {
  const i = incidentItems([{ id: "1", title: "Down", severity: "HIGH", createdAt: d("2026-11-10") }]);
  const out = myWork([i, i], TODAY);
  assert.equal(out.length, 1);
  assert.equal(i.length, 1);
  assert.equal(out[0].href, "/incidents/1");
});

test("ids are URL-encoded in links", () => {
  const items = taskItems([{ id: "a/b", title: "x", status: "TODO", dueAt: null, updatedAt: d("2026-11-01") }], TODAY);
  assert.equal(items[0].href, "/tasks/a%2Fb");
});

test("pure module imports no database, session, framework or clock; the server module is read-only and personal sources use the viewer's id", () => {
  const pure = readFileSync("lib/my-work.ts", "utf8");
  for (const bad of ["./db", "next/", "@prisma/client", "Date.now", "new Date(", "./auth", "./permissions"]) assert.ok(!pure.includes(bad), bad);
  const srv = readFileSync("lib/my-work-server.ts", "utf8");
  assert.doesNotMatch(srv, /\.(create|update|updateMany|delete|upsert)\(/);
  assert.match(srv, /receiverId: viewer\.id, status: "PENDING"/);
  assert.match(srv, /senderId: viewer\.id, status: "CLARIFICATION_REQUESTED"/);
  assert.match(srv, /assigneeId: viewer\.id/);
  assert.match(srv, /visibleTaskWhere\(viewer\)/);
  assert.match(srv, /visibleLeadWhere\(viewer\)/);
  assert.match(srv, /finance \? part\("quotations"/);
  assert.match(srv, /finance \? part\("invoices"/);
  assert.match(srv, /canViewAssets\(viewer\) \? part\("incidents"/);
  assert.match(srv, /failed\.push\(name\)/, "one failing source does not blank the list");
});
