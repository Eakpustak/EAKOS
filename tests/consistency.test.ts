import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

// UI/UX Phase 7 (docs/UI-UX-AUDIT.md §2-§6): tab titles, one spacing scale, motion tokens, confirmed destructive actions,
// a full pager, and empty states that offer the next step.

const read = (p: string) => readFileSync(p, "utf8");
const walk = (dir: string, name: RegExp, out: string[] = []): string[] => {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) walk(p, name, out);
    else if (name.test(e)) out.push(p);
  }
  return out;
};
const pages = walk("app", /^page\.tsx$/);
const hasTitle = (src: string) => /export (const metadata\b|async function generateMetadata|function generateMetadata)/.test(src);

test("A7: every page has its own tab title (the layout's template adds the product name)", () => {
  assert.ok(pages.length > 100, "found the pages");
  for (const p of pages) {
    const src = read(p);
    if (/^["']use client["']/.test(src.trim())) {
      // Client pages cannot export metadata; their segment's layout gives the title.
      assert.ok(hasTitle(read(join(p, "..", "layout.tsx"))), `${p}: client page needs a layout with metadata`);
    } else {
      assert.ok(hasTitle(src), `${p} exports metadata`);
    }
  }
  assert.match(read("app/layout.tsx"), /template: "%s · EAK PUSTAK"/);
});

test("A7: detail pages use a fixed type title, so a record's name never reaches the tab before the page checks access", () => {
  for (const p of pages.filter((f) => /\[[^\]]+\]/.test(f))) {
    const src = read(p);
    if (/generateMetadata/.test(src) || /print|password-reset/.test(p)) continue; // print pages and the reset link set their own metadata
    assert.match(src, /export const metadata = \{ title: "[^"$`{}]+" \};/, `${p} has a literal title`);
  }
});

test("F3/D2: the common inline spacing styles are gone; the utilities use the spacing tokens", () => {
  const banned = [
    `style={{ marginTop: "1rem" }}`, `style={{ marginBottom: "1rem" }}`, `style={{ maxWidth: "32rem" }}`, `style={{ whiteSpace: "pre-line" }}`,
    `style={{ marginBottom: "1.5rem" }}`, `style={{ marginTop: ".75rem" }}`, `style={{ marginTop: 0 }}`, `style={{ marginTop: "1.5rem" }}`,
    `style={{ height: "6rem" }}`, `style={{ height: "2rem", width: "14rem", marginBottom: "1.5rem" }}`,
  ];
  for (const f of [...walk("app", /\.tsx$/), ...walk("lib", /\.tsx$/)]) {
    const src = read(f);
    for (const b of banned) assert.ok(!src.includes(b), `${f} still has ${b}`);
    assert.doesNotMatch(src, /<h className=/, `${f}: a codemod never splits a heading tag`);
  }
  const css = read("app/globals.css");
  for (const t of ["--space-1", "--space-4", "--space-6", "--space-8"]) assert.ok(css.includes(`${t}:`), `token ${t}`);
  assert.match(css, /\.mt-4 \{ margin-top: var\(--space-4\) !important; \}/);
  // m-0 must come before the one-sided utilities, so "m-0 mb-3" keeps its bottom margin.
  assert.ok(css.indexOf(".m-0 {") < css.indexOf(".mb-3 {"), "m-0 is declared before mb-3");
});

test("D3: motion uses the duration and easing tokens, exits are quicker than entrances, all behind reduced-motion", () => {
  const css = read("app/globals.css");
  assert.match(css, /--dur-fast: 120ms; --dur-med: 180ms; --dur-exit: 100ms;/);
  assert.doesNotMatch(css, /transition: background-color \.12s/, "no hard-coded .12s");
  assert.match(css, /\.sidebar \{ transition: transform var\(--dur-exit\)/);
  // Every transition or animation declaration sits inside a prefers-reduced-motion: no-preference block.
  const lines = css.split("\n");
  let depth = 0; let guardDepth = -1;
  for (const [i, line] of lines.entries()) {
    if (/@media \(prefers-reduced-motion: no-preference\)/.test(line)) guardDepth = depth;
    if (/\b(transition|animation):/.test(line)) assert.ok(guardDepth >= 0, `line ${i + 1} animates outside the reduced-motion guard: ${line.trim()}`);
    for (const ch of line) { if (ch === "{") depth++; else if (ch === "}") { depth--; if (depth === guardDepth) guardDepth = -1; } }
  }
});

test("F4: the sign-in panel and sidebar hovers use the sidebar tokens, not hex values", () => {
  const css = read("app/globals.css");
  const aside = css.split("\n").filter((l) => l.startsWith(".auth-aside") && !l.includes(".logo-plate")).join("\n");
  assert.doesNotMatch(aside, /#[0-9a-f]{3,6}\b/i, "no hex in .auth-aside rules (the logo plate stays white on purpose)");
  assert.doesNotMatch(css, /\.nav a:hover \{[^}]*#fff/);
});

test("F5: one-click destructive actions ask first", () => {
  const cases: [string, RegExp][] = [
    ["app/purchases/[id]/page.tsx", /<ConfirmSubmit danger[^>]*label="Cancel request"/],
    ["app/leave/[id]/page.tsx", /<ConfirmSubmit danger[^>]*label="Cancel request"/],
    ["app/service-requests/[id]/page.tsx", /<ConfirmSubmit danger[^>]*label="Cancel request"/],
    ["app/handovers/[id]/page.tsx", /<ConfirmSubmit danger[^>]*label="Cancel handover"/],
    ["app/expenses/[id]/page.tsx", /<ConfirmSubmit danger[^>]*label="Cancel expense"/],
    ["app/projects/[id]/page.tsx", /<ConfirmSubmit danger name="to" value="REMOVE"/],
    ["app/projects/[id]/page.tsx", /<ConfirmSubmit danger ariaLabel=\{`Remove \$\{r\.name\}`\}/],
    ["app/salary/payslips/[id]/page.tsx", /<ConfirmSubmit danger[^>]*label="Discard draft"/],
    ["app/tasks/recurring/page.tsx", /<ConfirmSubmit danger label="Delete"/],
    ["app/timesheets/page.tsx", /<ConfirmSubmit danger label="Remove"/],
    ["app/clients/page.tsx", /<ConfirmSubmit danger label="Deactivate"/],
    ["app/polls/page.tsx", /<ConfirmSubmit label="Close now"/],
  ];
  for (const [f, re] of cases) assert.match(read(f), re, f);
  // No plain submit button is labelled with a destructive verb and nothing else: those need a dialog or a typed reason.
  for (const f of [...walk("app", /\.tsx$/), ...walk("lib", /\.tsx$/)]) {
    assert.doesNotMatch(read(f), /<SubmitButton[^>]*>(Delete|Remove|Cancel request|Cancel handover|Cancel expense|Discard draft|Deactivate|Close now)<\/SubmitButton>/, f);
  }
  // The confirming button carries name/value, so forms whose buttons choose the action still work.
  assert.match(read("lib/confirm.tsx"), /<button type="submit" name=\{name\} value=\{value\}/);
});

test("D5: the pager has First and Last beyond two pages, and marks the current page", () => {
  const src = read("lib/list-ui.tsx");
  assert.match(src, /pages > 2 && \(page > 1 \? <Link[^>]*href=\{href\(1\)\}>First<\/Link>/);
  assert.match(src, /pages > 2 && \(page < pages \? <Link[^>]*href=\{href\(pages\)\}>Last<\/Link>/);
  assert.match(src, /<span aria-current="page">Page \{page\} of \{pages\}<\/span>/);
  assert.match(src, /<nav className="pager" aria-label="Pages">/);
});

test("D4: list empty states offer the create action, gated like the page's own button", () => {
  for (const ui of ["task", "expense", "finance-record", "handover", "incident", "leave", "service", "quotation", "sales-invoice", "purchase", "lead", "project"]) {
    const src = read(`lib/${ui}-ui.tsx`);
    assert.match(src, /emptyAction\?: React\.ReactNode/, ui);
    assert.match(src, /action=\{emptyAction\}/, ui);
  }
  const gated: [string, string][] = [
    ["app/invoices/page.tsx", `can(user, "finance.records.manage")`], ["app/quotations/page.tsx", `can(user, "finance.records.manage")`],
    ["app/sales-invoices/page.tsx", `can(user, "finance.records.manage")`], ["app/incidents/page.tsx", `can(user, "tech.incidents.report")`],
    ["app/leads/page.tsx", `can(user, "sales.leads.create")`], ["app/assets/page.tsx", `can(user, "tech.assets.manage")`],
    ["app/vendors/page.tsx", `can(user, "operations.vendors.manage")`], ["app/renewals/page.tsx", `can(user, "operations.renewals.manage")`],
  ];
  for (const [f, guard] of gated) {
    const src = read(f);
    const at = src.search(/(emptyAction|action)=\{[^}]*(?=\/new")/);
    assert.ok(at > 0, `${f} has an empty-state action`);
    assert.ok(src.slice(at, at + 300).includes(guard), `${f}: the empty-state action is gated by ${guard}`);
  }
});

test("T3: tables that can scroll sideways show a hint, and the payslip table sits on a card surface", () => {
  const css = read("app/globals.css");
  assert.match(css, /:is\(\.table-wrap, \.card, \.panel\) \.table-scroll \{/);
  assert.match(read("app/salary/payslips/[id]/page.tsx"), /<div className="table-wrap"><div className="table-scroll">/);
});
