import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  CATEGORY_LABEL, ROUTE_TYPES, actionLabel, auditWhere, categoryOf, isFiltered, metadataFields, outcomeLabel, parseAuditFilters, resourceHref,
} from "../lib/audit-log";

test("filters: unknown values are dropped", () => {
  assert.deepEqual(parseAuditFilters({}), { category: "", outcome: "", actor: "", from: "", to: "", page: 1 });
  const f = parseAuditFilters({ category: "lead", outcome: "denied", actor: " u1 ", from: "2026-11-01", to: "2026-11-09", page: "4" });
  assert.deepEqual(f, { category: "lead", outcome: "denied", actor: "u1", from: "2026-11-01", to: "2026-11-09", page: 4 });
  assert.equal(parseAuditFilters({ category: "toString" }).category, "");
  assert.equal(parseAuditFilters({ category: "__proto__" }).category, "");
  assert.equal(parseAuditFilters({ category: "lead.%" }).category, "");
  assert.equal(parseAuditFilters({ outcome: "nope" }).outcome, "");
  assert.equal(parseAuditFilters({ from: "2026-02-30" }).from, "", "impossible date dropped");
  assert.deepEqual([parseAuditFilters({ from: "2026-11-09", to: "2026-11-01" }).from, parseAuditFilters({ from: "2026-11-09", to: "2026-11-01" }).to], ["2026-11-01", "2026-11-09"], "reversed range is swapped");
  assert.equal(parseAuditFilters({ page: "-1" }).page, 1);
  assert.equal(parseAuditFilters({ page: "99999999" }).page, 5000);
  assert.equal(parseAuditFilters({ actor: "x".repeat(300) }).actor.length, 64);
});

test("where: empty means no condition; each filter adds one", () => {
  assert.deepEqual(auditWhere(parseAuditFilters({}), "Asia/Kolkata"), {});
  const w = JSON.stringify(auditWhere(parseAuditFilters({ category: "lead", outcome: "denied", actor: "u1", from: "2026-11-01", to: "2026-11-01" }), "Asia/Kolkata"));
  assert.ok(w.includes('"startsWith":"lead."'), "category matches the whole prefix, so 'lead' does not match 'leader.x'");
  assert.ok(w.includes('"outcome":"denied"') && w.includes('"actorUserId":"u1"'));
  assert.ok(w.includes('"gte"') && w.includes('"lt"'));
});

test("where: the day range is the whole local day (Kolkata is UTC+5:30)", () => {
  const w = auditWhere(parseAuditFilters({ from: "2026-11-02", to: "2026-11-02" }), "Asia/Kolkata") as { AND: { createdAt: { gte?: Date; lt?: Date } }[] };
  assert.equal(w.AND[0].createdAt.gte!.toISOString(), "2026-11-01T18:30:00.000Z");
  assert.equal(w.AND[1].createdAt.lt!.toISOString(), "2026-11-02T18:30:00.000Z");
});

test("metadata: field names only, never values, bounded", () => {
  assert.deepEqual(metadataFields(null), []);
  assert.deepEqual(metadataFields(undefined), []);
  assert.deepEqual(metadataFields({ email: "secret@example.com" }), ["email"]);
  assert.deepEqual(metadataFields({ before: { designation: "CTO", joinedOn: "x" }, after: { designation: "CEO" } }), ["before.designation", "before.joinedOn", "after.designation"]);
  assert.deepEqual(metadataFields({ error: "boom", count: 3 }), ["error", "count"]);
  assert.deepEqual(metadataFields("a string with a password"), ["(value)"]);
  assert.deepEqual(metadataFields(["x"]), ["(value)"]);
  const many = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`k${i}`, i]));
  assert.equal(metadataFields(many).length, 12);
  for (const v of ["secret@example.com", "CTO", "CEO", "boom", "password"]) {
    for (const meta of [{ email: v }, { before: { d: v } }, { error: v }, v]) assert.ok(!metadataFields(meta).join(" ").includes(v), `${v} must not be echoed`);
  }
  assert.ok(metadataFields({ ["k".repeat(100)]: 1 })[0].length <= 40);
});

test("labels", () => {
  assert.equal(actionLabel("lead.stage"), "Leads · stage");
  assert.equal(actionLabel("launcher_app.update"), "Applications · update");
  assert.equal(actionLabel("mystery.thing_done"), "mystery · thing done");
  assert.equal(actionLabel("toString.x"), "toString · x");
  assert.equal(categoryOf("auth.login"), "auth");
  assert.equal(outcomeLabel("denied"), "Refused");
  assert.equal(outcomeLabel("toString"), "toString");
  assert.equal(isFiltered(parseAuditFilters({})), false);
  assert.equal(isFiltered(parseAuditFilters({ outcome: "failed" })), true);
});

test("links: known types resolve and encode, unknown or missing ids do not link", () => {
  assert.equal(resourceHref("lead", "a/b"), "/leads/a%2Fb");
  assert.equal(resourceHref("user", "u1"), "/admin/users/u1");
  assert.equal(resourceHref("monitor", "m1"), null);
  assert.equal(resourceHref("lead", null), null);
  assert.equal(resourceHref("toString", "x"), null);
});

test("every linked type has a real detail page", () => {
  for (const t of ROUTE_TYPES) {
    const base = resourceHref(t, "ID")!.replace(/\/ID$/, "");
    assert.ok(existsSync(`app${base}/[id]/page.tsx`), `${base}/[id]/page.tsx for ${t}`);
  }
});

test("every action prefix the code writes has a label", () => {
  const found = new Set<string>();
  const walk = (d: string) => { for (const n of readdirSync(d)) { if (n === "node_modules" || n === ".next") continue; const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else if (/\.tsx?$/.test(n)) for (const m of readFileSync(p, "utf8").matchAll(/action: "([a-z0-9_-]+)\.[a-z0-9_.-]+"/g)) found.add(m[1]); } };
  walk("app"); walk("lib");
  assert.ok(found.size > 20, "found the writers");
  const missing = [...found].filter((c) => !Object.prototype.hasOwnProperty.call(CATEGORY_LABEL, c));
  assert.deepEqual(missing, [], "add a label (and filter option) for each new audit prefix");
});

test("page: admin only, read-only, never prints metadata values", () => {
  const src = readFileSync("app/admin/audit/page.tsx", "utf8");
  assert.ok(src.includes("await requireAdmin()"));
  assert.ok(!/\.(update|updateMany|delete|deleteMany|create|upsert)\(/.test(src), "no writes");
  assert.ok(!/JSON\.stringify|e\.metadata\b(?!\))/.test(src.replace("metadataFields(e.metadata)", "")), "metadata only goes through metadataFields");
  assert.ok(!/"use server"/.test(src));
  assert.ok(!existsSync("app/admin/audit/actions.ts"), "there is no action file: nothing can edit or delete rows");
});

test("nav: an Administration-only entry", () => {
  const shell = readFileSync("lib/shell.tsx", "utf8");
  const i = shell.indexOf('label: "Administration"');
  assert.ok(i > 0 && shell.indexOf('href="/admin/audit"') > i, "audit link sits inside the Administration group");
});
