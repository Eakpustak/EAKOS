import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { displayHost, filterApps, groupByCategory, safeHttpUrl, validateAppLink } from "../lib/app-links";
import { isMixedContent, resolveStatusUrl, validateStatusUrl } from "../lib/status-page";
import { PERMISSIONS, can } from "../lib/permissions";

const read = (f: string) => readFileSync(f, "utf8");
const good = { name: " Git  Server ", url: " https://git.example.com/ ", description: " Source code ", category: "Technology" };

test("safeHttpUrl accepts plain http(s) addresses only", () => {
  for (const ok of ["https://git.example.com", "http://10.0.0.5:3000/app", "https://wiki.example.com/path?x=1"]) assert.equal(safeHttpUrl(ok), ok, ok);
  for (const bad of ["", "ftp://x.com", "javascript:alert(1)", "data:text/html,hi", "//x.com", "https://", "https:///x", "https://user:pw@x.com", "https://x.com @y", "https://a b.com", "https://x.com/\u0000", "https://x.com/‮", "https://" + "a".repeat(300) + ".com", "mailto:a@b.com", "file:///etc/passwd"]) assert.equal(safeHttpUrl(bad), null, JSON.stringify(bad));
});

test("validateAppLink normalises and refuses bad input", () => {
  const v = validateAppLink(good);
  assert.ok(v.ok);
  if (v.ok) { assert.equal(v.name, "Git Server"); assert.equal(v.nameKey, "git server"); assert.equal(v.url, "https://git.example.com/"); assert.equal(v.description, "Source code"); }
  const empty = validateAppLink({ ...good, description: "" });
  assert.ok(empty.ok && empty.description === null);
  for (const o of [{ name: "x" }, { name: "x".repeat(61) }, { category: "x" }, { category: "x".repeat(41) }, { description: "x".repeat(201) }, { url: "git.example.com" }, { url: "https://u:p@git.example.com" }, { name: "a‮b" }, { description: "a\u0000b" }])
    assert.equal(validateAppLink({ ...good, ...o }).ok, false, JSON.stringify(o));
});

test("search and category filter; grouping is sorted and stable", () => {
  const rows = [
    { id: "1", name: "Wiki", url: "https://w", description: "Team notes", category: "Work" },
    { id: "2", name: "Git", url: "https://g", description: "Code", category: "Technology" },
    { id: "3", name: "CRM", url: "https://c", description: null, category: "Sales" },
    { id: "4", name: "Build server", url: "https://b", description: "CI", category: "Technology" },
  ];
  assert.deepEqual(filterApps(rows, "NOTES", "").map((r) => r.id), ["1"]);
  assert.deepEqual(filterApps(rows, "", "Technology").map((r) => r.id), ["2", "4"]);
  assert.deepEqual(filterApps(rows, "sales", "Work").map((r) => r.id), []);
  assert.equal(filterApps(rows, "", "").length, 4);
  const g = groupByCategory(rows);
  assert.deepEqual(g.map((x) => x.category), ["Sales", "Technology", "Work"]);
  assert.deepEqual(g[1].items.map((r) => r.name), ["Build server", "Git"]);
  assert.equal(displayHost("https://git.example.com:8443/x"), "git.example.com:8443");
  assert.equal(displayHost("nope"), "");
});

test("status page address: empty clears, bad is refused, saved wins over the environment", () => {
  assert.equal(validateStatusUrl("   "), "");
  assert.equal(validateStatusUrl("https://status.example.com/status/co"), "https://status.example.com/status/co");
  for (const bad of ["status.example.com", "javascript:1", "https://u:p@x.com", "https://x.com y"]) assert.equal(validateStatusUrl(bad), null, bad);
  assert.equal(resolveStatusUrl("https://a.example.com", "https://b.example.com"), "https://a.example.com");
  assert.equal(resolveStatusUrl(null, "https://b.example.com"), "https://b.example.com");
  assert.equal(resolveStatusUrl("javascript:1", "https://b.example.com"), "https://b.example.com");
  assert.equal(resolveStatusUrl(undefined, undefined), null);
  assert.equal(resolveStatusUrl("", "not a url"), null);
});

test("mixed content: an http page inside an https Workspace is flagged", () => {
  assert.equal(isMixedContent("https", "http://kuma.local/status/x"), true);
  assert.equal(isMixedContent("https, http", "http://kuma.local/status/x"), true);
  assert.equal(isMixedContent("https", "https://kuma.example.com"), false);
  assert.equal(isMixedContent("http", "http://kuma.local"), false);
  assert.equal(isMixedContent(null, "http://kuma.local"), false);
});

