import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import {
  APP_ICONS, MAX_DESCRIPTION, MAX_NAME, MAX_URL, audienceSummary, availability, canManageLauncher, canOpen, canonicalCategory, categoriesOf,
  denialMessage, entitled, filterApps, grantLabel, grantMatches, isInsecureUrl, launchDecision, nameKey, outcomeLabel, validateApp, validateGrant,
  validateUrl, visibleApps,
} from "../lib/launcher";
import { parseSchema } from "./helpers/schema";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const schema = parseSchema(read("prisma/schema.prisma"));
const person = (id: string, ...ms: [string, string][]) => ({ id, memberships: ms.map(([departmentId, type]) => ({ departmentId, type })) });
const app = (over: Record<string, unknown> = {}) => ({ name: "Vaultwarden", url: "https://vault.example.com/", status: "ENABLED", everyone: false, grants: [] as { kind: string; departmentId: string | null; userId: string | null }[], ...over });
const dept = (departmentId: string) => ({ kind: "DEPARTMENT", departmentId, userId: null });
const head = (departmentId: string) => ({ kind: "HEAD", departmentId, userId: null });
const one = (userId: string) => ({ kind: "USER", departmentId: null, userId });

const ana = person("ana", ["tech", "MEMBER"]);
const tara = person("tara", ["tech", "HEAD"]);
const sam = person("sam", ["sales", "MEMBER"]);
const nobody = person("nobody");

// ---- Access rules ----------------------------------------------------------------------------------------------

test("deny by default: an application with no rule and not open to everyone is visible to nobody", () => {
  for (const u of [ana, tara, sam, nobody]) assert.equal(canOpen(u, app()), false);
});

test("a department rule reaches every member of that department and nobody else", () => {
  const a = app({ grants: [dept("tech")] });
  assert.ok(canOpen(ana, a));
  assert.ok(canOpen(tara, a), "a head is also a member");
  assert.ok(!canOpen(sam, a));
  assert.ok(!canOpen(nobody, a));
});

test("a head rule reaches only the heads of that department", () => {
  const a = app({ grants: [head("tech")] });
  assert.ok(canOpen(tara, a));
  assert.ok(!canOpen(ana, a), "an ordinary member is not a head");
  assert.ok(!canOpen(person("h2", ["sales", "HEAD"]), a), "a head of ANOTHER department does not match");
});

test("a person rule reaches that person only", () => {
  const a = app({ grants: [one("sam")] });
  assert.ok(canOpen(sam, a));
  assert.ok(!canOpen(ana, a));
});

test("open to everyone reaches everyone, even a person with no department", () => {
  const a = app({ everyone: true });
  for (const u of [ana, tara, sam, nobody]) assert.ok(canOpen(u, a));
});

test("a disabled application is open to nobody, whatever its rules say", () => {
  const a = app({ status: "DISABLED", everyone: true, grants: [dept("tech"), one("sam")] });
  for (const u of [ana, tara, sam, nobody]) assert.equal(canOpen(u, a), false);
  assert.ok(entitled(ana, a), "entitlement itself is unchanged by the switch");
});

test("a rule with a missing target or an unknown kind never matches anyone", () => {
  for (const g of [{ kind: "DEPARTMENT", departmentId: null, userId: null }, { kind: "HEAD", departmentId: null, userId: null }, { kind: "USER", departmentId: null, userId: null }, { kind: "ROLE", departmentId: "tech", userId: "ana" }]) {
    for (const u of [ana, tara, sam, nobody, person("", ["", "HEAD"])]) assert.equal(grantMatches(u, g), false, JSON.stringify(g));
  }
});

test("the Administrator role gets no access of its own: access comes only from rules (RULES 2.7)", () => {
  const admin = { ...person("root"), systemRole: "ADMIN" };
  assert.ok(canManageLauncher(admin));
  assert.equal(canOpen(admin, app({ grants: [dept("tech")] })), false);
  assert.ok(canOpen(admin, app({ grants: [one("root")] })), "but a rule naming them works like anyone's");
  assert.ok(!canManageLauncher({ systemRole: "MEMBER" }));
});

