import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { MAX_STATUS_BYTES, parseBackupStatus, type BackupStatus } from "./backup-status";

export type BackupRead = { status: BackupStatus | null; state: "missing" | "unreadable" | "ok" };

/**
 * Reads `status.json` from the (read-only) backups folder. `dir` defaults to BACKUPS_DIR, which compose mounts
 * at /backups. Never throws: a missing folder, a huge file or bad JSON all come back as a state the page can show.
 * Only this one fixed file name is read; nothing is listed and no path comes from the browser.
 */
export function readBackupStatus(dir: string | undefined = process.env.BACKUPS_DIR): BackupRead {
  if (!dir) return { status: null, state: "missing" };
  const path = join(dir, "status.json");
  let size: number;
  try { size = statSync(path).size; } catch { return { status: null, state: "missing" }; }
  if (size > MAX_STATUS_BYTES) return { status: null, state: "unreadable" };
  try {
    const status = parseBackupStatus(readFileSync(path, "utf8"));
    return status ? { status, state: "ok" } : { status: null, state: "unreadable" };
  } catch { return { status: null, state: "unreadable" }; }
}
