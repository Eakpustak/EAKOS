import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { PERMISSIONS, AREAS, can, grantedKeys, groupedByArea, permissionByKey, standardRoles, MISSING_ROLES, type PermViewer } from "../lib/permissions";

let n = 0;
const dept = (slug: string, type: "HEAD" | "MEMBER") => ({ departmentId: `d-${slug}`, type, department: { slug } });
const person = (systemRole: "ADMIN" | "MEMBER", ...m: ReturnType<typeof dept>[]): PermViewer & { id: string } => ({ id: `u${++n}`, systemRole, memberships: m });
const SLUGS = { hr: "human-resources", fin: "finance-and-administration", ops: "operations", tech: "technology", sales: "sales-and-marketing", mgmt: "management" };
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

test("catalogue: keys are unique, well-formed and in a known area", () => {
  const keys = PERMISSIONS.map((p) => p.key);
  assert.equal(new Set(keys).size, keys.length, "duplicate key");
  for (const p of PERMISSIONS) {
    assert.match(p.key, /^[a-z]+(\.[a-z_]+){1,2}$/, p.key);
    assert.ok(AREAS.includes(p.area), p.key);
    assert.ok(p.label.length > 5 && p.who.length > 5, p.key);
    assert.equal(p.key.split(".")[0] === p.area || p.area === "technology" || ["sales", "hr", "work", "tech"].includes(p.key.split(".")[0]), true, p.key);
  }
  assert.equal(permissionByKey("__proto__"), undefined);
  assert.equal(permissionByKey("nope"), undefined);
  assert.equal(groupedByArea().reduce((s, g) => s + g.items.length, 0), PERMISSIONS.length, "every permission is shown under an area");
});

test("an unknown key is never allowed", () => {
  const admin = person("ADMIN");
  for (const k of ["", "nope", "admin", "__proto__", "constructor", "admin.users.manage "]) assert.equal(can(admin, k), false, k);
});

test("record-level permissions have no role-level answer, even for everyone", () => {
  const everyone = [person("ADMIN"), person("MEMBER", dept(SLUGS.hr, "HEAD")), person("MEMBER", dept(SLUGS.tech, "HEAD"))];
  for (const p of PERMISSIONS.filter((x) => x.check === null)) {
    assert.ok(p.key.startsWith("work."), p.key);
    for (const u of everyone) assert.equal(can(u, p.key), false, p.key);
  }
});

test("a plain member with no departments is granted nothing", () => {
  assert.deepEqual(grantedKeys(person("MEMBER")), []);
});

test("a plain member of a department (not head) gets only what membership gives", () => {
  const sales = grantedKeys(person("MEMBER", dept(SLUGS.sales, "MEMBER")));
  assert.deepEqual(sales.sort(), ["sales.leads.create", "sales.leads.read"].sort());
  const tech = grantedKeys(person("MEMBER", dept(SLUGS.tech, "MEMBER"))).sort();
  assert.deepEqual(tech, ["tech.assets.read", "tech.incidents.read", "tech.incidents.report", "tech.releases.create", "tech.releases.read", "tech.team.member"].sort());
  for (const slug of [SLUGS.hr, SLUGS.fin, SLUGS.ops, SLUGS.mgmt]) assert.deepEqual(grantedKeys(person("MEMBER", dept(slug, "MEMBER"))), [], slug);
});

test("RULES 2.7: the Administrator role alone grants administration and two named exceptions, no private records", () => {
  const got = grantedKeys(person("ADMIN")).sort();
  const admin = PERMISSIONS.filter((p) => p.key.startsWith("admin.")).map((p) => p.key);
  // hr.leave_types.manage is configuration (type names, quotas, day count), not anyone's record: the user chose that an Administrator sets it up.
  // people.equipment.manage is the equipment register (laptops, phones), not an HR record.
  assert.deepEqual(got, [...admin, "content.author", "content.polls.manage", "content.publish_company", "hr.leave_types.manage", "people.equipment.manage", "people.inactive.read"].sort());
  for (const k of got.filter((x) => x !== "hr.leave_types.manage")) assert.ok(!/^(hr|finance|tech|sales|operations)\./.test(k), `Administrator must not reach ${k}`);
});

