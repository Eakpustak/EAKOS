import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { STALE_HOURS, ageText, assessBackup, formatBytes, parseBackupStatus, type BackupStatus } from "../lib/backup-status";
import { readBackupStatus } from "../lib/backup-read";

const NOW = new Date("2026-11-09T12:00:00Z");
const nowSec = NOW.getTime() / 1000;
const part = (f: string, over: Record<string, unknown> = {}) => ({ ok: true, error: null, file: f, bytes: 5000, lastGoodAt: nowSec - 3600, lastGoodFile: f, kept: 3, ...over });
const good = (over: Record<string, unknown> = {}) => ({
  version: 1, runAt: "2026-11-09T11:00:00Z", keep: 14,
  database: part("nightly-20260109-110000.sql.gz"), documents: part("documents-20260109-110000.tar.gz"), ...over,
});
const parse = (o: unknown) => parseBackupStatus(JSON.stringify(o));

test("parse: the documented shape round-trips", () => {
  const s = parse(good())!;
  assert.equal(s.keep, 14); assert.equal(s.database.file, "nightly-20260109-110000.sql.gz"); assert.equal(s.documents.kept, 3);
});

test("parse: anything off-shape is refused", () => {
  const bad: unknown[] = [
    null, [], "x", { ...good(), version: 2 }, { ...good(), runAt: "yesterday" }, { ...good(), runAt: "2026-13-40T00:00:00Z" },
    { ...good(), keep: 0 }, { ...good(), keep: "14" }, { ...good(), database: null }, { ...good(), documents: [] },
    { ...good(), database: part("nightly-20260109-110000.sql.gz", { ok: "yes" }) },
    { ...good(), database: part("nightly-20260109-110000.sql.gz", { bytes: -1 }) },
    { ...good(), database: part("nightly-20260109-110000.sql.gz", { bytes: 1.5 }) },
    { ...good(), database: part("nightly-20260109-110000.sql.gz", { kept: 1e9 }) },
    { ...good(), database: part("../etc/passwd") },
    { ...good(), database: part("/backups/nightly-20260109-110000.sql.gz") },
    { ...good(), database: part("documents-20260109-110000.tar.gz") },       // a documents name where a database name belongs
    { ...good(), documents: part("nightly-20260109-110000.sql.gz") },
    { ...good(), database: part("nightly-20260109-110000.sql.gz", { lastGoodFile: "x.sql.gz" }) },
  ];
  bad.forEach((b, i) => assert.equal(parse(b), null, `case ${i}`));
  assert.equal(parseBackupStatus(""), null); assert.equal(parseBackupStatus("{not json"), null);
  assert.equal(parseBackupStatus(undefined), null); assert.equal(parseBackupStatus(null), null);
  assert.equal(parseBackupStatus(" ".repeat(70_000)), null, "oversized input refused");
});

test("parse: an unknown error code becomes 'unknown', never raw text", () => {
  const s = parse(good({ database: part("nightly-20260109-110000.sql.gz", { ok: false, error: "password=hunter2 at db.internal" }) }))!;
  assert.equal(s.database.error, "unknown");
  assert.equal(parse(good({ database: part("nightly-20260109-110000.sql.gz", { error: 5 }) })), null);
  assert.equal(parse(good({ database: part("nightly-20260109-110000.sql.gz", { error: "__proto__" }) }))!.database.error, "unknown");
});

test("assess: no status is 'unknown', not 'ok'", () => {
  assert.equal(assessBackup(null, NOW).level, "unknown");
});

test("assess: a healthy status is ok with no reasons", () => {
  assert.deepEqual(assessBackup(parse(good())!, NOW), { level: "ok", reasons: [] });
});

test("assess: a failed part, a missing good backup and a stale one are each a problem", () => {
  const failed = assessBackup(parse(good({ database: part("nightly-20260109-110000.sql.gz", { ok: false, error: "dump_failed" }) }))!, NOW);
  assert.equal(failed.level, "problem"); assert.match(failed.reasons.join(" "), /Database: the last run failed/);
  const none = assessBackup(parse(good({ documents: part("documents-20260109-110000.tar.gz", { lastGoodAt: 0, lastGoodFile: null, file: null }) }))!, NOW);
  assert.equal(none.level, "problem"); assert.match(none.reasons.join(" "), /no verified backup/);
  const old = assessBackup(parse(good({ database: part("nightly-20260109-110000.sql.gz", { lastGoodAt: nowSec - (STALE_HOURS + 1) * 3600 }) }))!, NOW);
  assert.equal(old.level, "problem"); assert.match(old.reasons.join(" "), /newest verified backup is/);
  const edge = assessBackup(parse(good({ database: part("nightly-20260109-110000.sql.gz", { lastGoodAt: nowSec - (STALE_HOURS - 1) * 3600 }) }))!, NOW);
  assert.equal(edge.level, "ok", "inside the limit is fine");
});

test("assess: a service that stopped running is a problem even if its last run was good", () => {
  const s = parse(good({ runAt: "2026-11-07T00:00:00Z" }))!;
  const a = assessBackup(s, NOW);
  assert.equal(a.level, "problem"); assert.match(a.reasons[0], /has not run for/);
});

test("assess: a clock ahead of this server is a warning, not a problem", () => {
  const a = assessBackup(parse(good({ runAt: "2026-11-09T13:00:00Z" }))!, NOW);
  assert.equal(a.level, "warning");
});

test("format helpers", () => {
  assert.equal(formatBytes(0), "0 B"); assert.equal(formatBytes(512), "512 B"); assert.equal(formatBytes(1536), "1.5 KB");
  assert.equal(formatBytes(5 * 1024 * 1024), "5.0 MB"); assert.equal(formatBytes(NaN), "0 B"); assert.equal(formatBytes(-4), "0 B");
  const n = NOW.getTime();
  assert.equal(ageText(n, n - 10_000), "just now"); assert.equal(ageText(n, n - 60_000), "1 minute ago");
  assert.equal(ageText(n, n - 5 * 3600_000), "5 hours ago"); assert.equal(ageText(n, n - 72 * 3600_000), "3 days ago");
  assert.equal(ageText(n, n + 3600_000), "in the future");
});

test("read: missing, unreadable, oversized and valid files each give a distinct state and never throw", () => {
  assert.equal(readBackupStatus(undefined).state, "missing");
  assert.equal(readBackupStatus("/definitely/not/here").state, "missing");
  const dir = mkdtempSync(join(tmpdir(), "bs-"));
  try {
    assert.equal(readBackupStatus(dir).state, "missing");
    writeFileSync(join(dir, "status.json"), "{broken"); assert.equal(readBackupStatus(dir).state, "unreadable");
    writeFileSync(join(dir, "status.json"), " ".repeat(70_000)); assert.equal(readBackupStatus(dir).state, "unreadable");
    writeFileSync(join(dir, "status.json"), JSON.stringify(good()));
    const r = readBackupStatus(dir); assert.equal(r.state, "ok"); assert.equal((r.status as BackupStatus).keep, 14);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("read: only the fixed file name is read (no path input at all)", () => {
  const src = readFileSync(join(__dirname, "..", "lib", "backup-read.ts"), "utf8");
  assert.ok(src.includes('join(dir, "status.json")'));
  assert.ok(!/readdirSync|searchParams|params/.test(src));
});
