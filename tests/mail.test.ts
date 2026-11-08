import { test } from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import tls from "node:tls";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildMime, dotStuff, encodeHeader, extractAddress, isPermanentFailure, loadSmtpConfig, sendMail, type SmtpConfig,
} from "../lib/mail";

// ---------- a tiny SMTP server that records what it receives ----------

type Received = { from: string; to: string[]; data: string; authed: string | null; tlsUsed: boolean };

type Opts = {
  starttls?: { key: string; cert: string };
  implicitTls?: { key: string; cert: string };
  authMethods?: string[];
  user?: string; pass?: string;
  rejectRcpt?: boolean;
};

function startServer(opts: Opts = {}) {
  const received: Received[] = [];
  const handler = (socket: net.Socket) => {
    let sock: net.Socket | tls.TLSSocket = socket;
    let tlsUsed = !!opts.implicitTls;
    let buf = "";
    let inData = false;
    let data = "";
    let cur: Received = { from: "", to: [], data: "", authed: null, tlsUsed };
    let authStep: "none" | "login-user" | "login-pass" = "none";
    let loginUser = "";
    const send = (s: string) => sock.write(s + "\r\n");
    const caps = () => {
      const lines = ["eakos-test"];
      if (opts.starttls && !tlsUsed) lines.push("STARTTLS");
      if (opts.authMethods) lines.push(`AUTH ${opts.authMethods.join(" ")}`);
      lines.push("8BITMIME");
      return lines.map((l, i) => `250${i === lines.length - 1 ? " " : "-"}${l}`).join("\r\n");
    };
    const onData = (d: Buffer) => {
      buf += d.toString("utf8");
      for (;;) {
        if (inData) {
          const end = buf.indexOf("\r\n.\r\n");
          if (end < 0) return;
          data = buf.slice(0, end);
          buf = buf.slice(end + 5);
          inData = false;
          cur.data = data.replace(/^\.\./gm, ".");
          cur.tlsUsed = tlsUsed;
          received.push(cur);
          cur = { from: "", to: [], data: "", authed: cur.authed, tlsUsed };
          send("250 queued");
          continue;
        }
        const i = buf.indexOf("\r\n");
        if (i < 0) return;
        const line = buf.slice(0, i);
        buf = buf.slice(i + 2);
        if (authStep === "login-user") { loginUser = Buffer.from(line, "base64").toString(); authStep = "login-pass"; send("334 UGFzc3dvcmQ6"); continue; }
        if (authStep === "login-pass") {
          const pass = Buffer.from(line, "base64").toString();
          authStep = "none";
          if (loginUser === opts.user && pass === opts.pass) { cur.authed = loginUser; send("235 ok"); } else send("535 bad credentials");
          continue;
        }
        const up = line.toUpperCase();
        if (up.startsWith("EHLO")) send(caps());
        else if (up === "STARTTLS" && opts.starttls) {
          send("220 go ahead");
          socket.removeListener("data", onData);
          const t = new tls.TLSSocket(socket, { isServer: true, key: opts.starttls.key, cert: opts.starttls.cert });
          sock = t; tlsUsed = true; buf = "";
          t.on("data", onData);
          t.on("error", () => {});
          return;
        } else if (up.startsWith("AUTH PLAIN")) {
          const [, u, p] = Buffer.from(line.slice(11), "base64").toString().split("\0");
          if (u === opts.user && p === opts.pass) { cur.authed = u; send("235 ok"); } else send("535 bad credentials");
        } else if (up === "AUTH LOGIN") { authStep = "login-user"; send("334 VXNlcm5hbWU6"); }
        else if (up.startsWith("MAIL FROM:")) { cur.from = line.slice(10).replace(/[<>]/g, ""); send("250 ok"); }
        else if (up.startsWith("RCPT TO:")) {
          if (opts.rejectRcpt) send("550 no such user");
          else { cur.to.push(line.slice(8).replace(/[<>]/g, "")); send("250 ok"); }
        } else if (up === "DATA") { inData = true; send("354 go"); }
        else if (up === "QUIT") { send("221 bye"); sock.end(); }
        else send("502 unsupported");
      }
    };
    socket.on("error", () => {});
    socket.on("data", onData);
    send("220 eakos-test ESMTP");
  };

  let server: net.Server | tls.Server;
  if (opts.implicitTls) {
    server = tls.createServer({ key: opts.implicitTls.key, cert: opts.implicitTls.cert }, (s) => handler(s));
  } else {
    server = net.createServer(handler);
  }
  return new Promise<{ port: number; received: Received[]; close: () => void }>((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const port = (server.address() as net.AddressInfo).port;
      resolve({ port, received, close: () => server.close() });
    });
  });
}