test("the dashboard list and the launch decision always agree", () => {
  const apps = [
    app({ name: "A" }), app({ name: "B", everyone: true }), app({ name: "C", grants: [dept("tech")] }), app({ name: "D", grants: [head("tech")] }),
    app({ name: "E", grants: [one("sam")] }), app({ name: "F", status: "DISABLED", everyone: true }), app({ name: "G", grants: [dept("sales"), head("tech")] }),
  ];
  for (const u of [ana, tara, sam, nobody]) {
    const listed = new Set(visibleApps(u, apps).map((a) => a.name));
    for (const a of apps) assert.equal(launchDecision(u, a).ok, listed.has(a.name), `${u.id} / ${a.name}`);
  }
});

test("launch: not found, no access, disabled and ok each give a distinct, clear answer", () => {
  assert.deepEqual(launchDecision(ana, null), { ok: false, reason: "not_found", message: denialMessage("not_found") });
  const denied = launchDecision(sam, app({ grants: [dept("tech")] }));
  assert.ok(!denied.ok && denied.reason === "no_access" && /do not have access to “Vaultwarden”/.test(denied.message));
  const off = launchDecision(ana, app({ grants: [dept("tech")], status: "DISABLED" }));
  assert.ok(!off.ok && off.reason === "disabled" && /turned off/.test(off.message));
  const ok = launchDecision(ana, app({ grants: [dept("tech")] }));
  assert.deepEqual(ok, { ok: true, url: "https://vault.example.com/" });
});

test("launch: a person without access is never told whether the application is on or off", () => {
  const off = launchDecision(sam, app({ grants: [dept("tech")], status: "DISABLED" }));
  const on = launchDecision(sam, app({ grants: [dept("tech")], status: "ENABLED" }));
  assert.deepEqual(off, on);
});

test("launch: a stored address that no longer passes the checks is refused, not followed", () => {
  for (const url of ["javascript:alert(1)", "https://user:pw@vault.example.com/", "https://vault.example.com/?token=abc", "ftp://x.example.com/", "https://a b.example.com/"]) {
    const d = launchDecision(ana, app({ everyone: true, url }));
    assert.ok(!d.ok && d.reason === "bad_address", url);
  }
});

// ---- Address validation ------------------------------------------------------------------------------------------

test("addresses: https and http are accepted and normalised", () => {
  assert.deepEqual(validateUrl(" https://Vault.Example.com "), { ok: true, url: "https://vault.example.com/" });
  assert.deepEqual(validateUrl("http://10.0.0.5:8080/app"), { ok: true, url: "http://10.0.0.5:8080/app" });
  assert.deepEqual(validateUrl("https://kuma.example.com/dashboard"), { ok: true, url: "https://kuma.example.com/dashboard" });
});

test("addresses: no credentials, no query string, no fragment, no other scheme, no spaces", () => {
  const bad = [
    "", "   ", "vault.example.com", "//vault.example.com", "javascript:alert(1)", "data:text/html,hi", "file:///etc/passwd", "ftp://x.example.com",
    "https://user@vault.example.com", "https://user:pass@vault.example.com", "https://vault.example.com/a@b",
    "https://vault.example.com/?token=abc", "https://vault.example.com/#access_token=abc", "https://vault.example.com?x=1",
    "https://vault example.com", "https://vault.example.com/a b", "https:///nohost", "http:///x", "https:\\\\evil.example.com", "https://",
    `https://x.example.com/${"a".repeat(MAX_URL)}`, "https://vault.example.com/\u0007",
  ];
  for (const u of bad) assert.equal(validateUrl(u).ok, false, JSON.stringify(u));
});

