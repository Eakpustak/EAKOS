import net from "node:net";
import tls from "node:tls";
import { randomUUID } from "node:crypto";

/**
 * Minimal SMTP client (RFC 5321) with no third-party dependency.
 * Supports implicit TLS (port 465), STARTTLS (port 587), AUTH PLAIN / LOGIN, UTF-8 subjects and
 * bodies, and multipart/alternative (plain text + HTML). One message per connection: notification
 * volume is low, and a fresh connection per send keeps failure handling simple.
 *
 * Credentials are never sent over an unencrypted connection unless SMTP_ALLOW_INSECURE_AUTH=true.
 */

export type SmtpConfig = {
  host: string;
  port: number;
  /** Implicit TLS from the first byte (usually port 465). Otherwise STARTTLS is used when offered. */
  secure: boolean;
  user: string | null;
  pass: string | null;
  /** Full From header value, e.g. `EAK PUSTAK <no-reply@example.com>`. */
  from: string;
  timeoutMs: number;
  /** Set false only for a server with a self-signed certificate. */
  rejectUnauthorized: boolean;
  allowInsecureAuth: boolean;
};

export type MailMessage = {
  to: string;
  subject: string;
  text: string;
  html?: string;
  replyTo?: string;
};

type Env = Record<string, string | undefined>;

const truthy = (v: string | undefined) => /^(1|true|yes|on)$/i.test((v ?? "").trim());

/** Returns null when SMTP is not configured (SMTP_HOST or SMTP_FROM missing). Never throws. */
export function loadSmtpConfig(env: Env = process.env): SmtpConfig | null {
  const host = (env.SMTP_HOST ?? "").trim();
  const from = (env.SMTP_FROM ?? "").trim();
  if (!host || !from) return null;
  const secure = truthy(env.SMTP_SECURE);
  const portRaw = Number.parseInt((env.SMTP_PORT ?? "").trim(), 10);
  const port = Number.isInteger(portRaw) && portRaw > 0 && portRaw < 65536 ? portRaw : secure ? 465 : 587;
  const user = (env.SMTP_USER ?? "").trim();
  const pass = env.SMTP_PASS ?? "";
  return {
    host, port, secure,
    user: user || null,
    pass: user ? pass : null,
    from,
    timeoutMs: 15_000,
    rejectUnauthorized: !/^(0|false|no|off)$/i.test((env.SMTP_TLS_REJECT_UNAUTHORIZED ?? "").trim()),
    allowInsecureAuth: truthy(env.SMTP_ALLOW_INSECURE_AUTH),
  };
}

/** Public base URL of the workspace, without a trailing slash. Empty string when unknown. */
export function appBaseUrl(env: Env = process.env): string {
  return (env.APP_URL || env.NEXTAUTH_URL || "").trim().replace(/\/+$/, "");
}

/** Safe-to-show description of the configuration (no password). */
export function describeSmtp(cfg: SmtpConfig | null) {
  if (!cfg) return null;
  return {
    host: cfg.host, port: cfg.port, from: cfg.from,
    security: cfg.secure ? "TLS (implicit)" : "STARTTLS when offered",
    auth: cfg.user ? `Sign-in as ${cfg.user}` : "No sign-in",
  };
}

// ---------- message building ----------

const EMAIL_RE = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]+$/;
export const isEmailAddress = (s: string) => s.length <= 254 && EMAIL_RE.test(s);

/** The bare address from `Name <addr>` or `addr`. Returns null if it is not a valid address. */
export function extractAddress(v: string): string | null {
  const m = /<([^<>]+)>\s*$/.exec(v.trim());
  const addr = (m ? m[1] : v).trim();
  return isEmailAddress(addr) ? addr : null;
}

function noCrlf(v: string): string {
  return v.replace(/[\r\n]+/g, " ").trim();
}