const base = (port: number, over: Partial<SmtpConfig> = {}): SmtpConfig => ({
  host: "127.0.0.1", port, secure: false, user: null, pass: null, from: "EAK PUSTAK <no-reply@example.com>",
  timeoutMs: 4000, rejectUnauthorized: false, allowInsecureAuth: false, ...over,
});

function selfSigned() {
  const dir = mkdtempSync(join(tmpdir(), "eakos-tls-"));
  try {
    execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", join(dir, "k.pem"), "-out", join(dir, "c.pem"), "-days", "1", "-subj", "/CN=127.0.0.1"], { stdio: "ignore" });
    return { key: readFileSync(join(dir, "k.pem"), "utf8"), cert: readFileSync(join(dir, "c.pem"), "utf8") };
  } catch {
    return null;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Pull the decoded text/html parts back out of a recorded message. */
function decodeParts(raw: string) {
  const parts: Record<string, string> = {};
  const re = /Content-Type: (text\/(?:plain|html)); charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n([\s\S]*?)(?:\r\n--|$)/g;
  for (let m = re.exec(raw); m; m = re.exec(raw)) parts[m[1]] = Buffer.from(m[2].replace(/\s+/g, ""), "base64").toString("utf8");
  return parts;
}

// ---------- configuration ----------

test("config: absent unless host and from are set; port and TLS defaults follow SMTP_SECURE", () => {
  assert.equal(loadSmtpConfig({}), null);
  assert.equal(loadSmtpConfig({ SMTP_HOST: "smtp.x.io" }), null, "from is required");
  const a = loadSmtpConfig({ SMTP_HOST: "smtp.x.io", SMTP_FROM: "a@x.io" })!;
  assert.equal(a.port, 587); assert.equal(a.secure, false); assert.equal(a.user, null); assert.equal(a.pass, null);
  const b = loadSmtpConfig({ SMTP_HOST: "smtp.x.io", SMTP_FROM: "a@x.io", SMTP_SECURE: "true" })!;
  assert.equal(b.port, 465); assert.equal(b.secure, true);
  const c = loadSmtpConfig({ SMTP_HOST: "h", SMTP_FROM: "a@x.io", SMTP_PORT: "2525", SMTP_USER: "u", SMTP_PASS: "p w", SMTP_TLS_REJECT_UNAUTHORIZED: "false" })!;
  assert.equal(c.port, 2525); assert.equal(c.user, "u"); assert.equal(c.pass, "p w"); assert.equal(c.rejectUnauthorized, false);
  assert.equal(loadSmtpConfig({ SMTP_HOST: "h", SMTP_FROM: "a@x.io", SMTP_PORT: "nope" })!.port, 587, "bad port falls back");
});

// ---------- message building ----------

test("addresses: bare and display-name forms, rejects junk and header injection", () => {
  assert.equal(extractAddress("a@b.co"), "a@b.co");
  assert.equal(extractAddress("Team <team@b.co>"), "team@b.co");
  assert.equal(extractAddress("nope"), null);
  assert.equal(extractAddress("a@b.co\r\nBcc: x@y.z"), null);
  assert.throws(() => buildMime({ from: "x@y.io" }, { to: "bad\r\nBcc: z@z.io", subject: "s", text: "t" }));
});

test("subject: ASCII untouched; non-ASCII becomes folded RFC 2047 words under 76 chars", () => {
  assert.equal(encodeHeader("Hello there"), "Hello there");
  const enc = encodeHeader("Réunion urgente — हैलो दुनिया ".repeat(4));
  for (const line of enc.split("\r\n")) assert.ok(line.trim().length <= 76, `line too long: ${line.length}`);
  const decoded = enc.split("\r\n").map((l) => Buffer.from(/=\?UTF-8\?B\?(.*)\?=/.exec(l.trim())![1], "base64").toString("utf8")).join("");
  assert.equal(decoded, "Réunion urgente — हैलो दुनिया ".repeat(4).replace(/[\r\n]+/g, " ").trim());
  assert.ok(!/[\r\n](?![ ])/.test(encodeHeader("a\r\nBcc: evil@x.io")), "CRLF in a subject is flattened");
});

test("mime: multipart/alternative with both parts, correct headers, UTF-8 safe", () => {
  const { raw, messageId } = buildMime(
    { from: "EAK PUSTAK <no-reply@example.com>" },
    { to: "asha@example.com", subject: "Hello", text: "Plain ✓", html: "<p>Rich ✓</p>" },
    { now: new Date("2026-11-07T10:00:00Z"), boundary: "B", messageId: "<id@example.com>" },
  );
  assert.equal(messageId, "<id@example.com>");
  assert.match(raw, /^From: "EAK PUSTAK" <no-reply@example\.com>\r\n/);
  assert.match(raw, /\r\nTo: asha@example\.com\r\n/);
  assert.match(raw, /\r\nDate: Sat, 07 Nov 2026 10:00:00 \+0000\r\n/);
  assert.match(raw, /multipart\/alternative; boundary="B"/);
  assert.match(raw, /Auto-Submitted: auto-generated/);
  const parts = decodeParts(raw);
  assert.equal(parts["text/plain"], "Plain ✓");
  assert.equal(parts["text/html"], "<p>Rich ✓</p>");
  for (const l of raw.split("\r\n")) assert.ok(l.length <= 998);
});

test("dot-stuffing doubles a leading dot on any line and normalises line endings", () => {
  assert.equal(dotStuff("a\n.b\r\n..c\n."), "a\r\n..b\r\n...c\r\n..");
});

test("permanent vs transient failure classification", () => {
  assert.equal(isPermanentFailure(new Error("socket hang up")), false);
});

// ---------- end to end against the fake server ----------

test("sends a plain message (no TLS, no auth) and the server receives sender, recipient and body", async () => {
  const srv = await startServer();
  try {
    const out = await sendMail(base(srv.port), { to: "asha@example.com", subject: "Hi", text: "Hello Asha", html: "<b>Hello Asha</b>" });
    assert.match(out.messageId, /^<[^>]+@example\.com>$/);
    assert.equal(srv.received.length, 1);
    const m = srv.received[0];
    assert.equal(m.from, "no-reply@example.com");
    assert.deepEqual(m.to, ["asha@example.com"]);
    assert.equal(decodeParts(m.data)["text/plain"], "Hello Asha");
    assert.match(m.data, /Subject: Hi\r\n/);
  } finally { srv.close(); }
});

test("a body line that is just '.' arrives intact", async () => {
  const srv = await startServer();
  try {
    await sendMail(base(srv.port), { to: "a@example.com", subject: "dots", text: "one\n.\n..two\nthree" });
    assert.equal(decodeParts(srv.received[0].data)["text/plain"], "one\n.\n..two\nthree");
  } finally { srv.close(); }
});

test("refuses to send the password over an unencrypted connection", async () => {
  const srv = await startServer({ authMethods: ["PLAIN"], user: "u", pass: "p" });
  try {
    await assert.rejects(sendMail(base(srv.port, { user: "u", pass: "p" }), { to: "a@example.com", subject: "s", text: "t" }), /unencrypted/);
    assert.equal(srv.received.length, 0);
  } finally { srv.close(); }
});

test("AUTH PLAIN succeeds when explicitly allowed; wrong password is reported without leaking it", async () => {
  const srv = await startServer({ authMethods: ["PLAIN"], user: "mailer", pass: "s3cret-pass" });
  try {
    await sendMail(base(srv.port, { user: "mailer", pass: "s3cret-pass", allowInsecureAuth: true }), { to: "a@example.com", subject: "s", text: "t" });
    assert.equal(srv.received[0].authed, "mailer");
    const err = await sendMail(base(srv.port, { user: "mailer", pass: "wrong-pass", allowInsecureAuth: true }), { to: "a@example.com", subject: "s", text: "t" }).then(() => null, (e: Error) => e);
    assert.ok(err); assert.match(err.message, /535/); assert.ok(!err.message.includes("wrong-pass"));
    assert.equal(isPermanentFailure(err), false, "bad credentials are fixable by the operator, so mail is retried");
  } finally { srv.close(); }
});

test("AUTH LOGIN is used when PLAIN is not offered", async () => {
  const srv = await startServer({ authMethods: ["LOGIN"], user: "mailer", pass: "pw-12345" });
  try {
    await sendMail(base(srv.port, { user: "mailer", pass: "pw-12345", allowInsecureAuth: true }), { to: "a@example.com", subject: "s", text: "t" });
    assert.equal(srv.received[0].authed, "mailer");
  } finally { srv.close(); }
});

test("a 550 recipient rejection is permanent and nothing is delivered", async () => {
  const srv = await startServer({ rejectRcpt: true });
  try {
    const err = await sendMail(base(srv.port), { to: "ghost@example.com", subject: "s", text: "t" }).then(() => null, (e: Error) => e);
    assert.ok(err); assert.match(err.message, /550/);
    assert.equal(isPermanentFailure(err), true);
    assert.equal(srv.received.length, 0);
  } finally { srv.close(); }
});

test("connection refused is transient and reported plainly", async () => {
  const s = net.createServer(); await new Promise<void>((r) => s.listen(0, "127.0.0.1", () => r()));
  const port = (s.address() as net.AddressInfo).port; await new Promise<void>((r) => s.close(() => r()));
  const err = await sendMail(base(port), { to: "a@example.com", subject: "s", text: "t" }).then(() => null, (e: Error) => e);
  assert.ok(err); assert.match(err.message, /Could not connect/);
  assert.equal(isPermanentFailure(err), false);
});

test("a server that never answers times out instead of hanging", async () => {
  const s = net.createServer(() => { /* accept and say nothing */ });
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", () => r()));
  const port = (s.address() as net.AddressInfo).port;
  try {
    const started = Date.now();
    await assert.rejects(sendMail(base(port, { timeoutMs: 400 }), { to: "a@example.com", subject: "s", text: "t" }), /Timed out/);
    assert.ok(Date.now() - started < 3000);
  } finally { s.close(); }
});

const cert = selfSigned();

test("STARTTLS upgrades the connection before sign-in, then delivers over TLS", { skip: cert ? false : "openssl not available" }, async () => {
  const srv = await startServer({ starttls: cert!, authMethods: ["PLAIN"], user: "mailer", pass: "pw-12345" });
  try {
    // allowInsecureAuth stays false: it only works because the connection was upgraded first.
    await sendMail(base(srv.port, { user: "mailer", pass: "pw-12345" }), { to: "a@example.com", subject: "tls", text: "secure body" });
    assert.equal(srv.received.length, 1);
    assert.equal(srv.received[0].tlsUsed, true);
    assert.equal(srv.received[0].authed, "mailer");
    assert.equal(decodeParts(srv.received[0].data)["text/plain"], "secure body");
  } finally { srv.close(); }
});

test("implicit TLS (port 465 style) delivers", { skip: cert ? false : "openssl not available" }, async () => {
  const srv = await startServer({ implicitTls: cert!, authMethods: ["LOGIN"], user: "mailer", pass: "pw-12345" });
  try {
    await sendMail(base(srv.port, { secure: true, user: "mailer", pass: "pw-12345" }), { to: "a@example.com", subject: "tls", text: "implicit" });
    assert.equal(srv.received[0].tlsUsed, true);
  } finally { srv.close(); }
});

test("a certificate that is not trusted is refused when verification is on", { skip: cert ? false : "openssl not available" }, async () => {
  const srv = await startServer({ implicitTls: cert! });
  try {
    await assert.rejects(sendMail(base(srv.port, { secure: true, rejectUnauthorized: true }), { to: "a@example.com", subject: "s", text: "t" }));
    assert.equal(srv.received.length, 0);
  } finally { srv.close(); }
});
