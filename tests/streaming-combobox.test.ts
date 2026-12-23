import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { filterOptions, type ComboOption } from "../lib/combobox";

// UI/UX Phase 7b (docs/UI-UX-AUDIT.md): P3 streaming on Home, and D1's searchable Combobox for long lists.

const read = (p: string) => readFileSync(p, "utf8");

test("P3: Home answers with what needs the viewer first; Company, admin workload and the lower area stream in", () => {
  const page = read("app/page.tsx");
  const home = page.slice(page.indexOf("export default async function Home"), page.indexOf("type Viewer"));
  // The first response waits only on the urgent loaders.
  assert.match(home, /await Promise\.all\(\[mainP, countsP, queueCountsP, deptP\]\)/);
  for (const slow of ["pulseUpdate.findMany", "holiday.findMany", "notification.findMany", "db.user.count", "department.findMany", "groupBy"]) {
    assert.ok(!home.includes(slow), `Home itself no longer waits for ${slow}`);
  }
  assert.match(home, /<Suspense fallback=\{<SectionSkeleton tiles=\{5\} \/>\}><CompanySection user=\{user\} \/><\/Suspense>/);
  assert.match(home, /\{isAdmin && <Suspense fallback=\{<SectionSkeleton tiles=\{2\} table \/>\}><AdminSection todayDate=\{todayDate\} \/><\/Suspense>\}/);
  assert.match(home, /<Suspense fallback=\{<LowerSkeleton \/>\}><LowerArea userId=\{user\.id\} today=\{today\} todayDate=\{todayDate\} \/><\/Suspense>/);
  // The admin section is still counts only, and still only for admins.
  const admin = page.slice(page.indexOf("async function AdminSection"), page.indexOf("async function LowerArea"));
  assert.doesNotMatch(admin, /select: \{ id: true, title/, "no task or project details");
  // Skeletons are hidden from assistive tech.
  assert.match(page, /function SectionSkeleton[\s\S]*?aria-hidden="true"/);
  assert.match(page, /function LowerSkeleton[\s\S]*?aria-hidden="true"/);
});

const opts: ComboOption[] = [
  { value: "1", label: "Aarav Sharma", hint: "Sales" },
  { value: "2", label: "Zoë Fernandes", hint: "Finance" },
  { value: "3", label: "Ravi Kumar", hint: "Operations" },
];

test("D1: the combobox filter matches label and hint, ignores case and accents, and needs every word", () => {
  assert.deepEqual(filterOptions(opts, "").map((o) => o.value), ["1", "2", "3"], "empty query shows everything");
  assert.deepEqual(filterOptions(opts, "  ").map((o) => o.value), ["1", "2", "3"]);
  assert.deepEqual(filterOptions(opts, "zoe").map((o) => o.value), ["2"], "accent-insensitive");
  assert.deepEqual(filterOptions(opts, "SHARMA").map((o) => o.value), ["1"], "case-insensitive");
  assert.deepEqual(filterOptions(opts, "finance").map((o) => o.value), ["2"], "matches the hint");
  assert.deepEqual(filterOptions(opts, "ravi oper").map((o) => o.value), ["3"], "every word, in any field");
  assert.deepEqual(filterOptions(opts, "ravi sales").map((o) => o.value), [], "all words must match");
});

test("D1: the combobox follows the ARIA 1.2 pattern and posts the same field name", () => {
  const src = read("lib/combobox.tsx");
  assert.match(src, /<input type="hidden" name=\{name\} value=\{value\} \/>/, "the server action reads the same name");
  for (const attr of ['role="combobox"', 'aria-autocomplete="list"', "aria-expanded={open}", "aria-controls={listId}", "aria-activedescendant=", "aria-describedby={describedBy}", "aria-invalid={invalid}"]) {
    assert.ok(src.includes(attr), attr);
  }
  assert.match(src, /role="listbox"/);
  assert.match(src, /role="option" aria-selected=/);
  assert.match(src, /setCustomValidity/, "typed text that is not an option blocks the submit");
  assert.match(src, /onMouseDown=\{\(e\) => \{ e\.preventDefault\(\); pick\(o\); \}\}/, "picking happens before blur");
  assert.match(src, /data-field=\{name\}/);
  assert.match(read("lib/action-form.tsx"), /\[data-field="\$\{CSS\.escape\(state\.field\)\}"\]/, "a server error focuses the combobox");
});

test("D1: long people, client and vendor lists use the combobox", () => {
  const sites: [string, string][] = [
    ["lib/sales-invoice-ui.tsx", 'id="clientId" name="clientId"'], ["lib/quotation-ui.tsx", 'id="clientId" name="clientId"'],
    ["app/purchases/[id]/page.tsx", 'id="vendorId" name="vendorId"'], ["app/invoices/new/page.tsx", 'id="vendorId" name="vendorId"'],
    ["app/projects/[id]/page.tsx", 'id="a-user" name="userId"'], ["app/projects/[id]/page.tsx", 'id="own-user" name="ownerId"'],
    ["app/handovers/[id]/page.tsx", 'id="pass-user" name="receiverId"'], ["app/pulse/manage/page.tsx", 'id="contrib-user" name="userId"'],
  ];
  for (const [f, attrs] of sites) {
    const src = read(f);
    assert.ok(src.includes(`<Combobox ${attrs} required`), `${f}: ${attrs}`);
    assert.ok(!src.includes(`<select ${attrs}`), `${f}: the old select is gone`);
  }
  // The quotation form still offers creating the client from the deal.
  assert.match(read("lib/quotation-ui.tsx"), /value: LEAD_CLIENT, label: `Create “\$\{deal\.organizationName\}” from this deal`/);
});