test("department heads get their own area and nothing from an unrelated one", () => {
  const expect: Record<string, RegExp> = {
    [SLUGS.hr]: /^(hr|people|content\.(author|polls\.manage))/, [SLUGS.fin]: /^finance\.|^operations\.(vendors|renewals)\.read$|^content\.(author|polls\.manage)$/, [SLUGS.ops]: /^operations\.|^people\.equipment\.manage$|^finance\.records\.read$|^content\.(author|polls\.manage)$/,
    [SLUGS.tech]: /^tech\.|^content\.(author|polls\.manage)$/, [SLUGS.sales]: /^sales\.|^content\.(author|polls\.manage)$/, [SLUGS.mgmt]: /^content\.|^sales\.pipeline\.read$/,
  };
  for (const [slug, re] of Object.entries(expect)) {
    const got = grantedKeys(person("MEMBER", dept(slug, "HEAD")));
    assert.ok(got.length > 0, slug);
    // Every department head may read the activity of their own department (people.presence.read); the scope itself is by department id, tested in presence.test.ts.
    for (const k of got.filter((x) => x !== "people.presence.read")) assert.match(k, re, `${slug} head got ${k}`);
    assert.ok(got.includes("people.presence.read"), `${slug} head reads own department's activity`);
    assert.ok(!got.some((k) => k.startsWith("admin.")), "no head is an administrator");
  }
});

test("specific rules the application depends on", () => {
  const hrHead = person("MEMBER", dept(SLUGS.hr, "HEAD"));
  const hrMember = person("MEMBER", dept(SLUGS.hr, "MEMBER"));
  const financeHead = person("MEMBER", dept(SLUGS.fin, "HEAD"));
  const opsHead = person("MEMBER", dept(SLUGS.ops, "HEAD"));
  const mgmtHead = person("MEMBER", dept(SLUGS.mgmt, "HEAD"));
  const salesHead = person("MEMBER", dept(SLUGS.sales, "HEAD"));
  const salesMember = person("MEMBER", dept(SLUGS.sales, "MEMBER"));
  assert.ok(can(hrHead, "hr.documents.read_all") && !can(hrMember, "hr.documents.read_all"), "private documents: HR head only");
  assert.ok(can(hrHead, "people.inactive.read") && !can(hrMember, "people.inactive.read"));
  assert.ok(can(financeHead, "finance.records.manage") && !can(opsHead, "finance.records.manage"), "Operations reads, Finance manages");
  assert.ok(can(opsHead, "finance.records.read") && can(opsHead, "operations.vendors.manage"));
  assert.ok(can(mgmtHead, "content.publish_company") && !can(financeHead, "content.publish_company"));
  assert.ok(can(financeHead, "content.author"), "any department head may write drafts");
  assert.ok(can(salesHead, "sales.leads.read_all") && !can(salesMember, "sales.leads.read_all") && can(salesMember, "sales.leads.read"));
  assert.ok(can(mgmtHead, "sales.pipeline.read") && can(salesHead, "sales.pipeline.read") && !can(salesMember, "sales.pipeline.read"));
});

test("a head of the wrong department is not a head of Technology (slug is what counts)", () => {
  const u = person("MEMBER", { departmentId: "d-technology", type: "HEAD", department: { slug: "other" } });
  assert.deepEqual(grantedKeys(u).sort(), ["content.author", "content.polls.manage", "people.presence.read"], "head of something, but not Technology");
});

test("a membership without its department loaded grants nothing (fails closed)", () => {
  const u = person("MEMBER", { departmentId: "d1", type: "HEAD", department: null } as never);
  assert.deepEqual(grantedKeys(u).sort(), ["content.author", "content.polls.manage", "people.presence.read"], "presence scope is by department id, which needs no slug");
  assert.equal(can(u, "tech.assets.read"), false);
});

