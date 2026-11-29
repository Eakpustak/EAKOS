import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * Runs the real verify-restore.sh with a fake `docker` that records every command and answers the count queries,
 * so the safety properties can be checked without PostgreSQL: the live database is never created or dropped,
 * the scratch database is dropped on every path, and PASS needs real-looking data.
 */
const SRC = join(__dirname, "..", "verify-restore.sh");
const HAVE = spawnSync("bash", ["-c", "command -v gzip"]).status === 0;

const FAKE_DOCKER = `#!/bin/bash
echo "$*" >> "$FAKE_LOG"
[ "$1" = "info" ] && exit 0
SQL=""; args=("$@")
for ((i=0;i<\${#args[@]};i++)); do [ "\${args[$i]}" = "-c" ] && SQL="\${args[$((i+1))]}"; done
if [ -z "$SQL" ]; then cat >/dev/null; [ -n "$FAKE_LOAD_FAIL" ] && exit 3; exit 0; fi
case "$SQL" in
  *information_schema*) echo "\${FAKE_TABLES:-40}";;
  *_prisma_migrations*) echo "\${FAKE_MIGS:-12}";;
  *"ADMIN"*) echo "\${FAKE_ADMINS:-1}";;
  *'FROM "User"'*) echo "\${FAKE_USERS:-25}";;
esac
exit 0
`;

function setup() {
  const root = mkdtempSync(join(tmpdir(), "vr-")); const bin = join(root, "bin"); const backups = join(root, "backups");
  mkdirSync(bin); mkdirSync(backups);
  writeFileSync(join(bin, "docker"), FAKE_DOCKER); chmodSync(join(bin, "docker"), 0o755);
  copyFileSync(SRC, join(root, "verify-restore.sh")); chmodSync(join(root, "verify-restore.sh"), 0o755);
  const log = join(root, "docker.log"); writeFileSync(log, "");
  return { root, bin, backups, log };
}
function gz(path: string, text = "select 1;\n") { spawnSync("sh", ["-c", `printf '%s' "$1" | gzip > "$2"`, "x", text, path]); }
function run(s: ReturnType<typeof setup>, args: string[] = [], env: Record<string, string> = {}) {
  return spawnSync("bash", [join(s.root, "verify-restore.sh"), ...args], { cwd: s.root, encoding: "utf8", env: { PATH: `${s.bin}:${process.env.PATH}`, FAKE_LOG: s.log, NODE_ENV: "test", ...env } });
}
const calls = (s: ReturnType<typeof setup>) => readFileSync(s.log, "utf8").split("\n").filter(Boolean);
const scratchOf = (c: string[]) => c.join("\n").match(/eakos_verify_\d+/)?.[0];

test("PASS: loads into a scratch database, reports counts, drops the scratch database", { skip: !HAVE }, () => {
  const s = setup();
  try {
    gz(join(s.backups, "nightly-20261109-010000.sql.gz"));
    const r = run(s);
    assert.equal(r.status, 0, r.stdout + r.stderr); assert.match(r.stdout, /PASS/);
    assert.match(r.stdout, /40 tables, 12 applied migrations, 25 users \(1 active administrators\)/);
    const c = calls(s); const scratch = scratchOf(c)!;
    assert.ok(scratch, "a scratch database was used");
    assert.ok(c.some((l) => l.includes(`CREATE DATABASE "${scratch}"`)));
    assert.ok(c[c.length - 1].includes(`DROP DATABASE IF EXISTS "${scratch}"`), "dropped last");
  } finally { rmSync(s.root, { recursive: true, force: true }); }
});

test("the live database is never created, dropped or loaded into", { skip: !HAVE }, () => {
  for (const env of [{}, { FAKE_LOAD_FAIL: "1" }, { FAKE_ADMINS: "0" }] as Record<string, string>[]) {
    const s = setup();
    try {
      gz(join(s.backups, "nightly-20261109-010000.sql.gz")); run(s, [], env);
      for (const l of calls(s)) {
        assert.ok(!/(CREATE|DROP) DATABASE (IF EXISTS )?"?eakos"?(\s|;|$)/.test(l), `touches live db: ${l}`);
        if (/DROP DATABASE/.test(l)) assert.match(l, /eakos_verify_\d+/);
        if (/-d eakos(\s|$)/.test(l)) assert.fail(`connects to the live database: ${l}`);
      }
    } finally { rmSync(s.root, { recursive: true, force: true }); }
  }
});

test("FAIL paths exit non-zero AND still drop the scratch database", { skip: !HAVE }, () => {
  const cases: [Record<string, string>, RegExp][] = [
    [{ FAKE_LOAD_FAIL: "1" }, /could not be loaded/], [{ FAKE_ADMINS: "0" }, /no active administrator/],
    [{ FAKE_USERS: "0" }, /no users/], [{ FAKE_TABLES: "3" }, /too few tables/], [{ FAKE_MIGS: "0" }, /no applied migrations/],
  ];
  for (const [env, msg] of cases) {
    const s = setup();
    try {
      gz(join(s.backups, "nightly-20261109-010000.sql.gz"));
      const r = run(s, [], env);
      assert.notEqual(r.status, 0, JSON.stringify(env)); assert.match(r.stdout, msg); assert.ok(!/PASS/.test(r.stdout));
      const c = calls(s); assert.ok(c[c.length - 1].includes("DROP DATABASE IF EXISTS"), `${JSON.stringify(env)}: scratch dropped`);
    } finally { rmSync(s.root, { recursive: true, force: true }); }
  }
});

test("no backup, a missing file and a corrupt gzip stop before any docker call", { skip: !HAVE }, () => {
  const s = setup();
  try {
    let r = run(s); assert.notEqual(r.status, 0); assert.match(r.stdout, /No database backup found/);
    r = run(s, ["backups/missing.sql.gz"]); assert.notEqual(r.status, 0);
    writeFileSync(join(s.backups, "bad.sql.gz"), "not gzip at all");
    r = run(s, ["backups/bad.sql.gz"]); assert.notEqual(r.status, 0); assert.match(r.stdout, /not a valid gzip/);
    assert.deepEqual(calls(s), [], "docker was never called");
  } finally { rmSync(s.root, { recursive: true, force: true }); }
});

test("with no argument it picks the NEWEST nightly dump, not a pre-update or pre-restore file", { skip: !HAVE }, () => {
  const s = setup();
  try {
    const older = join(s.backups, "nightly-20261101-010000.sql.gz"); const newer = join(s.backups, "nightly-20261108-010000.sql.gz"); const other = join(s.backups, "pre-update-20261109-120000.sql.gz");
    gz(older); gz(newer); gz(other);
    const t = (d: number) => new Date(Date.now() - d * 86400_000);
    utimesSync(older, t(8), t(8)); utimesSync(newer, t(1), t(1)); utimesSync(other, t(0), t(0));
    const r = run(s); assert.equal(r.status, 0, r.stdout);
    assert.match(r.stdout, /nightly-20261108-010000\.sql\.gz/); assert.ok(!/pre-update/.test(r.stdout));
  } finally { rmSync(s.root, { recursive: true, force: true }); }
});
