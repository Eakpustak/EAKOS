import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  DEFAULT_REMINDERS, STAGE_LABEL, currentStage, internalDue, isRemindable, manualStage, parseReminderForm, parseReminderSettings, renderReminderEmail,
} from "../lib/invoice-reminders";
import { notificationPath, notificationKind } from "../lib/notification-link";

const S = { clientEmails: true, daysBefore: 3, repeatDays: 7, maxOverdue: 3 };

test("stages: before, due, overdue every repeatDays, then nothing", () => {
  const due = "2027-01-10";
  assert.equal(currentStage(due, "2027-01-06", S), null, "4 days before: too early");
  assert.equal(currentStage(due, "2027-01-07", S), "before");
  assert.equal(currentStage(due, "2027-01-09", S), "before", "same stage, so the unique key stops a second email");
  assert.equal(currentStage(due, "2027-01-10", S), "due");
  assert.equal(currentStage(due, "2027-01-11", S), "overdue-1");
  assert.equal(currentStage(due, "2027-01-17", S), "overdue-1");
  assert.equal(currentStage(due, "2027-01-18", S), "overdue-2");
  assert.equal(currentStage(due, "2027-01-31", S), "overdue-3");
  assert.equal(currentStage(due, "2027-02-01", S), null, "after the 3rd overdue reminder: stop");
  assert.equal(currentStage(due, "2027-01-08", { ...S, daysBefore: 0 }), null);
  assert.equal(currentStage(due, "2027-01-11", { ...S, maxOverdue: 0 }), null);
  assert.equal(currentStage("2027-02-27", "2027-03-01", S), "overdue-1", "month boundaries in UTC days");
});

test("who is reminded", () => {
  assert.equal(isRemindable({ status: "SENT", totalMinor: 1000, paidMinor: 0 }), true);
  assert.equal(isRemindable({ status: "PARTIALLY_PAID", totalMinor: 1000, paidMinor: 400 }), true);
  for (const status of ["DRAFT", "PAID", "CANCELLED"]) assert.equal(isRemindable({ status, totalMinor: 1000, paidMinor: 0 }), false, status);
  assert.equal(isRemindable({ status: "SENT", totalMinor: 1000, paidMinor: 1000 }), false);
  assert.equal(internalDue("2027-01-10", "2027-01-10"), false);
  assert.equal(internalDue("2027-01-10", "2027-01-11"), true);
});

test("settings: defaults off, bad stored values fall back, form limits", () => {
  assert.deepEqual(parseReminderSettings(null), DEFAULT_REMINDERS);
  assert.equal(DEFAULT_REMINDERS.clientEmails, false, "client emails start off");
  assert.deepEqual(parseReminderSettings("{not json"), DEFAULT_REMINDERS);
  assert.deepEqual(parseReminderSettings(JSON.stringify({ clientEmails: "yes", daysBefore: 99, repeatDays: 2.5, maxOverdue: 5 })), { ...DEFAULT_REMINDERS, maxOverdue: 5 });
  const ok = parseReminderForm({ clientEmails: "on", daysBefore: "0", repeatDays: "14", maxOverdue: "2" });
  assert.deepEqual(ok, { ok: true, value: { clientEmails: true, daysBefore: 0, repeatDays: 14, maxOverdue: 2 } });
  assert.equal(parseReminderForm({ daysBefore: "3", repeatDays: "0", maxOverdue: "2" }).ok, false);
  assert.equal(parseReminderForm({ daysBefore: "-1", repeatDays: "7", maxOverdue: "2" }).ok, false);
  assert.equal(parseReminderForm({ daysBefore: "3", repeatDays: "7", maxOverdue: "2" }).ok && true, true);
});

test("email text by stage; payment details and contact when present", () => {
  const base = { company: "Eak", clientName: "Acme", number: "INV-1", outstanding: "₹1,000.00", dueDate: "10 Jan 2027", paymentInfo: "UPI eak@bank", contact: "pay@eak.in" };
  const before = renderReminderEmail({ ...base, stage: "before" });
  assert.match(before.subject, /is due on 10 Jan 2027/);
  assert.doesNotMatch(before.text, /already paid/);
  assert.match(before.text, /How to pay:\nUPI eak@bank/);
  assert.match(renderReminderEmail({ ...base, stage: "due" }).subject, /due today/);
  const late = renderReminderEmail({ ...base, stage: "overdue-2", paymentInfo: null, contact: null });
  assert.match(late.subject, /payment reminder/);
  assert.match(late.text, /already paid/);
  assert.doesNotMatch(late.text, /How to pay|Questions/);
  assert.doesNotMatch(late.text, /\n\n\n/);
  assert.equal(STAGE_LABEL("overdue-2"), "Overdue reminder 2");
  assert.equal(STAGE_LABEL(manualStage("2027-01-12")), "Sent by hand");
});

test("overdue notice links to the invoice", () => {
  assert.equal(notificationPath({ salesInvoiceId: "inv1" }), "/sales-invoices/inv1");
  assert.equal(notificationKind({ salesInvoiceId: "inv1" }).label, "Sales invoice");
});

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
test("wiring: claim before send, one stage per invoice, job registered, Finance-only actions", () => {
  const srv = read("lib/invoice-reminders-server.ts");
  assert.ok(srv.indexOf("invoiceReminder.create") < srv.indexOf("sendMail("), "the row is claimed before the email goes out");
  assert.match(srv, /title: "An invoice is overdue"/, "generic title: no client or amount in the notification");
  assert.match(read("prisma/schema.prisma"), /@@unique\(\[invoiceId, stage, channel\]\)/);
  assert.match(read("lib/housekeeping-worker.ts"), /runInvoiceReminders/);
  const act = read("app/sales-invoices/actions.ts");
  for (const fn of ["sendInvoiceReminder", "saveReminderSettings"]) {
    const body = act.slice(act.indexOf(`export async function ${fn}`));
    assert.match(body.slice(0, 200), /requireManager\(\)/, fn);
  }
  assert.match(read("prisma/migrations/20270101000001_invoice_reminders/migration.sql"), /InvoiceReminder_invoiceId_stage_channel_key/);
});
