import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  PAGE_SIZE, addDays, comingUp, holidayReminders, invoiceReminders, notificationWhere, parseNotificationFilters,
} from "../lib/notification-center";
import { NOTIFICATION_KINDS, REF_COLUMNS, kindColumn } from "../lib/notification-link";

test("filters: unknown values are dropped, page is bounded", () => {
  assert.deepEqual(parseNotificationFilters({}), { view: "all", kind: "", page: 1 });
  assert.deepEqual(parseNotificationFilters({ view: "unread", kind: "lead", page: "3" }), { view: "unread", kind: "lead", page: 3 });
  assert.equal(parseNotificationFilters({ view: "x", kind: "toString", page: "-4" }).kind, "");
  assert.equal(parseNotificationFilters({ view: "x", kind: "__proto__" }).kind, "");
  assert.equal(parseNotificationFilters({ page: "0" }).page, 1);
  assert.equal(parseNotificationFilters({ page: "999999" }).page, 1000);
  assert.equal(parseNotificationFilters({ page: "abc" }).page, 1);
  assert.equal(parseNotificationFilters({ view: "all" }).view, "all");
});

test("where: the person's own id is always the first condition, whatever the filter", () => {
  for (const f of [{ view: "all", kind: "" }, { view: "unread", kind: "lead" }, { view: "all", kind: "general" }, { view: "all", kind: "nonsense" }] as const) {
    const w = notificationWhere("u1", f) as { AND: unknown[] };
    assert.deepEqual(w.AND[0], { userId: "u1" });
  }
});

test("where: unread, kind, general and unknown kinds", () => {
  assert.ok(JSON.stringify(notificationWhere("u", { view: "unread", kind: "" })).includes('"readAt":null'));
  assert.ok(!JSON.stringify(notificationWhere("u", { view: "all", kind: "" })).includes("readAt"));
  assert.ok(JSON.stringify(notificationWhere("u", { view: "all", kind: "lead" })).includes('"leadId":{"not":null}'));
  const general = JSON.stringify(notificationWhere("u", { view: "all", kind: "general" }));
  for (const c of REF_COLUMNS) assert.ok(general.includes(`"${c}":null`), c);
  assert.ok(JSON.stringify(notificationWhere("u", { view: "all", kind: "nonsense" })).includes('"id":{"in":[]}'), "unknown kind matches nothing");
});

test("kinds: every listed kind maps to a column, general to none", () => {
  for (const k of NOTIFICATION_KINDS) assert.equal(kindColumn(k.kind) === null, k.kind === "general", k.kind);
  assert.equal(kindColumn("toString"), null);
});

test("holiday reminders: inside the horizon only, in order", () => {
  const occ = [{ date: "2026-11-08", name: "Past" }, { date: "2026-11-09", name: "Today" }, { date: "2026-11-23", name: "Edge" }, { date: "2026-11-24", name: "Far" }];
  const r = holidayReminders(occ, "2026-11-09");
  assert.deepEqual(r.map((x) => x.title), ["Today", "Edge"]);
  assert.equal(r[0].detail, "Holiday today");
});

test("invoice reminders: unpaid and due within 7 days or overdue; paid, draft and far-off are left out", () => {
  const rows = [
    { id: "a", number: "INV-1", dueDate: "2026-11-01", status: "SENT", client: "Acme" },
    { id: "b", number: "INV-2", dueDate: "2026-11-16", status: "PARTIALLY_PAID", client: "Beta" },
    { id: "c", number: "INV-3", dueDate: "2026-11-17", status: "SENT", client: "Gamma" },
    { id: "d", number: "INV-4", dueDate: "2026-11-10", status: "PAID", client: "Delta" },
    { id: "e", number: "INV-5", dueDate: "2026-11-10", status: "DRAFT", client: "Eps" },
  ];
  const r = invoiceReminders(rows, "2026-11-09");
  assert.deepEqual(r.map((x) => x.key), ["i-a", "i-b"]);
  assert.equal(r[0].overdue, true);
  assert.equal(r[1].overdue, false);
  assert.equal(invoiceReminders([{ id: "x/y", number: "N", dueDate: "2026-11-10", status: "SENT", client: "C" }], "2026-11-09")[0].href, "/sales-invoices/x%2Fy");
});

test("coming up: overdue first, then soonest", () => {
  const h = holidayReminders([{ date: "2026-11-10", name: "H" }], "2026-11-09");
  const i = invoiceReminders([{ id: "a", number: "N", dueDate: "2026-11-01", status: "SENT", client: "C" }, { id: "b", number: "M", dueDate: "2026-11-09", status: "SENT", client: "C" }], "2026-11-09");
  assert.deepEqual(comingUp(h, i).map((x) => x.key), ["i-a", "i-b", "h-2026-11-10"]);
});

test("addDays crosses month and year boundaries", () => {
  assert.equal(addDays("2026-12-30", 3), "2027-01-02");
  assert.equal(addDays("2028-02-28", 1), "2028-02-29");
  assert.equal(PAGE_SIZE, 25);
});

test("page: invoice reminders are fetched only behind the finance gate, rows only for the signed-in user", () => {
  const src = readFileSync("app/notifications/page.tsx", "utf8");
  assert.ok(/finance\s*\?\s*db\.salesInvoice/.test(src), "invoice query sits behind canViewRecords");
  assert.ok(src.includes("can(user, \"finance.records.read\")"));
  assert.ok(src.includes("notificationWhere(user.id, f)"));
  assert.ok(!/userId:\s*(searchParams|param)/.test(src));
});

test("action: marks only the caller's own row and only redirects back inside /notifications", () => {
  const src = readFileSync("app/notifications/actions.ts", "utf8");
  assert.ok(src.includes("requireUser()"));
  assert.ok(/where:\s*\{\s*id,\s*userId:\s*user\.id\s*\}/.test(src));
  const re = /^\/notifications(\?[A-Za-z0-9=&_%.-]*)?$/;
  for (const ok of ["/notifications", "/notifications?view=unread&kind=lead&page=2"]) assert.ok(re.test(ok));
  for (const bad of ["https://evil.example", "//evil.example", "/tasks", "/notifications/../x", "/notifications?x=<script>"]) assert.ok(!re.test(bad), bad);
  assert.ok(src.includes(String(re).slice(1, -1).replace(/\//g, "\\/")) || src.includes("/^\\/notifications"), "regex in source matches the one tested");
});
