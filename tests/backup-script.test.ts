import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseBackupStatus } from "../lib/backup-status";

/**
 * Runs the real scripts/backup.sh under `sh` with a stand-in `pg_dump`, so the failure cases that the old
 * `pg_dump | gzip` loop got wrong are exercised: a failed dump must leave NO backup file, must not push a
 * good file out of retention, and must be reported in status.json.
 */
const SCRIPT = join(__dirname, "..", "scripts", "backup.sh");
const HAVE_SH = spawnSync("sh", ["-c", "command -v gzip tar stat"]).status === 0;

function pgDumpStub(mode: "ok" | "fail" | "tiny" | "cut"): string {
  const body = {
    ok: `printf -- '-- PostgreSQL database dump\\n%s\\n-- PostgreSQL database dump complete\\n' "$(head -c 400 /dev/zero | tr '\\0' 'x')" > "$OUT"`,
    fail: `exit 1`,
    tiny: `printf 'x' > "$OUT"`,
    cut: `printf -- '-- PostgreSQL database dump\\n%s\\n' "$(head -c 600 /dev/zero | tr '\\0' 'x')" > "$OUT"`,
  }[mode];
  // pg_dump -h db -U eakos -f <out> eakos : find the argument after -f
  return `#!/bin/sh\nOUT=""\nwhile [ $# -gt 0 ]; do [ "$1" = "-f" ] && OUT="$2"; shift; done\n${body}\n`;
}

function setup(mode: "ok" | "fail" | "tiny" | "cut", opts: { docs?: boolean } = {}) {
  const root = mkdtempSync(join(tmpdir(), "bk-"));
  const bin = join(root, "bin"); const backups = join(root, "backups"); const docs = join(root, "docs");
  mkdirSync(bin); mkdirSync(backups);
  if (opts.docs !== false) { mkdirSync(docs); writeFileSync(join(docs, "a.pdf"), "pdf-bytes"); }
  writeFileSync(join(bin, "pg_dump"), pgDumpStub(mode)); chmodSync(join(bin, "pg_dump"), 0o755);
  return { root, backups, docs, bin };
}

function run(s: ReturnType<typeof setup>, env: Record<string, string> = {}) {
  return spawnSync("sh", [SCRIPT], {
    env: {
      PATH: `${s.bin}:${process.env.PATH}`, BACKUP_DIR: s.backups, DOCS_DIR: s.docs, NODE_ENV: "test",
      // Windows only (Git Bash): GNU tar reads "C:\..." as host "C" unless told the archive is local. The script itself runs on
      // Linux in production and is unchanged; this only lets the same test run on a Windows checkout.
      ...(process.platform === "win32" ? { TAR_OPTIONS: "--force-local" } : {}),
      ...env,
    },
    encoding: "utf8",
  });
}

function seed(dir: string, names: string[]) { // pre-existing "good" backups, oldest first
  names.forEach((n, i) => { const p = join(dir, n); writeFileSync(p, "old"); const t = new Date(Date.now() - (names.length - i) * 86400_000); utimesSync(p, t, t); });
}
const finals = (dir: string, re: RegExp) => readdirSync(dir).filter((f) => re.test(f)).sort();
const status = (dir: string) => parseBackupStatus(readFileSync(join(dir, "status.json"), "utf8"));

test("a good run writes both verified files, status.json and no temp files", { skip: !HAVE_SH }, () => {
  const s = setup("ok");
  try {
    const r = run(s);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.equal(finals(s.backups, /^nightly-.*\.sql\.gz$/).length, 1);
    assert.equal(finals(s.backups, /^documents-.*\.tar\.gz$/).length, 1);
    assert.deepEqual(readdirSync(s.backups).filter((f) => f.startsWith(".tmp")), []);
    const st = status(s.backups)!;
    assert.equal(st.database.ok, true); assert.equal(st.documents.ok, true);
    assert.equal(st.database.error, null); assert.ok(st.database.bytes > 0); assert.ok(st.database.lastGoodAt > 0);
    assert.equal(st.database.kept, 1);
    const gz = spawnSync("gzip", ["-t", join(s.backups, st.database.file!)]);
    assert.equal(gz.status, 0, "the stored dump is a valid gzip");
  } finally { rmSync(s.root, { recursive: true, force: true }); }
});

