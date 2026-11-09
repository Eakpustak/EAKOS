import { createHash, timingSafeEqual } from "node:crypto";
import { findSecret, isTechHead, isTechMember } from "./assets";

/**
 * Uptime Kuma monitoring (V2 Phase 5, slice 1). Pure: parsing, authentication check, state decisions, uptime figures.
 *
 * Uptime Kuma stays the monitoring engine. It calls our webhook when a monitor changes state; EAKOS keeps the latest state,
 * the history it was told, and the incident. UNCONFIRMED by stakeholders:
 *  - Read: any member of Technology. Link a monitor to an asset / project / department, set the severity and switch automatic
 *    incidents on or off: the Technology head. Everyone else, including the Administrator role, sees nothing (RULES 2.3, 2.7).
 *  - A DOWN event opens one incident (never two for the same monitor); a recovery event adds a note to it but does NOT close it:
 *    a person verifies and resolves (PHASES 5.3 "closed after verification").
 *  - Uptime figures are computed here from the state changes we received. They are not Uptime Kuma's own numbers.
 */

export const canViewMonitoring = isTechMember;
export const canManageMonitoring = isTechHead;

export const MAX_BODY_BYTES = 16 * 1024;
export const MAX_MESSAGE = 500;
export const MAX_NAME = 200;
export const MIN_SECRET_LENGTH = 16;

export type EventStatus = "UP" | "DOWN" | "PENDING" | "MAINTENANCE";
export type MonitorStatusName = "UNKNOWN" | "UP" | "DOWN" | "MAINTENANCE";
export const MONITOR_STATUS_LABEL: Record<string, string> = { UNKNOWN: "No data yet", UP: "Up", DOWN: "Down", MAINTENANCE: "Maintenance", PENDING: "Retrying" };
export const monitorStatusLabel = (s: string) => (Object.prototype.hasOwnProperty.call(MONITOR_STATUS_LABEL, s) ? MONITOR_STATUS_LABEL[s] : s);

export const INCIDENT_OPENED_TITLE = "A monitored service went down";
export const INCIDENT_RESOLVED_TITLE = "An incident was resolved and needs checking";
export const INCIDENT_RECOVERED_TITLE = "A monitored service has recovered";

// ---- Authentication -------------------------------------------------------------------------------------