test("standard roles are derived, Employee is universal, Super Admin does not exist", () => {
  assert.deepEqual(standardRoles(person("MEMBER")), ["Employee"]);
  assert.deepEqual(standardRoles(person("ADMIN")), ["Administrator", "Employee"]);
  assert.deepEqual(standardRoles(person("MEMBER", dept(SLUGS.hr, "HEAD"))), ["HR", "Project Manager", "Employee"]);
  assert.deepEqual(standardRoles(person("MEMBER", dept(SLUGS.fin, "HEAD"))), ["Finance", "Project Manager", "Employee"]);
  assert.deepEqual(standardRoles(person("MEMBER", dept(SLUGS.hr, "MEMBER"))), ["Employee"], "membership alone is not a role");
  assert.deepEqual([...MISSING_ROLES], ["Super Admin"]);
  for (let i = 0; i < 5; i++) assert.ok(!standardRoles(person(i % 2 ? "ADMIN" : "MEMBER")).includes("Super Admin" as never));
});

// ---- the page and its wiring --------------------------------------------------------------------------------

test("the Access page is admin only, read-only and takes no write path", () => {
  const src = read("app/admin/access/page.tsx");
  assert.match(src, /await requireAdmin\(\)/);
  assert.ok(src.indexOf("requireAdmin()") < src.indexOf("db."), "guard runs before any query");
  assert.doesNotMatch(src, /\.(create|update|delete|upsert|createMany|updateMany|deleteMany)\(/, "no writes");
  assert.doesNotMatch(src, /"use server"|from "\.\.?\/actions"/);
  assert.doesNotMatch(src, /passwordHash|email/, "no credentials or contact details are selected");
  assert.equal(src.split('status: "ACTIVE"').length - 1, 2, "both the picker and the lookup are limited to active people");
});

test("the nav link sits under Administration only, and the page exists", () => {
  const shell = read("lib/nav.ts");
  const adminBlock = shell.slice(shell.indexOf('label: "Admin"'));
  assert.ok(adminBlock.includes('"/admin/access"'));
  assert.equal(shell.split('"/admin/access"').length - 1, 1);
  assert.ok(read("lib/shell-client.tsx").includes("access: ShieldCheck"));
});

test("every admin-only page and action file still calls requireAdmin first", () => {
  const files: string[] = [];
  const walk = (d: string) => { for (const f of readdirSync(join(process.cwd(), d))) { const p = join(d, f); statSync(join(process.cwd(), p)).isDirectory() ? walk(p) : /\.(ts|tsx)$/.test(f) && files.push(p); } };
  walk("app/admin");
  assert.ok(files.length >= 10);
  for (const f of files) {
    const src = read(f);
    if (/export default async function|export async function/.test(src)) assert.match(src, /requireAdmin\(\)/, f);
  }
});

test("catalogue and enforcement agree: each permission's predicate is imported from the module that enforces it", () => {
  const src = read("lib/permissions.ts");
  for (const mod of ["leads", "documents", "leave", "holidays", "checklists", "hub", "expenses", "finance-records", "doc-template", "vendors", "renewals", "assets", "incidents", "releases", "pipeline", "employees", "salary", "presence"]) {
    assert.ok(src.includes(`from "./${mod}"`), mod);
  }
  assert.doesNotMatch(src, /from "\.\/(db|auth)"|prisma/, "the catalogue stays pure");
  assert.doesNotMatch(src, /m\.department\?\.slug|slug ===/, "no department rule is re-implemented here");
});

// ---- drift guard: a new role-level predicate must be added to the catalogue (or named here as record-level) -------

const RECORD_LEVEL = new Set([
  // Decided per record by the project lifecycle and by the assignment policy (department membership), not by role.
  "canAccessMeeting", "canManageMeeting", "canRespond", "canEditMeeting", "canCancelMeeting", "canCompleteMeeting", "canMarkMissed", "canAddTask", "canChangeMembers", "canAssignInto", "canReassignTask", "canAcknowledge", "canSetReviewer", "canSendForReview", "canDecideReview", "canAskToConfirm", "canDecideFor", "canCloseRisk", "canAskFeasibility", "canAnswerFeasibility", "canForecast", "canApproveRequests", "canDecideStep", "canSplitTask", "canSetHelpers", "canWritePulse", "canEditPulse",
  // decided on a loaded record (owner, assignee, member), so the catalogue lists them as `work.*` with no role-level answer
  "canAccessLead", "canManageLead", "canHandOverLead", "canAccessProject", "canManageProject", "canCreateFromHandover", "canAccessTask",
  "canAccessHandover", "canReadDocument", "canManageDocuments", "canViewProfile", "canViewLeave", "canViewExpense", "canViewPurchase",
  "canViewService", "canViewCase", "canOwnItem", "canAssign", "canAssignRole", "canConvert", "canAssignIncident", "canReadItem", "canRemoveAttachment", "canSeeResults",
  "canEditItem", "canManageItem", "canPublishItem", "canPublishTo", "canEditInvoice", "canEditQuotation",
  // V3: decided on a loaded lead (owner or Sales head, and its stage); listed in the catalogue as work.quotations.draft. Send, accept and convert stay finance.records.manage
  "canQuoteLead", "canReadDealQuotation", "canEditDealQuotation",
  // V3 slice 2.2: the union of the lead, handover, project and invoice rules on a loaded deal; grants nothing of its own
  "canAccessDeal",
  // helpers that are not permissions
  "canOpen", "canonicalCategory", "canTakeHandover",
]);
// Same predicate under a second name (aliases the catalogue already covers through the original).
const ALIASES = new Set(["canManageSales", "canViewSales", "canManageQuotes", "canViewQuotes", "isDocHrHead", "isHrHead", "isFinanceHead", "isTechHead", "isTechMember", "isSalesHead", "isSalesMember", "isOperationsHead", "isManagementHead", "isHandlingHead", "isHandler"]);

test("drift: every exported can*/manage predicate in lib/ is in the catalogue or named as record-level", () => {
  const cat = read("lib/permissions.ts");
  const missing: string[] = [];
  for (const f of readdirSync(join(process.cwd(), "lib")).filter((x) => /\.tsx?$/.test(x) && x !== "permissions.ts")) {
    for (const m of read(`lib/${f}`).matchAll(/^export (?:function|const) (can[A-Z]\w*)/gm)) {
      const name = m[1];
      if (RECORD_LEVEL.has(name) || ALIASES.has(name) || cat.includes(name)) continue;
      missing.push(`${f}: ${name}`);
    }
  }
  assert.deepEqual(missing, [], "add these to lib/permissions.ts (or RECORD_LEVEL here if decided per record)");
});

// ---- RBAC slice 3: vendors and renewals are enforced THROUGH the catalogue -----------------------------------

import { canManageVendors, canViewVendors } from "../lib/vendors";
import { canManageRenewals, canViewRenewals } from "../lib/renewals";

test("vendors and renewals: can() agrees with the original predicates for every kind of person", () => {
  const people = [person("MEMBER"), person("ADMIN"), ...Object.values(SLUGS).flatMap((s) => [person("MEMBER", dept(s, "HEAD")), person("MEMBER", dept(s, "MEMBER"))]), person("MEMBER", dept(SLUGS.ops, "HEAD"), dept(SLUGS.fin, "MEMBER"))];
  for (const u of people) {
    assert.equal(can(u, "operations.vendors.read"), canViewVendors(u));
    assert.equal(can(u, "operations.vendors.manage"), canManageVendors(u));
    assert.equal(can(u, "operations.renewals.read"), canViewRenewals(u));
    assert.equal(can(u, "operations.renewals.manage"), canManageRenewals(u));
  }
});

test("vendor and renewal pages and actions gate with can(), never a role name, and every gate comes before any query", () => {
  const files: string[] = [];
  const walk = (d: string) => { for (const f of readdirSync(join(process.cwd(), d))) { const p = join(d, f); statSync(join(process.cwd(), p)).isDirectory() ? walk(p) : /\.(ts|tsx)$/.test(f) && files.push(p); } };
  walk("app/vendors"); walk("app/renewals");
  for (const f of files.filter((x) => /(page|actions)\.tsx?$/.test(x))) {
    const src = read(f);
    assert.match(src, /can\(user, "operations\.(vendors|renewals)\.(read|manage)"\)/, f);
    assert.doesNotMatch(src, /\b(canViewVendors|canManageVendors|canViewRenewals|canManageRenewals|systemRole)\b/, `${f} must use the catalogue`);
    assert.match(src, /import \{ can \} from "@\/lib\/permissions"/, f);
    assert.ok(!/import \{\s*\} from/.test(src), `${f} has an empty import`);
  }
});

// ---- RBAC slice 4: the whole application gates through the catalogue ---------------------------------------------

const walkFiles = (d: string, out: string[] = []): string[] => { for (const f of readdirSync(join(process.cwd(), d))) { const p = join(d, f); statSync(join(process.cwd(), p)).isDirectory() ? walkFiles(p, out) : /\.(ts|tsx)$/.test(f) && out.push(p); } return out; };

test("every can(user, \"key\") in app/ and the sidebar names a real catalogue key (a typo would silently deny everyone)", () => {
  const files = [...walkFiles("app"), "lib/shell.tsx", "lib/nav.ts"];
  let found = 0;
  for (const f of files) for (const m of read(f).matchAll(/\bcan\((\w+(?:\.\w+)?), "([^"]+)"\)/g)) {
    found++;
    const p = permissionByKey(m[2]);
    assert.ok(p, `${f}: unknown permission "${m[2]}"`);
    assert.notEqual(p.check, null, `${f}: "${m[2]}" is record-level and cannot be used with can()`);
  }
  assert.ok(found >= 100, `expected the whole app to use can(); found ${found}`);
});

const ROLE_PREDICATES = ["canViewAssets", "canManageAssets", "canViewIncidents", "canReportIncident", "canViewReleases", "canCreateRelease", "isTechHead", "isTechMember", "canViewRecords", "canManageRecords", "canManageTemplate", "canViewSales", "canManageSales", "canViewQuotes", "canManageQuotes", "isFinanceHead", "isDocHrHead", "isHrHead", "canManageHolidays", "canManageCases", "isSalesMember", "isSalesHead", "canCreateLead", "canViewPipelineSummary", "canAuthor", "canPublishCompanyWide", "canSeeInactive", "canManageLauncher", "canViewVendors", "canManageVendors", "canViewRenewals", "canManageRenewals", "canManageSalary", "canViewTeamPresence"];

test("app/ and the sidebar no longer call a role-level predicate directly; they ask the catalogue", () => {
  const re = new RegExp(`\\b(${ROLE_PREDICATES.join("|")})\\b`);
  for (const f of [...walkFiles("app"), "lib/shell.tsx", "lib/nav.ts"]) assert.doesNotMatch(read(f), re, `${f} should use can(user, "<permission>")`);
});

test("every role-level permission is used at least once by a page, an action or the sidebar (no dead catalogue rows)", () => {
  const all = [...walkFiles("app"), "lib/shell.tsx", "lib/nav.ts"].map(read).join("\n");
  const unused = PERMISSIONS.filter((p) => p.check !== null && !all.includes(`"${p.key}"`)).map((p) => p.key);
  // Enforced by requireAdmin() on admin pages, or inside lib modules that pages call (hub publish rules, expense queues, record-level checks), so no direct page gate exists for them.
  const OK = new Set(["hr.documents.manage", "tech.incidents.assign", "content.publish_company", "finance.expenses.read_all", "tech.team.member", "admin.users.manage", "admin.audit.read", "admin.backups.read", "admin.email.manage", "admin.project_roles.manage", "admin.access.read", "finance.records.manage"]);
  assert.deepEqual(unused.filter((k) => !OK.has(k)), []);
});