test("addresses: whatever validateUrl accepts also satisfies the database CHECK (and vice versa for the unsafe ones)", () => {
  const sql = /"url" ~ '([^']+)'/.exec(read("prisma/migrations/20261213000000_application_launcher/migration.sql"))![1];
  const re = new RegExp(sql.replace(/\\s/g, "\\s"));
  for (const u of ["https://a.example.com", "http://10.0.0.5:8080/app/x", "https://a.example.com/path-1_2/x%20y"]) {
    const v = validateUrl(u);
    assert.ok(v.ok && re.test(v.url), u);
  }
  for (const u of ["https://u:p@a.example.com/", "https://a.example.com/?t=1", "https://a.example.com/#t", "https://a.example.com/x y", "ftp://a.example.com/"]) assert.equal(re.test(u), false, `database refuses ${u}`);
});

test("insecure (http) addresses are flagged", () => {
  assert.ok(isInsecureUrl("http://10.0.0.5/"));
  assert.ok(!isInsecureUrl("https://vault.example.com/"));
});

// ---- Application input ---------------------------------------------------------------------------------------------

const good = { name: "  Uptime   Kuma ", url: "https://kuma.example.com", description: "  Service   monitoring ", icon: "activity", category: " Engineering ", audience: "listed" };

test("an application is cleaned, keyed and normalised", () => {
  assert.deepEqual(validateApp(good), { ok: true, name: "Uptime Kuma", nameKey: "uptime kuma", url: "https://kuma.example.com/", description: "Service monitoring", icon: "activity", category: "Engineering", everyone: false });
  assert.equal(nameKey("ＶＡＵＬＴ  Warden"), "vault warden", "NFKC folds look-alike forms");
  const open = validateApp({ ...good, audience: "everyone" });
  assert.ok(open.ok && open.everyone);
});

test("defaults: empty description becomes null, empty category General, empty icon the globe", () => {
  const r = validateApp({ ...good, description: "  ", category: "", icon: "" });
  assert.ok(r.ok && r.description === null && r.category === "General" && r.icon === "globe");
});

test("application input limits and refusals", () => {
  const no = (over: Partial<typeof good>) => assert.equal(validateApp({ ...good, ...over }).ok, false, JSON.stringify(over));
  no({ name: "a" }); no({ name: " " }); no({ name: "x".repeat(MAX_NAME + 1) }); no({ name: "bad\u0007name" });
  no({ url: "" }); no({ url: "https://u:p@x.example.com" });
  no({ description: "x".repeat(MAX_DESCRIPTION + 1) }); no({ description: "bad\u0000" });
  no({ icon: "<script>" }); no({ icon: "not-an-icon" });
  no({ category: "x" }); no({ category: "x".repeat(41) }); no({ category: "bad\u0007" });
  no({ audience: "" }); no({ audience: "all" });
  assert.ok(validateApp({ ...good, name: "x".repeat(MAX_NAME) }).ok);
  assert.ok(validateApp({ ...good, description: "x".repeat(MAX_DESCRIPTION) }).ok);
});

test("every icon in the list is accepted, and the stored value is only ever one of them", () => {
  for (const icon of APP_ICONS) assert.ok(validateApp({ ...good, icon }).ok, icon);
});

test("categories reuse the spelling that already exists", () => {
  assert.equal(canonicalCategory("engineering", ["Sales", "Engineering"]), "Engineering");
  assert.equal(canonicalCategory("Finance", ["Sales"]), "Finance");
  assert.deepEqual(categoriesOf([{ category: "sales" }, { category: "Engineering" }, { category: "Sales" }]), ["Engineering", "sales"]);
});

// ---- Rules (grants) ------------------------------------------------------------------------------------------------

test("a rule names a department for department rules and a person for person rules, never both", () => {
  assert.deepEqual(validateGrant({ kind: "DEPARTMENT", departmentId: "d1", userId: "" }), { ok: true, kind: "DEPARTMENT", departmentId: "d1", userId: null });
  assert.deepEqual(validateGrant({ kind: "HEAD", departmentId: "d1", userId: "u1" }), { ok: true, kind: "HEAD", departmentId: "d1", userId: null }, "a stray person is dropped");
  assert.deepEqual(validateGrant({ kind: "USER", departmentId: "d1", userId: "u1" }), { ok: true, kind: "USER", departmentId: null, userId: "u1" }, "a stray department is dropped");
  for (const i of [{ kind: "DEPARTMENT", departmentId: "", userId: "u1" }, { kind: "HEAD", departmentId: " ", userId: "" }, { kind: "USER", departmentId: "d1", userId: "" }, { kind: "ADMIN", departmentId: "d1", userId: "u1" }, { kind: "", departmentId: "", userId: "" }]) {
    assert.equal(validateGrant(i).ok, false, JSON.stringify(i));
  }
});

