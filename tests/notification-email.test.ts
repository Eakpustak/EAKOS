import { test } from "node:test";
import assert from "node:assert/strict";
import { notificationKind, notificationPath } from "../lib/notification-link";
import { MAX_EMAIL_ATTEMPTS, isDue, isStaleSending, isTooOld, retryDelayMs, skipReason, statusAfterFailure } from "../lib/mail-policy";
import { absoluteUrl, escapeHtml, firstName, renderNotificationEmail, renderTestEmail } from "../lib/mail-template";

test("notification path and kind come from whichever reference is set", () => {
  assert.equal(notificationPath({ taskId: "t1" }), "/tasks/t1");
  assert.equal(notificationPath({ handoverId: "h1" }), "/handovers/h1");
  assert.equal(notificationPath({ serviceId: "s1" }), "/service-requests/s1");
  assert.equal(notificationPath({ caseId: "c1" }), "/checklists/c1");
  assert.equal(notificationPath({ contentId: "x" }), "/hub/x");
  assert.equal(notificationPath({}), null);
  assert.equal(notificationPath({ taskId: "a/b?c" }), "/tasks/a%2Fb%3Fc", "ids are encoded");
  assert.deepEqual(notificationKind({ leaveId: "l" }), { kind: "leave", label: "Leave" });
  assert.deepEqual(notificationKind({}), { kind: "general", label: "Notification" });
});

test("retry delay doubles from one minute and is capped at an hour", () => {
  assert.equal(retryDelayMs(1), 60_000);
  assert.equal(retryDelayMs(2), 120_000);
  assert.equal(retryDelayMs(4), 480_000);
  assert.equal(retryDelayMs(30), 3_600_000);
  assert.equal(retryDelayMs(0), 60_000);
});

test("a retry is not due until its delay has passed; a first attempt is always due", () => {
  const now = new Date("2026-11-07T10:00:00Z");
  assert.equal(isDue({ emailAttempts: 0, emailAttemptedAt: null }, now), true);
  assert.equal(isDue({ emailAttempts: 1, emailAttemptedAt: new Date("2026-11-07T09:59:30Z") }, now), false);
  assert.equal(isDue({ emailAttempts: 1, emailAttemptedAt: new Date("2026-11-07T09:58:59Z") }, now), true);
  assert.equal(isDue({ emailAttempts: 3, emailAttemptedAt: new Date("2026-11-07T09:57:00Z") }, now), false, "after 3 tries the wait is 4 minutes; only 3 have passed");
  assert.equal(isDue({ emailAttempts: 3, emailAttemptedAt: new Date("2026-11-07T09:55:00Z") }, now), true, "5 minutes have passed");
});

test("failure handling: retry until the limit, permanent failures stop at once", () => {
  assert.equal(statusAfterFailure(1, false), "PENDING");
  assert.equal(statusAfterFailure(MAX_EMAIL_ATTEMPTS - 1, false), "PENDING");
  assert.equal(statusAfterFailure(MAX_EMAIL_ATTEMPTS, false), "FAILED");
  assert.equal(statusAfterFailure(1, true), "FAILED");
});

test("old notifications and stuck sends", () => {
  const now = new Date("2026-11-07T10:00:00Z");
  assert.equal(isTooOld(new Date("2026-11-06T09:59:00Z"), now), true);
  assert.equal(isTooOld(new Date("2026-11-06T10:01:00Z"), now), false);
  assert.equal(isStaleSending(new Date("2026-11-07T09:54:00Z"), now), true);
  assert.equal(isStaleSending(new Date("2026-11-07T09:57:00Z"), now), false);
  assert.equal(isStaleSending(null, now), true);
});