/** Constant-time comparison. A missing or short configured secret never matches, so a forgotten setting cannot open the endpoint. */
export function tokenMatches(provided: string | null | undefined, expected: string | null | undefined): boolean {
  if (!expected || expected.length < MIN_SECRET_LENGTH || !provided) return false;
  const a = createHash("sha256").update(provided).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

/** `X-Webhook-Token: <secret>` or `Authorization: Bearer <secret>`. A `?token=` query is accepted for older Uptime Kuma versions without custom headers. */
export function extractToken(headers: { get(name: string): string | null }, search: string): string | null {
  const x = headers.get("x-webhook-token");
  if (x) return x.trim();
  const auth = headers.get("authorization");
  const m = auth ? /^Bearer\s+(.+)$/i.exec(auth.trim()) : null;
  if (m) return m[1].trim();
  const q = new URLSearchParams(search).get("token");
  return q ? q.trim() : null;
}

// ---- Parsing --------------------------------------------------------------------------------------------

export type KumaEvent = {
  externalId: string; name: string; url: string | null; kind: string | null;
  status: EventStatus; at: Date; message: string | null; pingMs: number | null; dedupeKey: string;
};
export type ParseResult = { ok: true; test: true } | { ok: true; test: false; event: KumaEvent } | { ok: false; error: string };

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g;
const clean = (v: string) => v.replace(CONTROL, " ").replace(/\s+/g, " ").trim();
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** Scheme, host and path only: no user info, no query, no fragment, so a URL with a token in it never reaches the database. */
export function safeUrl(raw: unknown, hostname?: unknown, port?: unknown): string | null {
  if (typeof raw === "string" && raw.trim()) {
    try {
      const u = new URL(raw.trim());
      if (u.protocol === "http:" || u.protocol === "https:") {
        const out = `${u.protocol}//${u.host}${u.pathname === "/" ? "" : u.pathname}`;
        return out.length <= 200 ? out : out.slice(0, 200);
      }
    } catch { /* fall through to host */ }
  }
  if (typeof hostname === "string" && /^[A-Za-z0-9.\-:_]{1,150}$/.test(hostname)) {
    const p = typeof port === "number" && Number.isInteger(port) && port > 0 && port < 65536 ? `:${port}` : "";
    return `${hostname}${p}`;
  }
  return null;
}

const STATUS_BY_CODE: Record<number, EventStatus> = { 0: "DOWN", 1: "UP", 2: "PENDING", 3: "MAINTENANCE" };

function parseTime(v: unknown, now: Date): Date {
  if (typeof v !== "string" || !v.trim()) return now;
  const s = v.trim();
  // Uptime Kuma sends "YYYY-MM-DD HH:mm:ss.SSS" in UTC with no zone; read that as UTC. An explicit zone is honoured.
  const hasZone = /(Z|[+-]\d{2}:?\d{2})$/i.test(s);
  const d = new Date(hasZone ? s : `${s.replace(" ", "T")}Z`);
  if (Number.isNaN(d.getTime())) return now;
  // A clock running ahead must not make the "latest" event unbeatable.
  return d.getTime() > now.getTime() + 5 * 60_000 ? now : d;
}

export function parseKumaPayload(body: unknown, now: Date = new Date()): ParseResult {
  if (!isObj(body)) return { ok: false, error: "The body must be a JSON object." };
  const hb = body.heartbeat, mon = body.monitor;
  // "Test" in Uptime Kuma's notification dialog sends a message with no monitor or heartbeat.
  if ((hb === null || hb === undefined) && (mon === null || mon === undefined)) return { ok: true, test: true };
  if (!isObj(hb) || !isObj(mon)) return { ok: false, error: "Expected both a monitor and a heartbeat." };

  const rawId = mon.id ?? hb.monitorID;
  const externalId = typeof rawId === "number" && Number.isInteger(rawId) ? String(rawId) : typeof rawId === "string" ? rawId.trim() : "";
  if (!/^[0-9A-Za-z_-]{1,64}$/.test(externalId)) return { ok: false, error: "The monitor id is missing or not valid." };

  const code = hb.status;
  const status = typeof code === "number" ? STATUS_BY_CODE[code] : undefined;
  if (!status) return { ok: false, error: "The heartbeat status must be 0 (down), 1 (up), 2 (pending) or 3 (maintenance)." };

  let name = typeof mon.name === "string" ? clean(mon.name).slice(0, MAX_NAME) : "";
  if (!name || findSecret(name)) name = `Monitor ${externalId}`;

  let message: string | null = null;
  if (typeof hb.msg === "string") {
    const m = clean(hb.msg).slice(0, MAX_MESSAGE);
    // Error texts can echo a URL with credentials. Secrets are never stored (same rule as incidents and assets).
    message = m ? (findSecret(m) ? "(message withheld: it looked like a secret)" : m) : null;
  }
  const kind = typeof mon.type === "string" && /^[a-z0-9-]{1,30}$/.test(mon.type) ? mon.type : null;
  const ping = typeof hb.ping === "number" && Number.isFinite(hb.ping) && hb.ping >= 0 ? Math.min(Math.round(hb.ping), 600_000) : null;
  const at = parseTime(hb.time, now);
  return {
    ok: true, test: false,
    event: { externalId, name, url: safeUrl(mon.url, mon.hostname, mon.port), kind, status, at, message, pingMs: ping, dedupeKey: `${externalId}:${status}:${at.toISOString()}` },
  };
}

// ---- State decisions ------------------------------------------------------------------------------------

export type MonitorState = { status: MonitorStatusName; lastEventAt: Date | null; autoIncidents: boolean };
export type Plan = {
  /** Update the monitor's current-state columns (false for an event older than what we already know). */
  apply: boolean;
  newStatus: MonitorStatusName;
  /** The state actually changed. */
  changed: boolean;
  /** Open an incident unless one is already open. */
  openIncident: boolean;
  /** Add a recovery note to the open incident, if there is one. */
  noteRecovery: boolean;
};

export function planEvent(m: MonitorState, e: { status: EventStatus; at: Date }): Plan {
  const keep: Plan = { apply: false, newStatus: m.status, changed: false, openIncident: false, noteRecovery: false };
  // Late or replayed delivery: kept in the history, never allowed to rewind the current state.
  if (m.lastEventAt && e.at.getTime() < m.lastEventAt.getTime()) return keep;
  // Retrying: Uptime Kuma has not decided yet. Record it, change nothing.
  if (e.status === "PENDING") return { ...keep, apply: true };
  const newStatus: MonitorStatusName = e.status;
  const changed = newStatus !== m.status;
  return {
    apply: true, newStatus, changed,
    openIncident: e.status === "DOWN" && m.autoIncidents,
    noteRecovery: e.status === "UP" && changed,
  };
}

// ---- Uptime ---------------------------------------------------------------------------------------------

export type Transition = { at: Date; from: string; to: string };

/**
 * Share of observed time the service was up, from state changes only. Maintenance and "no data" time is left out of both sides.
 * Returns null when nothing was observed in the window. Rounded DOWN to two decimals so an outage never displays as 100%.
 */
export function uptimePercent(transitions: Transition[], current: string, windowStart: Date, now: Date): number | null {
  const sorted = [...transitions].filter((t) => t.at.getTime() <= now.getTime()).sort((a, b) => a.at.getTime() - b.at.getTime());
  const inside = sorted.filter((t) => t.at.getTime() > windowStart.getTime());
  const before = sorted.filter((t) => t.at.getTime() <= windowStart.getTime());
  // The state at the start of the window: the last change before it, else what the first change inside it says it came from, else now.
  let state = before.length ? before[before.length - 1].to : inside.length ? inside[0].from : current;
  let cursor = windowStart.getTime();
  let up = 0, down = 0;
  const add = (to: number) => { const ms = Math.max(0, to - cursor); if (state === "UP") up += ms; else if (state === "DOWN") down += ms; cursor = to; };
  for (const t of inside) { add(t.at.getTime()); state = t.to; }
  add(now.getTime());
  if (up + down === 0) return null;
  return Math.floor((up / (up + down)) * 10_000) / 100;
}
export const uptimeLabel = (p: number | null) => (p === null ? "No data" : `${p.toFixed(2)}%`);
export const WINDOWS = [["24 hours", 24], ["7 days", 24 * 7], ["30 days", 24 * 30]] as const;

// ---- Incident text --------------------------------------------------------------------------------------

export function incidentTitle(name: string): string {
  const t = `${name} is down`;
  return t.length <= 120 ? t : `${name.slice(0, 105)}… is down`;
}
export function incidentDescription(m: { name: string; url: string | null }, message: string | null, at: Date): string {
  return [
    `Uptime Kuma reported "${m.name}" down at ${at.toISOString().replace("T", " ").slice(0, 16)} UTC.`,
    m.url ? `Address: ${m.url}` : null,
    message ? `Reported reason: ${message}` : null,
    "This incident was opened automatically. It stays open until a person verifies the service and resolves it.",
  ].filter(Boolean).join("\n\n");
}
export const recoveryNote = (message: string | null) =>
  `Uptime Kuma reports the service is up again${message ? ` (${message})` : ""}. Check that it really works, then resolve the incident.`;

// ---- Manage form ----------------------------------------------------------------------------------------

export type ManageInput = { severity: string; auto: string; assetId: string; projectId: string; departmentId: string };
export type ManageOk = { ok: true; severity: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL"; autoIncidents: boolean; assetId: string | null; projectId: string | null; departmentId: string | null };
export function validateManage(i: ManageInput): ManageOk | { ok: false; error: string } {
  const sev = ["LOW", "MEDIUM", "HIGH", "CRITICAL"].find((s) => s === i.severity);
  if (!sev) return { ok: false, error: "Choose a severity." };
  if (i.auto !== "yes" && i.auto !== "no") return { ok: false, error: "Choose whether incidents open automatically." };
  const id = (v: string) => (/^[A-Za-z0-9_-]{1,64}$/.test(v.trim()) ? v.trim() : null);
  return { ok: true, severity: sev as ManageOk["severity"], autoIncidents: i.auto === "yes", assetId: id(i.assetId), projectId: id(i.projectId), departmentId: id(i.departmentId) };
}
