import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { navGroups, type NavCounts } from "../lib/nav";

const m = (slug: string, type = "MEMBER") => ({ departmentId: `d-${slug}`, type, department: { slug } });
const v = (systemRole: string, ...ms: ReturnType<typeof m>[]) => ({ id: "u1", systemRole, memberships: ms });
const none: NavCounts = { unread: 0, awaitingHandovers: 0, openCaseItems: 0, assignedService: 0, renewalsAttention: 0, openIncidents: 0, pulseReview: 0, ownDocs: 0, ownSalary: 0, meetingsNeedOutcome: 0 };
const links = (u: ReturnType<typeof v>, isHead = false, c: NavCounts = none) => navGroups(u, isHead, c).flatMap((g) => g.items.map((i) => i.href));
const labels = (u: ReturnType<typeof v>, isHead = false) => navGroups(u, isHead, none).map((g) => g.label);

const SALES = "sales-and-marketing", TECH = "technology", FIN = "finance-and-administration", OPS = "operations", HR = "human-resources";

const everyone = [
  v("MEMBER"), v("ADMIN"), v("MEMBER", m(SALES)), v("MEMBER", m(SALES, "HEAD")), v("MEMBER", m(TECH)), v("MEMBER", m(TECH, "HEAD")),
  v("MEMBER", m(FIN, "HEAD")), v("MEMBER", m(OPS, "HEAD")), v("MEMBER", m(HR, "HEAD")), v("ADMIN", m(FIN, "HEAD"), m(TECH, "HEAD"), m(SALES, "HEAD")),
];

test("no dead links: every sidebar link, for every kind of viewer, points at a page that exists", () => {
  const seen = new Set<string>();
  for (const u of everyone) for (const h of links(u, true, { ...none, ownDocs: 1, openCaseItems: 1 })) seen.add(h);
  assert.ok(seen.size > 30, "covered the whole menu");
  for (const h of seen) assert.ok(existsSync(h === "/" ? "app/page.tsx" : `app${h}/page.tsx`), `${h} has no page`);
});

test("no link appears twice, and keys are unique, for a viewer who sees everything", () => {
  const all = navGroups(v("ADMIN", m(FIN, "HEAD"), m(TECH, "HEAD"), m(SALES, "HEAD"), m(HR, "HEAD")), true, { ...none, ownDocs: 1, openCaseItems: 1 }).flatMap((g) => g.items);
  assert.equal(new Set(all.map((i) => i.href)).size, all.length, "hrefs");
  assert.equal(new Set(all.map((i) => i.key)).size, all.length, "keys");
});

test("grouped by journey, in order; groups with nothing for this viewer are dropped", () => {
  assert.deepEqual(labels(v("ADMIN", m(FIN, "HEAD"), m(TECH, "HEAD"), m(SALES, "HEAD")), true), [null, "Deals", "Delivery", "Money", "People", "Company", "Admin"]);
  assert.deepEqual(labels(v("MEMBER")), [null, "Delivery", "Money", "People", "Company"], "a plain employee has no Deals or Admin group");
  for (const u of everyone) for (const g of navGroups(u, false, none)) assert.ok(g.items.length > 0, "no empty group");
});

test("Deals: Leads for Sales, Pipeline summary for the Sales or Management head, quotations and clients for Finance readers", () => {
  assert.ok(links(v("MEMBER", m(SALES))).includes("/leads"));
  assert.ok(!links(v("MEMBER", m(SALES))).includes("/pipeline"));
  assert.ok(links(v("MEMBER", m(SALES, "HEAD"))).includes("/pipeline"));
  assert.ok(links(v("MEMBER", m("management", "HEAD"))).includes("/pipeline"));
  for (const h of ["/quotations", "/clients", "/sales-invoices", "/invoices"]) {
    assert.ok(links(v("MEMBER", m(FIN, "HEAD"))).includes(h), h);
    assert.ok(!links(v("MEMBER", m(SALES, "HEAD"))).includes(h), `${h} hidden from Sales`);
    assert.ok(!links(v("MEMBER")).includes(h), `${h} hidden from a plain employee`);
  }
});