test("labels and summaries", () => {
  assert.equal(grantLabel({ kind: "DEPARTMENT", department: { name: "Technology" } }), "Everyone in Technology");
  assert.equal(grantLabel({ kind: "HEAD", department: { name: "Technology" } }), "Heads of Technology");
  assert.equal(grantLabel({ kind: "USER", user: { displayName: "Ana" } }), "Ana");
  assert.equal(audienceSummary({ everyone: true, grants: [] }), "Every employee");
  assert.equal(audienceSummary({ everyone: false, grants: [] }), "Nobody yet");
  assert.equal(audienceSummary({ everyone: false, grants: [dept("a")] }), "1 rule");
  assert.equal(audienceSummary({ everyone: false, grants: [dept("a"), one("b")] }), "2 rules");
  assert.equal(outcomeLabel("OPENED", null), "Opened");
  assert.equal(outcomeLabel("DENIED", "disabled"), "Refused: turned off");
  assert.equal(outcomeLabel("DENIED", "no_access"), "Refused: no access");
});

// ---- Search, filter, availability --------------------------------------------------------------------------------

const cards = [
  { name: "GitHub", description: "Source code and reviews", category: "Engineering" },
  { name: "Uptime Kuma", description: "Service monitoring", category: "Engineering" },
  { name: "Vaultwarden", description: "Shared team vault", category: "Security" },
  { name: "Leadfinder", description: null, category: "Sales" },
];

test("search matches name, description and category, every word, ignoring case", () => {
  assert.deepEqual(filterApps(cards, { q: "KUMA" }).map((a) => a.name), ["Uptime Kuma"]);
  assert.deepEqual(filterApps(cards, { q: "team vault" }).map((a) => a.name), ["Vaultwarden"]);
  assert.deepEqual(filterApps(cards, { q: "sales" }).map((a) => a.name), ["Leadfinder"], "category text is searched");
  assert.deepEqual(filterApps(cards, { q: "kuma github" }), [], "all words must match");
  assert.equal(filterApps(cards, { q: "  " }).length, 4);
  assert.equal(filterApps(cards, {}).length, 4);
});

test("category filter is exact and case-insensitive, and combines with search", () => {
  assert.deepEqual(filterApps(cards, { category: "engineering" }).map((a) => a.name), ["GitHub", "Uptime Kuma"]);
  assert.deepEqual(filterApps(cards, { category: "Engineering", q: "monitoring" }).map((a) => a.name), ["Uptime Kuma"]);
  assert.deepEqual(filterApps(cards, { category: "Security", q: "github" }), []);
});

test("availability comes from the linked monitor; no monitor is 'Not monitored', never a fault", () => {
  assert.deepEqual(availability({ status: "UP" }), { key: "up", label: "Available" });
  assert.deepEqual(availability({ status: "DOWN" }), { key: "down", label: "Unavailable" });
  assert.deepEqual(availability({ status: "MAINTENANCE" }), { key: "maintenance", label: "Maintenance" });
  assert.deepEqual(availability({ status: "UNKNOWN" }), { key: "unknown", label: "Status unknown" });
  assert.deepEqual(availability(null), { key: "none", label: "Not monitored" });
  assert.deepEqual(availability(undefined), { key: "none", label: "Not monitored" });
});

// ---- Wiring: what only the source can show -------------------------------------------------------------------------

const adminActions = read("app/admin/apps/actions.ts");