/** RFC 2047 encoded-words for any header value that is not plain ASCII; folded so no line exceeds 76 chars. */
export function encodeHeader(value: string): string {
  const v = noCrlf(value);
  if (/^[\x20-\x7e]*$/.test(v)) return v;
  const words: string[] = [];
  let cur = "";
  for (const ch of v) {
    // 45 raw bytes -> 60 base64 chars; plus the =?UTF-8?B?...?= wrapper (12) stays under 76.
    if (Buffer.byteLength(cur + ch) > 45) { words.push(cur); cur = ""; }
    cur += ch;
  }
  if (cur) words.push(cur);
  return words.map((w) => `=?UTF-8?B?${Buffer.from(w, "utf8").toString("base64")}?=`).join("\r\n ");
}

/** The display-name part of a From header must be quoted/encoded if it is not simple ASCII. */
function encodeAddressHeader(v: string): string {
  const clean = noCrlf(v);
  const m = /^(.*?)\s*<([^<>]+)>$/.exec(clean);
  if (!m) return clean;
  const name = m[1].replace(/^"(.*)"$/, "$1");
  if (!name) return `<${m[2]}>`;
  const enc = /^[\x20-\x7e]*$/.test(name) ? `"${name.replace(/(["\\])/g, "\\$1")}"` : encodeHeader(name);
  return `${enc} <${m[2]}>`;
}

function b64Lines(s: string): string {
  return (Buffer.from(s, "utf8").toString("base64").match(/.{1,76}/g) ?? []).join("\r\n");
}

export function buildMime(
  cfg: Pick<SmtpConfig, "from">,
  msg: MailMessage,
  opts: { now?: Date; boundary?: string; messageId?: string } = {},
): { raw: string; messageId: string } {
  const fromAddr = extractAddress(cfg.from);
  const toAddr = extractAddress(msg.to);
  if (!fromAddr) throw new Error("SMTP_FROM is not a valid address");
  if (!toAddr) throw new Error("Recipient address is not valid");
  const domain = fromAddr.split("@")[1];
  const messageId = opts.messageId ?? `<${randomUUID()}@${domain}>`;
  const boundary = opts.boundary ?? `=_eakos_${randomUUID().replace(/-/g, "")}`;
  const date = (opts.now ?? new Date()).toUTCString().replace("GMT", "+0000");

  const head = [
    `From: ${encodeAddressHeader(cfg.from)}`,
    `To: ${toAddr}`,
    ...(msg.replyTo && extractAddress(msg.replyTo) ? [`Reply-To: ${extractAddress(msg.replyTo)}`] : []),
    `Subject: ${encodeHeader(msg.subject)}`,
    `Date: ${date}`,
    `Message-ID: ${messageId}`,
    "MIME-Version: 1.0",
    // Tells auto-responders (out-of-office) not to reply to system mail.
    "Auto-Submitted: auto-generated",
    "X-Auto-Response-Suppress: All",
  ];

  let body: string;
  if (msg.html) {
    head.push(`Content-Type: multipart/alternative; boundary="${boundary}"`);
    body = [
      `--${boundary}`, "Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64", "", b64Lines(msg.text),
      `--${boundary}`, "Content-Type: text/html; charset=UTF-8", "Content-Transfer-Encoding: base64", "", b64Lines(msg.html),
      `--${boundary}--`, "",
    ].join("\r\n");
  } else {
    head.push("Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64");
    body = b64Lines(msg.text) + "\r\n";
  }
  return { raw: head.join("\r\n") + "\r\n\r\n" + body, messageId };
}

/** SMTP DATA transparency: double any leading dot, force CRLF line ends. */
export function dotStuff(raw: string): string {
  return raw.replace(/\r?\n/g, "\r\n").replace(/^\./gm, "..");
}

// ---------- SMTP session ----------

type Reply = { code: number; text: string; lines: string[] };

class SmtpError extends Error {
  constructor(message: string, readonly code?: number) { super(message); this.name = "SmtpError"; }
}