test("skip rules: already read, inactive, opted out, no address; otherwise send", () => {
  const u = { status: "ACTIVE", emailNotifications: true, email: "a@x.io" };
  assert.equal(skipReason({ readAt: null }, u), null);
  assert.equal(skipReason({ readAt: new Date() }, u), "read");
  assert.equal(skipReason({ readAt: null }, { ...u, status: "DEACTIVATED" }), "inactive");
  assert.equal(skipReason({ readAt: null }, { ...u, emailNotifications: false }), "opted_out");
  assert.equal(skipReason({ readAt: null }, { ...u, email: null }), "no_address");
});

test("absolute URLs need an http(s) base; otherwise the email simply has no link", () => {
  assert.equal(absoluteUrl("https://w.example.com/", "/tasks/1"), "https://w.example.com/tasks/1");
  assert.equal(absoluteUrl("https://w.example.com", "tasks/1"), "https://w.example.com/tasks/1");
  assert.equal(absoluteUrl("", "/tasks/1"), null);
  assert.equal(absoluteUrl("javascript:alert(1)", "/x"), null);
  assert.equal(absoluteUrl("https://w.example.com", null), null);
});

test("email for one notification: subject, link, no leaking of item content, acknowledgement reminder", () => {
  const m = renderNotificationEmail({
    name: "Asha Rao",
    items: [{ kindLabel: "Handover", title: "A handover needs your response", url: "https://w.example.com/handovers/h1" }],
    inboxUrl: "https://w.example.com/notifications", settingsUrl: "https://w.example.com/settings",
  });
  assert.equal(m.subject, "[EAK PUSTAK] A handover needs your response");
  assert.match(m.text, /Hi Asha,/);
  assert.match(m.text, /https:\/\/w\.example\.com\/handovers\/h1/);
  assert.match(m.text, /does not count as acknowledging/);
  assert.match(m.html, /href="https:\/\/w\.example\.com\/handovers\/h1"/);
  assert.match(m.html, /Open in workspace/);
  assert.match(m.text, /Stop these emails: https:\/\/w\.example\.com\/settings/);
});

test("email for several notifications is one digest", () => {
  const m = renderNotificationEmail({
    name: "Asha",
    items: [
      { kindLabel: "Task", title: "A task was assigned to you", url: "https://w/tasks/1" },
      { kindLabel: "Leave", title: "A leave request needs your decision", url: "https://w/leave/2" },
      { kindLabel: "Task", title: "New comment on a task", url: null },
    ],
    inboxUrl: "https://w/notifications", settingsUrl: null,
  });
  assert.equal(m.subject, "[EAK PUSTAK] 3 new notifications");
  assert.equal((m.text.match(/^- /gm) ?? []).length, 3);
  assert.match(m.text, /All notifications: https:\/\/w\/notifications/);
  assert.ok(!m.text.includes("Stop these emails"));
  assert.equal((m.html.match(/Open in workspace/g) ?? []).length, 2, "an item without a link gets no button");
});

test("HTML is escaped everywhere user-controlled text appears", () => {
  const m = renderNotificationEmail({
    name: `<img src=x onerror=alert(1)> Bob`, items: [{ kindLabel: "T<b>", title: `"><script>alert(1)</script>`, url: `https://w/x?a=1&b="2"` }],
    inboxUrl: null, settingsUrl: null,
  });
  assert.ok(!m.html.includes("<script>"));
  assert.ok(!m.html.includes("<img src=x"));
  assert.match(m.html, /&lt;script&gt;/);
  assert.match(m.html, /href="https:\/\/w\/x\?a=1&amp;b=&quot;2&quot;"/);
  assert.equal(escapeHtml(`&<>"'`), "&amp;&lt;&gt;&quot;&#39;");
  assert.equal(firstName("  "), "there");
});

test("test email names itself and carries no link", () => {
  const m = renderTestEmail({ name: "Admin User", settingsUrl: null });
  assert.equal(m.subject, "[EAK PUSTAK] Test email");
  assert.match(m.text, /SMTP is working/);
  assert.ok(!/https?:\/\//.test(m.text));
});