test("Technology links need the Technology department; the Administrator role grants nothing but the Admin group (RULES 2.7)", () => {
  for (const h of ["/assets", "/incidents", "/releases"]) {
    assert.ok(links(v("MEMBER", m(TECH))).includes(h), h);
    assert.ok(!links(v("MEMBER", m(SALES))).includes(h), h);
    assert.ok(!links(v("ADMIN")).includes(h), `${h} hidden from the bare Administrator`);
  }
  const admin = links(v("ADMIN"));
  for (const h of ["/admin/users", "/admin/access", "/admin/audit", "/admin/backups"]) assert.ok(admin.includes(h), h);
  for (const h of ["/leads", "/pipeline", "/sales-invoices", "/quotations", "/hr", "/vendors", "/assets"]) assert.ok(!admin.includes(h), `${h} hidden from the bare Administrator`);
  assert.ok(!links(v("MEMBER", m(TECH, "HEAD")), true).some((h) => h.startsWith("/admin")), "department heads get no Admin links");
});

test("conditional People links: own documents and checklist items appear only when there is something", () => {
  assert.ok(!links(v("MEMBER")).includes("/documents"));
  assert.ok(links(v("MEMBER"), false, { ...none, ownDocs: 2 }).includes("/documents"));
  assert.ok(!links(v("MEMBER")).includes("/checklists"));
  assert.ok(links(v("MEMBER"), false, { ...none, openCaseItems: 1 }).includes("/checklists"));
  assert.ok(links(v("MEMBER"), true).includes("/department"), "department heads see My department");
  assert.ok(!links(v("MEMBER"), false).includes("/department"));
});

test("counts stay on their links", () => {
  const items = navGroups(v("MEMBER", m(TECH)), false, { ...none, awaitingHandovers: 3, unread: 5, openIncidents: 2, assignedService: 1 }).flatMap((g) => g.items);
  const by = (k: string) => items.find((i) => i.key === k)?.count;
  assert.equal(by("handovers"), 3);
  // Notifications live in the top bar (bell + unread badge), not repeated in the sidebar (UI-UX-AUDIT N5).
  assert.equal(items.find((i) => i.key === "notifications"), undefined);
  assert.equal(items.find((i) => i.key === "settings"), undefined);
  assert.equal(by("incidents"), 2);
  assert.equal(by("service"), 1);
});

test("the shell draws navGroups and keeps no menu of its own", () => {
  const shell = readFileSync("lib/shell.tsx", "utf8");
  assert.ok(shell.includes("navGroups("));
  assert.doesNotMatch(shell, /<NavItem key="/, "no hand-written NavItem list in the shell");
});

test("Admin starts collapsed; every other labelled group starts open (UI-UX-AUDIT N1)", () => {
  const gs = navGroups(v("ADMIN", m(FIN, "HEAD"), m(TECH, "HEAD"), m(SALES, "HEAD")), true, none);
  assert.equal(gs.find((g) => g.label === "Admin")?.collapsed, true);
  for (const g of gs.filter((x) => x.label !== "Admin")) assert.ok(!g.collapsed, `${g.label} open by default`);
  assert.match(readFileSync("lib/shell.tsx", "utf8"), /<NavSection /, "labelled groups render as NavSection");
});

test("each sidebar icon means one thing: no icon is shared by unrelated links (UI-UX-AUDIT N3)", () => {
  const all = navGroups(v("ADMIN", m(FIN, "HEAD"), m(TECH, "HEAD"), m(SALES, "HEAD"), m(HR, "HEAD"), m(OPS, "HEAD")), true, { ...none, ownDocs: 1, openCaseItems: 1 }).flatMap((g) => g.items);
  const byIcon = new Map<string, string[]>();
  for (const i of all) byIcon.set(i.icon, [...(byIcon.get(i.icon) ?? []), i.key]);
  for (const [icon, keys] of byIcon) assert.equal(keys.length, 1, `icon ${icon} is shared by ${keys.join(", ")}`);
});
