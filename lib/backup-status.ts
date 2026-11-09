/**
 * Backup status (PHASES V2 3.5). Pure: the text of `status.json` (written by scripts/backup.sh) in, a verdict out.
 *
 * UNCONFIRMED by stakeholders:
 *  - "Stale" means no verified backup in the last 36 hours (nightly job plus a missed night's slack).
 *  - The page only REPORTS. It does not start a backup, delete one or restore one: restoring replaces the whole
 *    database and stays a deliberate command on the VM (`./restore.sh`, docs/RECOVERY.md), never a button.
 *  - status.json is trusted only after strict validation: it lives on a mounted volume, so it is treated as input.
 *  - File names are shown, never paths, and must match the exact names the script produces.
 */

export const STALE_HOURS = 36;
export const MAX_STATUS_BYTES = 64 * 1024;

export const ERROR_LABEL: Record<string, string> = {
  dump_failed: "The database dump command failed",
  too_small: "The dump was too small to be real",
  incomplete: "The dump was cut short",
  gzip_failed: "Compressing the dump failed",
  move_failed: "The finished file could not be put in place",
  tar_failed: "Archiving the employee documents failed",
  unreadable: "The documents archive could not be read back",
  no_documents_dir: "The documents folder was not found",
  unknown: "Failed for an unrecognised reason",
};

export type BackupPart = {
  ok: boolean;
  error: string | null;
  file: string | null;
  bytes: number;
  /** Modification time (epoch seconds) of the newest verified file; 0 when there is none. */
  lastGoodAt: number;
  lastGoodFile: string | null;
  kept: number;
};
export type BackupStatus = { version: 1; runAt: string; keep: number; database: BackupPart; documents: BackupPart };

const DB_FILE = /^nightly-\d{8}-\d{6}\.sql\.gz$/;
const DOC_FILE = /^documents-\d{8}-\d{6}\.tar\.gz$/;

function int(v: unknown, max: number): number | null {
  return typeof v === "number" && Number.isFinite(v) && Number.isInteger(v) && v >= 0 && v <= max ? v : null;
}
function fileName(v: unknown, re: RegExp): string | null | undefined {
  if (v === null) return null;
  return typeof v === "string" && re.test(v) ? v : undefined; // undefined = invalid
}

function parsePart(raw: unknown, re: RegExp): BackupPart | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.ok !== "boolean") return null;
  const file = fileName(r.file, re); const lastGoodFile = fileName(r.lastGoodFile, re);
  const bytes = int(r.bytes, 1e15); const lastGoodAt = int(r.lastGoodAt, 4_102_444_800); const kept = int(r.kept, 100_000);
  if (file === undefined || lastGoodFile === undefined || bytes === null || lastGoodAt === null || kept === null) return null;
  let error: string | null = null;
  if (r.error !== null) {
    if (typeof r.error !== "string") return null;
    error = Object.prototype.hasOwnProperty.call(ERROR_LABEL, r.error) ? r.error : "unknown";
  }
  return { ok: r.ok, error, file, bytes, lastGoodAt, lastGoodFile, kept };
}

/** Strict parse. Anything that is not exactly the documented shape returns null (shown as "unreadable"). */
export function parseBackupStatus(text: string | null | undefined): BackupStatus | null {
  if (typeof text !== "string" || text.length === 0 || text.length > MAX_STATUS_BYTES) return null;
  let j: unknown;
  try { j = JSON.parse(text); } catch { return null; }
  if (!j || typeof j !== "object" || Array.isArray(j)) return null;
  const r = j as Record<string, unknown>;
  if (r.version !== 1 || typeof r.runAt !== "string") return null;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(r.runAt) || Number.isNaN(Date.parse(r.runAt))) return null;
  const keep = int(r.keep, 1000);
  const database = parsePart(r.database, DB_FILE); const documents = parsePart(r.documents, DOC_FILE);
  if (keep === null || keep < 1 || !database || !documents) return null;
  return { version: 1, runAt: r.runAt, keep, database, documents };
}

export type Level = "ok" | "warning" | "problem" | "unknown";
export type Assessment = { level: Level; reasons: string[] };

export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "0 B";
  const u = ["B", "KB", "MB", "GB", "TB"]; let i = 0; let v = n;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return `${i === 0 ? v : v.toFixed(v >= 100 ? 0 : 1)} ${u[i]}`;
}

/** "3 hours ago", "2 days ago", "just now". `thenMs` is a millisecond timestamp. */
export function ageText(nowMs: number, thenMs: number): string {
  const s = Math.floor((nowMs - thenMs) / 1000);
  if (s < -300) return "in the future";
  if (s < 60) return "just now";
  const m = Math.floor(s / 60); if (m < 60) return `${m} minute${m === 1 ? "" : "s"} ago`;
  const h = Math.floor(m / 60); if (h < 48) return `${h} hour${h === 1 ? "" : "s"} ago`;
  const d = Math.floor(h / 24); return `${d} days ago`;
}

export function assessBackup(status: BackupStatus | null, now: Date = new Date()): Assessment {
  if (!status) return { level: "unknown", reasons: ["No readable backup status was found. The backup service may not have run yet, or its folder is not connected to the application."] };
  const reasons: string[] = []; const warnings: string[] = [];
  const nowMs = now.getTime(); const limit = STALE_HOURS * 3600_000;
  const runMs = Date.parse(status.runAt);
  if (runMs - nowMs > 300_000) warnings.push("The backup service clock is ahead of this server's clock, so ages may be off.");
  else if (nowMs - runMs > limit) reasons.push(`The backup service has not run for ${ageText(nowMs, runMs).replace(" ago", "")}.`);
  for (const [label, p] of [["Database", status.database], ["Employee documents", status.documents]] as const) {
    if (!p.ok) reasons.push(`${label}: the last run failed. ${ERROR_LABEL[p.error ?? "unknown"] ?? ERROR_LABEL.unknown}.`);
    if (p.lastGoodAt === 0) reasons.push(`${label}: there is no verified backup on disk.`);
    else if (nowMs - p.lastGoodAt * 1000 > limit) reasons.push(`${label}: the newest verified backup is ${ageText(nowMs, p.lastGoodAt * 1000)}.`);
  }
  if (reasons.length) return { level: "problem", reasons: [...reasons, ...warnings] };
  if (warnings.length) return { level: "warning", reasons: warnings };
  return { level: "ok", reasons: [] };
}
