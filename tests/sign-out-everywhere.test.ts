import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { isSessionStale, loginNotice } from "../lib/account";
import { endSessions } from "../lib/sessions-server";

const read = (p: string) => readFileSync(p, "utf8");
const at = (iso: string) => new Date(iso);
const sec = (iso: string) => Math.floor(at(iso).getTime() / 1000);

test("a sign-in ends at the later of the password change and the sign-out", () => {
  const pw = at("2027-01-01T10:00:00Z"), out = at("2027-01-02T10:00:00Z");
  assert.equal(isSessionStale(sec("2027-01-01T12:00:00Z"), pw, out), true, "after the password change, before the sign-out");
  assert.equal(isSessionStale(sec("2027-01-01T12:00:00Z"), out, pw), true, "order does not matter");
  assert.equal(isSessionStale(sec("2027-01-02T10:00:01Z"), pw, out), false, "a new sign-in works");
  assert.equal(isSessionStale(sec("2027-01-01T12:00:00Z"), pw, null), false);
  assert.equal(isSessionStale(sec("2027-01-01T12:00:00Z"), null, out), true, "works for someone who never changed their password");
  assert.equal(isSessionStale(undefined, null, out), true, "no stamp: fail closed");
  assert.equal(isSessionStale(undefined, null, null), false);
});

test("endSessions stamps the person and spends half-done Google sign-ins, nobody else's", async () => {
  const calls: unknown[] = [];
  const now = at("2027-01-06T00:00:00Z");
  await endSessions({ user: { update: async (a: unknown) => { calls.push(a); } }, googleLoginTicket: { updateMany: async (a: unknown) => { calls.push(a); } } } as never, "u1", now);
  assert.deepEqual(calls, [
    { where: { id: "u1" }, data: { sessionsRevokedAt: now } },
    { where: { userId: "u1", usedAt: null }, data: { usedAt: now } },
  ]);
});

test("no code trusts a session without checking that it was not ended", () => {
  const files = (d: string): string[] => readdirSync(d).flatMap((e) => { const p = join(d, e); return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(e) ? [p.replaceAll("\\", "/")] : []; });
  const direct = [...files("app"), ...files("lib")].filter((f) => /getServerSession\(|getToken\(/.test(read(f)));
  assert.deepEqual(direct.sort(), ["app/api/presence/route.ts", "lib/auth.ts"]);
  for (const f of direct) assert.match(read(f), /isSessionStale\(authAt, user\.passwordChangedAt, user\.sessionsRevokedAt\)/, f);
});

test("both actions check who is asking, audit in the same transaction, and an admin cannot use the people page on themselves", () => {
  const own = read("app/settings/actions.ts").split("export async function signOutEverywhere")[1].split("\n}\n")[0];
  assert.match(own, /requireUser\(\{ allowPasswordChange: true \}\)/);
  assert.match(own, /endSessions\(tx, user\.id\)[\s\S]*tx\.auditEvent\.create/);
  const admin = read("app/admin/users/actions.ts").split("export async function signOutPerson")[1].split("\n}\n")[0];
  assert.match(admin, /requireAdmin\(\)/);
  assert.match(admin, /id === admin\.id/);
  assert.match(admin, /endSessions\(tx, id\)[\s\S]*tx\.notification\.create[\s\S]*tx\.auditEvent\.create/);
  assert.ok(loginNotice("signed-out-everywhere"));
});

test("the migration only adds an empty column", () => {
  const sql = read("prisma/migrations/20270106000000_session_revocation/migration.sql").replace(/^--.*$/gm, "").trim();
  assert.equal(sql, 'ALTER TABLE "User" ADD COLUMN "sessionsRevokedAt" TIMESTAMP(3);');
});