test("every admin action checks for an administrator before it touches data (negative cases, RULES 2.9)", () => {
  const fns = [...adminActions.matchAll(/export async function (\w+)\(formData: FormData\) \{\n([\s\S]*?)\n\}\n/g)];
  assert.deepEqual(fns.map((m) => m[1]).sort(), ["addGrant", "createApp", "deleteApp", "removeGrant", "setAppStatus", "updateApp"]);
  for (const [, name, body] of fns) {
    const firstLine = body.trim().split("\n")[0];
    assert.match(firstLine, /await requireAdmin\(\)/, `${name} starts with requireAdmin`);
  }
});

test("every admin page requires an administrator", () => {
  for (const f of ["app/admin/apps/page.tsx", "app/admin/apps/new/page.tsx", "app/admin/apps/[id]/page.tsx", "app/admin/apps/history/page.tsx"]) {
    assert.ok(read(f).includes("await requireAdmin()"), f);
  }
});

test("every change is audited, and an address never goes into the audit log", () => {
  for (const a of ["launcher_app.create", "launcher_app.update", "launcher_app.enable", "launcher_app.disable", "launcher_app.delete", "launcher_grant.add", "launcher_grant.remove"]) assert.ok(adminActions.includes(`"${a}"`), a);
  assert.ok(!/metadata:[^}]*\burl\b/.test(adminActions), "no url in audit metadata");
});

test("the browser's ids are verified on the server before a rule is saved", () => {
  assert.ok(adminActions.includes("db.department.findUnique") && adminActions.includes('status: "ACTIVE"'));
  assert.ok(adminActions.includes("monitorOrNull"));
});

test("an address that could hold a token is never echoed back into the address bar", () => {
  assert.ok(adminActions.includes('/[?#@]/.test(url)'));
});

test("the launch route re-checks entitlement on the server, records the attempt, and redirects without a Next link", () => {
  const route = read("app/launch/[id]/route.ts");
  assert.ok(route.includes("requireUser()") && route.includes("launchDecision("));
  assert.ok(route.includes('outcome: "OPENED"') && route.includes('outcome: "DENIED"'));
  assert.ok(route.includes('"Cache-Control": "no-store"'));
  assert.ok(!route.includes("NextResponse.redirect(new URL"), "a relative Location, not the container's own host");
  const page = read("app/apps/page.tsx");
  assert.ok(page.includes("visibleApps(") && page.includes('href={`/launch/${a.id}`}') && page.includes('rel="noopener noreferrer"'));
  assert.ok(!page.includes('from "next/link"'), "cards use a plain anchor so a prefetch cannot record an open");
});

