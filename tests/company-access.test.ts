import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { companyAreas, seesDealDetails } from "../lib/company-access";
import { navGroups, type NavCounts } from "../lib/nav";

const day = (s: string) => new Date(`${s}T00:00:00Z`);
const g = (over = {}) => ({ kind: "ADVISOR", areas: ["DEALS"], endsOn: day("2027-01-10") as Date | null, revokedAt: null as Date | null, ...over });

test("access is live until the end of its last day, and an advisor always has one", () => {
  assert.deepEqual(companyAreas(null, "2027-01-01"), []);
  assert.deepEqual(companyAreas(g(), "2027-01-10"), ["DEALS"]);
  assert.deepEqual(companyAreas(g(), "2027-01-11"), []);
  assert.deepEqual(companyAreas(g({ revokedAt: new Date() }), "2027-01-01"), []);
  assert.deepEqual(companyAreas(g({ endsOn: null }), "2027-01-01"), []);
  assert.deepEqual(companyAreas(g({ kind: "FOUNDER", endsOn: null, areas: ["WORK", "PROJECTS", "DEALS", "SALARIES"] }), "2027-01-01"), ["WORK", "PROJECTS", "DEALS"], "an unknown area gives nothing");
  assert.deepEqual([seesDealDetails(g()), seesDealDetails(g({ kind: "FOUNDER" }))], [false, true]);
});

test("the overview reads no pay, HR, finance or private text, and no other rule knows about it", () => {
  const src = readFileSync("lib/company-view-server.ts", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.doesNotMatch(src, /salary|payslip|leaveRequest|employeeDocument|expense|invoice|peopleCase|performanceReview/i);
  assert.doesNotMatch(src, /\b(title|description|note|healthNote|lostReason|contactName|contactEmail|contactPhone|email): true/);
  for (const f of ["lib/tasks.ts", "lib/projects.ts", "lib/lead-stages.ts", "lib/permissions.ts", "lib/search.ts"]) assert.doesNotMatch(readFileSync(f, "utf8"), /company-access|companyAccess/, f);
});

test("the page checks first, and the menu shows it only to those who hold it", () => {
  const page = readFileSync("app/company/page.tsx", "utf8");
  assert.ok(page.indexOf('redirect("/")') < page.indexOf("loadWork()"));
  const has = (companyOverview: boolean) => navGroups({ id: "u", systemRole: "ADMIN", memberships: [] } as Parameters<typeof navGroups>[0], false, { companyOverview } as NavCounts).some((x) => x.items.some((i) => i.href === "/company"));
  assert.deepEqual([has(true), has(false)], [true, false], "an administrator does not get it by role");
});