class Session {
  private buf = "";
  private lines: string[] = [];
  private waiter: { resolve: (r: Reply) => void; reject: (e: Error) => void } | null = null;
  private failure: Error | null = null;
  private onData = (d: Buffer) => { this.buf += d.toString("utf8"); this.pump(); };
  private onError = (e: Error) => this.fail(e);
  private onClose = () => this.fail(new SmtpError("Connection closed by the server"));

  constructor(public socket: net.Socket | tls.TLSSocket, timeoutMs: number) {
    this.attach();
    socket.setTimeout(timeoutMs, () => this.fail(new SmtpError("Timed out waiting for the SMTP server")));
  }

  private attach() {
    this.socket.on("data", this.onData);
    this.socket.on("error", this.onError);
    this.socket.on("close", this.onClose);
  }
  private detach() {
    this.socket.off("data", this.onData);
    this.socket.off("error", this.onError);
    this.socket.off("close", this.onClose);
  }

  /** Swap in a TLS socket on top of the current one (STARTTLS). */
  async upgrade(host: string, rejectUnauthorized: boolean, timeoutMs: number): Promise<void> {
    this.detach();
    const plain = this.socket;
    plain.setTimeout(0);
    this.buf = ""; this.lines = [];
    await new Promise<void>((resolve, reject) => {
      const t = tls.connect({ socket: plain, servername: net.isIP(host) ? undefined : host, rejectUnauthorized }, () => resolve());
      t.once("error", reject);
      this.socket = t;
    });
    this.socket.setTimeout(timeoutMs, () => this.fail(new SmtpError("Timed out waiting for the SMTP server")));
    this.attach();
  }

  private fail(e: Error) {
    if (this.failure) return;
    this.failure = e;
    this.waiter?.reject(e);
    this.waiter = null;
  }

  private pump() {
    for (;;) {
      const i = this.buf.indexOf("\n");
      if (i < 0) break;
      this.lines.push(this.buf.slice(0, i).replace(/\r$/, ""));
      this.buf = this.buf.slice(i + 1);
    }
    if (!this.waiter) return;
    // A reply ends at the first line shaped "NNN text" or "NNN" (a hyphen after the code means "more follows").
    const end = this.lines.findIndex((l) => /^\d{3}(?: |$)/.test(l));
    if (end < 0) return;
    const taken = this.lines.splice(0, end + 1);
    const code = Number.parseInt(taken[taken.length - 1].slice(0, 3), 10);
    const w = this.waiter; this.waiter = null;
    w.resolve({ code, lines: taken.map((l) => l.slice(4)), text: taken.map((l) => l.slice(4)).join("\n") });
  }

  read(): Promise<Reply> {
    if (this.failure) return Promise.reject(this.failure);
    return new Promise<Reply>((resolve, reject) => {
      this.waiter = { resolve, reject };
      this.pump();
    });
  }

  async expect(codes: number[], what: string): Promise<Reply> {
    const r = await this.read();
    if (!codes.includes(r.code)) throw new SmtpError(`${what} failed: ${r.code} ${r.lines[0] ?? ""}`.trim(), r.code);
    return r;
  }

  async cmd(line: string, codes: number[], what: string): Promise<Reply> {
    this.write(line + "\r\n");
    return this.expect(codes, what);
  }

  write(data: string) {
    if (this.failure) throw this.failure;
    this.socket.write(data);
  }

  close() {
    this.detach();
    this.socket.on("error", () => {});
    this.socket.destroy();
  }
}

