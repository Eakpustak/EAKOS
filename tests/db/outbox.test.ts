import "./setup";
import { makePerson } from "./setup";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import { db } from "../../lib/db";
import { flushNotificationEmails } from "../../lib/notification-email";
import type { SmtpConfig } from "../../lib/mail";

after(() => db.$disconnect());

/** A minimal SMTP server that counts the messages it accepts per recipient. */
async function smtp() {
  const got: string[] = [];
  const server = net.createServer((s) => {
    let data = false, to = "", buf = "";
    s.on("error", () => {});
    s.write("220 test\r\n");
    s.on("data", (d) => {
      buf += d.toString("latin1");
      let i: number;
      while ((i = buf.indexOf("\r\n")) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 2);
        if (data) { if (line === ".") { data = false; got.push(to); s.write("250 ok\r\n"); } continue; }
        if (/^RCPT TO:/i.test(line)) to = line.replace(/^.*<|>.*$/g, "");
        if (/^DATA/i.test(line)) { data = true; s.write("354 go\r\n"); }
        else if (/^QUIT/i.test(line)) { s.write("221 bye\r\n"); s.end(); }
        else s.write("250 ok\r\n");
      }
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  return { got, port: (server.address() as net.AddressInfo).port, close: () => server.close() };
}
const cfg = (port: number): SmtpConfig => ({ host: "127.0.0.1", port, secure: false, user: null, pass: null, from: "EAKOS <no-reply@example.test>", timeoutMs: 5000, rejectUnauthorized: true, allowInsecureAuth: false });
const note = (userId: string, extra = {}) => db.notification.create({ data: { userId, type: "task.assigned", title: "A task was assigned to you", ...extra } });

test("two mail workers at once: each notification is sent once", async () => {
  const p = await makePerson();
  const n = await note(p.id);
  const s = await smtp();
  try {
    await Promise.all([flushNotificationEmails(new Date(), cfg(s.port)), flushNotificationEmails(new Date(), cfg(s.port))]);
    assert.equal(s.got.filter((t) => t === p.email).length, 1);
    const row = await db.notification.findUniqueOrThrow({ where: { id: n.id } });
    assert.equal(row.emailStatus, "SENT");
    assert.equal(row.emailAttempts, 1);
  } finally { s.close(); }
});

test("a claim abandoned by a crash is released and sent", async () => {
  const p = await makePerson();
  const n = await note(p.id, { emailStatus: "SENDING", emailAttemptedAt: new Date(Date.now() - 60 * 60_000), emailAttempts: 1 });
  const s = await smtp();
  try {
    await flushNotificationEmails(new Date(), cfg(s.port));
    assert.equal((await db.notification.findUniqueOrThrow({ where: { id: n.id } })).emailStatus, "SENT");
  } finally { s.close(); }
});

test("an unreachable mail server keeps the notification for a retry", async () => {
  const p = await makePerson();
  const n = await note(p.id);
  const s = await smtp(); s.close();
  await flushNotificationEmails(new Date(), cfg(s.port));
  const row = await db.notification.findUniqueOrThrow({ where: { id: n.id } });
  assert.equal(row.emailStatus, "PENDING");
  assert.equal(row.emailAttempts, 1);
  assert.ok(row.emailError);
});