test("the launcher stores no credential and never calls an application", () => {
  const credential = /pass(word)?|token|secret|credential|api_?key|hash/i;
  for (const model of ["LauncherApp", "LauncherGrant", "LauncherEvent"]) {
    const bad = schema.fields.filter((f) => f.model === model && credential.test(f.name)).map((f) => f.name);
    assert.deepEqual(bad, [], `${model} has no credential-like column`);
  }
  for (const f of ["lib/launcher.ts", "lib/launcher-ui.tsx", "app/apps/page.tsx", "app/launch/[id]/route.ts", "app/admin/apps/actions.ts"]) {
    const src = read(f).replace(/\/\*[\s\S]*?\*\/|(^|[^:])\/\/.*$/gm, "$1");
    assert.ok(!/\bfetch\(|octokit|axios|node:https?|process\.env/.test(src), `${f} makes no outbound call and reads no environment`);
  }
});

test("navigation: employees reach /apps, administrators reach /admin/apps, and both pages exist", () => {
  const shell = read("lib/shell.tsx");
  assert.match(shell, /<NavItem key="apps" href="\/apps" label="Applications"/);
  assert.match(shell, /user\.systemRole === "ADMIN" \? \[[\s\S]*<NavItem key="admin-apps" href="\/admin\/apps"/);
  for (const f of ["app/apps/page.tsx", "app/admin/apps/page.tsx", "app/admin/apps/new/page.tsx", "app/admin/apps/[id]/page.tsx", "app/admin/apps/history/page.tsx", "app/launch/[id]/route.ts"]) assert.ok(existsSync(new URL(`../${f}`, import.meta.url)), f);
  assert.match(read("lib/shell-client.tsx"), /apps: LayoutGrid/);
});

test("the new pages are not copies of one another (this project has had pages overwritten with another page's copy)", () => {
  const pages = ["app/apps/page.tsx", "app/admin/apps/page.tsx", "app/admin/apps/new/page.tsx", "app/admin/apps/[id]/page.tsx", "app/admin/apps/history/page.tsx"].map(read);
  assert.equal(new Set(pages).size, pages.length);
});

// ---- Schema and migration agree ------------------------------------------------------------------------------------

const migration = read("prisma/migrations/20261213000000_application_launcher/migration.sql");

test("each launcher table's columns in the migration are exactly the scalar fields in schema.prisma", () => {
  for (const model of ["LauncherApp", "LauncherGrant", "LauncherEvent"]) {
    const block = new RegExp(`CREATE TABLE "${model}" \\(([\\s\\S]*?)\\n\\);`).exec(migration)?.[1];
    assert.ok(block, `${model} table in migration`);
    const cols = new Set([...block!.matchAll(/(?:^|,|\n)\s*"(\w+)"\s+(?:TEXT|BOOLEAN|TIMESTAMP|"\w+")/g)].map((m) => m[1]));
    const fields = new Set(schema.fields.filter((f) => f.model === model && !schema.models.has(f.type)).map((f) => f.name));
    assert.deepEqual([...cols].sort(), [...fields].sort(), model);
  }
});

test("migration enums match schema enums and the limits in lib/launcher.ts match the database CHECKs", () => {
  for (const [name, values] of [["LauncherAppStatus", ["ENABLED", "DISABLED"]], ["LauncherGrantKind", ["DEPARTMENT", "HEAD", "USER"]], ["LauncherOutcome", ["OPENED", "DENIED"]]] as const) {
    assert.ok(migration.includes(`CREATE TYPE "${name}" AS ENUM (${values.map((v) => `'${v}'`).join(", ")})`), name);
    assert.ok(read("prisma/schema.prisma").match(new RegExp(`enum ${name} \\{([^}]*)\\}`))![1].split(/\s+/).filter(Boolean).join() === values.join(), `schema enum ${name}`);
  }
  assert.ok(migration.includes(`char_length("name") BETWEEN 2 AND ${MAX_NAME}`));
  assert.ok(migration.includes(`char_length("category") BETWEEN 2 AND 40`));
  assert.ok(migration.includes(`char_length("description") <= ${MAX_DESCRIPTION}`));
  assert.ok(migration.includes(`char_length("url") <= ${MAX_URL}`));
});

test("the one-rule-per-target indexes exist, and the foreign keys keep history when an application is removed", () => {
  assert.ok(/CREATE UNIQUE INDEX "LauncherGrant_app_kind_dept_key"[^;]*WHERE "departmentId" IS NOT NULL;/.test(migration));
  assert.ok(/CREATE UNIQUE INDEX "LauncherGrant_app_user_key"[^;]*WHERE "userId" IS NOT NULL;/.test(migration));
  assert.ok(/"LauncherEvent_appId_fkey"[^;]*ON DELETE SET NULL/.test(migration), "history survives removing an application");
  assert.ok(/"LauncherGrant_appId_fkey"[^;]*ON DELETE CASCADE/.test(migration), "rules go with the application");
  assert.ok(/"LauncherEvent_userId_fkey"[^;]*ON DELETE RESTRICT/.test(migration), "history keeps who");
});

test("reasons the route can record are exactly the ones the database accepts", () => {
  const allowed = /"reason" IN \(([^)]*)\)/.exec(migration)![1].split(",").map((s) => s.trim().replace(/'/g, "")).sort();
  assert.deepEqual(allowed, ["bad_address", "disabled", "no_access"]);
  const route = read("app/launch/[id]/route.ts");
  assert.ok(route.includes('d.reason === "not_found" ? "no_access" : d.reason'), "not_found is mapped; it is never written as-is");
});