test("permissions: Applications and Status are managed by the Administrator only; incidents are deleted by the Technology head only", () => {
  const admin = { id: "a", systemRole: "ADMIN", memberships: [] };
  const member = { id: "m", systemRole: "MEMBER", memberships: [{ departmentId: "d", type: "MEMBER", department: { slug: "technology" } }] };
  const techHead = { id: "h", systemRole: "MEMBER", memberships: [{ departmentId: "d", type: "HEAD", department: { slug: "technology" } }] };
  for (const k of ["admin.apps.manage", "admin.status.manage"]) { assert.equal(can(admin, k), true, k); assert.equal(can(member, k), false, k); assert.equal(can(techHead, k), false, k); }
  assert.equal(can(techHead, "tech.incidents.delete"), true);
  assert.equal(can(member, "tech.incidents.delete"), false);
  assert.equal(can(admin, "tech.incidents.delete"), false, "the Administrator role alone never reaches Technology records");
  assert.equal(PERMISSIONS.some((p) => p.key.startsWith("tech.monitoring")), false, "the Monitoring pages are gone");
});

test("wiring: Applications is open to every signed-in person; management is gated and audited; delete asks for confirmation", () => {
  const page = read("app/apps/page.tsx");
  assert.ok(page.includes("requireUser()") && !page.includes("redirect("), "the list page never turns anyone away");
  assert.ok(page.includes('target="_blank"') && page.includes('rel="noopener noreferrer"'));
  const manage = read("app/apps/manage/page.tsx");
  assert.ok(manage.includes('can(user, "admin.apps.manage")') && manage.includes("ConfirmSubmit") && manage.includes("action={deleteApp}"));
  const a = read("app/apps/actions.ts");
  assert.equal((a.match(/await requireManager\(\)/g) ?? []).length, 3, "create, update and delete are each gated");
  assert.ok(a.includes('"denied"') && a.includes('"app.delete"') && a.includes('"app.create"') && a.includes('"app.update"'));
  const nav = read("lib/shell.tsx");
  assert.ok(nav.includes('href="/apps"') && nav.includes('href="/status"') && !nav.includes('href="/monitoring"'));
});

test("wiring: status page is for everyone; only the Administrator saves; the address is validated and never audited", () => {
  const page = read("app/status/page.tsx");
  assert.ok(page.includes("requireUser()") && page.includes("<iframe") && page.includes("sandbox="));
  const a = read("app/status/actions.ts");
  assert.ok(a.includes('can(user, "admin.status.manage")') && a.includes("validateStatusUrl") && a.includes('"denied"'));
  assert.ok(!/metadata:[^}]*url/.test(a.replace("cleared: url", "")), "audit does not carry the address");
});

test("wiring: incident delete is Technology-head only, audited, confirmed, and cascades", () => {
  const a = read("app/incidents/actions.ts");
  const body = a.slice(a.indexOf("export async function deleteIncident"), a.indexOf("export async function assignIncident"));
  assert.ok(body.includes('can(user, "tech.incidents.delete")') && body.includes('"denied"') && body.includes('"incident.delete"'));
  assert.ok(body.indexOf('can(user, "tech.incidents.delete")') < body.indexOf("db.incident.findUnique"), "permission before the record is read");
  assert.ok(read("app/incidents/[id]/page.tsx").includes("ConfirmSubmit"));
  const schema = read("prisma/schema.prisma");
  assert.ok(/incident\s+Incident\s+@relation\(fields: \[incidentId\], references: \[id\], onDelete: Cascade\)/.test(schema.slice(schema.indexOf("model IncidentEvent"))), "history cascades");
});

test("removed: the Monitoring pages are gone, the webhook that opens incidents stays", () => {
  assert.equal(existsSync("app/monitoring"), false);
  assert.ok(existsSync("app/api/monitoring/kuma/route.ts"));
});

test("migration creates AppLink and AppSetting with checks, and the schema has the models", () => {
  const sql = read("prisma/migrations/20261219000000_offboarding_apps_status/migration.sql");
  for (const c of ['CREATE TABLE "AppLink"', 'CREATE TABLE "AppSetting"', "AppLink_url_shape", "AppLink_nameKey_key"]) assert.ok(sql.includes(c), c);
  const schema = read("prisma/schema.prisma");
  assert.ok(schema.includes("model AppLink {") && schema.includes("model AppSetting {"));
  assert.ok(schema.indexOf("model AppLink {") < schema.indexOf("model DocTemplate {"), "new models go before DocTemplate (an older test slices the schema from it)");
});