function connect(cfg: SmtpConfig): Promise<net.Socket | tls.TLSSocket> {
  return new Promise((resolve, reject) => {
    const servername = net.isIP(cfg.host) ? undefined : cfg.host;
    const s: net.Socket | tls.TLSSocket = cfg.secure
      ? tls.connect({ host: cfg.host, port: cfg.port, servername, rejectUnauthorized: cfg.rejectUnauthorized })
      : net.connect({ host: cfg.host, port: cfg.port });
    const timer = setTimeout(() => { s.destroy(); reject(new SmtpError(`Could not connect to ${cfg.host}:${cfg.port} (timed out)`)); }, cfg.timeoutMs);
    s.once(cfg.secure ? "secureConnect" : "connect", () => { clearTimeout(timer); resolve(s); });
    s.once("error", (e) => { clearTimeout(timer); reject(new SmtpError(`Could not connect to ${cfg.host}:${cfg.port}: ${e.message}`)); });
  });
}

/** Send one message. Resolves with the Message-ID; rejects with an Error whose message is safe to show an admin. */
export async function sendMail(cfg: SmtpConfig, msg: MailMessage): Promise<{ messageId: string }> {
  const { raw, messageId } = buildMime(cfg, msg);
  const envelopeFrom = extractAddress(cfg.from)!;
  const envelopeTo = extractAddress(msg.to)!;

  const socket = await connect(cfg);
  const s = new Session(socket, cfg.timeoutMs);
  try {
    await s.expect([220], "Greeting");
    let ehlo = await s.cmd("EHLO eakos.local", [250], "EHLO");
    let encrypted = cfg.secure;

    if (!cfg.secure && /(^|\n)STARTTLS\b/i.test(ehlo.text)) {
      await s.cmd("STARTTLS", [220], "STARTTLS");
      await s.upgrade(cfg.host, cfg.rejectUnauthorized, cfg.timeoutMs);
      encrypted = true;
      ehlo = await s.cmd("EHLO eakos.local", [250], "EHLO after STARTTLS");
    }

    if (cfg.user && cfg.pass !== null) {
      if (!encrypted && !cfg.allowInsecureAuth) {
        throw new SmtpError("Refusing to send the SMTP password over an unencrypted connection. Use port 587 (STARTTLS) or 465 (SMTP_SECURE=true).");
      }
      const methods = (/(^|\n)AUTH[ =]([^\n]*)/i.exec(ehlo.text)?.[2] ?? "").toUpperCase().split(/\s+/);
      if (methods.includes("PLAIN")) {
        const token = Buffer.from(`\0${cfg.user}\0${cfg.pass}`, "utf8").toString("base64");
        await s.cmd(`AUTH PLAIN ${token}`, [235], "Authentication");
      } else if (methods.includes("LOGIN")) {
        await s.cmd("AUTH LOGIN", [334], "Authentication");
        await s.cmd(Buffer.from(cfg.user, "utf8").toString("base64"), [334], "Authentication");
        await s.cmd(Buffer.from(cfg.pass, "utf8").toString("base64"), [235], "Authentication");
      } else {
        throw new SmtpError("The server did not offer PLAIN or LOGIN sign-in.");
      }
    }

    await s.cmd(`MAIL FROM:<${envelopeFrom}>`, [250], "MAIL FROM");
    await s.cmd(`RCPT TO:<${envelopeTo}>`, [250, 251], "Recipient");
    await s.cmd("DATA", [354], "DATA");
    s.write(dotStuff(raw) + "\r\n.\r\n");
    await s.expect([250], "Message");
    try { s.write("QUIT\r\n"); } catch { /* the message is already accepted */ }
    return { messageId };
  } finally {
    s.close();
  }
}

/** The SMTP reply code behind a failure, or undefined for connection-level problems (refused, timeout, TLS). */
export function smtpCodeOf(e: unknown): number | undefined {
  return e instanceof SmtpError ? e.code : undefined;
}

/**
 * Permanent failure = the server answered with a 5xx rejection (bad recipient, message refused): retrying cannot help.
 * 535 (bad credentials) is excluded because the operator can fix it and queued mail should then go out.
 */
export function isPermanentFailure(e: unknown): boolean {
  const code = smtpCodeOf(e);
  return code !== undefined && code >= 500 && code < 600 && code !== 535;
}