test("a FAILED dump leaves no file, keeps every older backup, and is reported (the old pipeline bug)", { skip: !HAVE_SH }, () => {
  const s = setup("fail");
  try {
    // Three files with KEEP=2: a run that pruned despite failing would drop the oldest.
    seed(s.backups, ["nightly-20260101-000000.sql.gz", "nightly-20260102-000000.sql.gz", "nightly-20260103-000000.sql.gz"]);
    const r = run(s, { BACKUP_KEEP: "2" });
    assert.notEqual(r.status, 0, "exit status is non-zero when a part fails");
    assert.deepEqual(finals(s.backups, /^nightly-/), ["nightly-20260101-000000.sql.gz", "nightly-20260102-000000.sql.gz", "nightly-20260103-000000.sql.gz"], "nothing new, nothing pruned");
    const st = status(s.backups)!;
    assert.equal(st.database.ok, false); assert.equal(st.database.error, "dump_failed");
    assert.equal(st.documents.ok, true, "the documents part is reported on its own");
    assert.equal(st.database.lastGoodFile, "nightly-20260103-000000.sql.gz", "last good is still the newest verified file");
  } finally { rmSync(s.root, { recursive: true, force: true }); }
});

test("a tiny or truncated dump is refused, not stored", { skip: !HAVE_SH }, () => {
  for (const [mode, code] of [["tiny", "too_small"], ["cut", "incomplete"]] as const) {
    const s = setup(mode);
    try {
      run(s);
      assert.deepEqual(finals(s.backups, /^nightly-/), [], `${mode}: no database file stored`);
      assert.equal(status(s.backups)!.database.error, code);
    } finally { rmSync(s.root, { recursive: true, force: true }); }
  }
});

test("retention keeps the newest BACKUP_KEEP and prunes only after a verified new file", { skip: !HAVE_SH }, () => {
  const s = setup("ok");
  try {
    seed(s.backups, ["nightly-20260101-000000.sql.gz", "nightly-20260102-000000.sql.gz", "nightly-20260103-000000.sql.gz"]);
    run(s, { BACKUP_KEEP: "2" });
    const kept = finals(s.backups, /^nightly-/);
    assert.equal(kept.length, 2);
    assert.ok(!kept.includes("nightly-20260101-000000.sql.gz") && !kept.includes("nightly-20260102-000000.sql.gz"), "oldest files pruned");
    assert.equal(status(s.backups)!.keep, 2);
  } finally { rmSync(s.root, { recursive: true, force: true }); }
});

test("a missing documents directory is reported and does not stop the database backup", { skip: !HAVE_SH }, () => {
  const s = setup("ok", { docs: false });
  try {
    const r = run(s);
    assert.notEqual(r.status, 0);
    const st = status(s.backups)!;
    assert.equal(st.database.ok, true); assert.equal(st.documents.ok, false); assert.equal(st.documents.error, "no_documents_dir");
  } finally { rmSync(s.root, { recursive: true, force: true }); }
});

test("a nonsense BACKUP_KEEP falls back to 14 and never deletes everything", { skip: !HAVE_SH }, () => {
  for (const bad of ["0", "abc", "-3", ""]) {
    const s = setup("ok");
    try {
      seed(s.backups, ["nightly-20260101-000000.sql.gz"]);
      run(s, { BACKUP_KEEP: bad });
      assert.equal(finals(s.backups, /^nightly-/).length, 2, `KEEP=${JSON.stringify(bad)}`);
      assert.equal(status(s.backups)!.keep, 14);
    } finally { rmSync(s.root, { recursive: true, force: true }); }
  }
});

test("status.json never contains a password, host or raw error text", { skip: !HAVE_SH }, () => {
  const s = setup("fail");
  try {
    run(s, { PGPASSWORD: "s3cret-value", DB_HOST: "db.internal" });
    const text = readFileSync(join(s.backups, "status.json"), "utf8");
    assert.ok(!text.includes("s3cret-value") && !text.includes("db.internal"));
    assert.ok(existsSync(join(s.backups, "status.json")));
  } finally { rmSync(s.root, { recursive: true, force: true }); }
});
