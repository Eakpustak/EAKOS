import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createActions } from "../lib/nav";

// EAKOS-PLAN §7: Quick create in the top bar.

const read = (p: string) => readFileSync(p, "utf8");
type Viewer = Parameters<typeof createActions>[0];
const person = (systemRole: string, slug?: string) => ({
  id: "u", systemRole, memberships: slug ? [{ type: "MEMBER", departmentId: "d", isPrimary: true, department: { id: "d", slug, name: slug } }] : [],
}) as unknown as Viewer;
const hrefs = (v: Viewer) => createActions(v).map((a) => a.href);

test("each action opens a page that exists, once", () => {
  const all = hrefs(person("ADMIN", "sales-and-marketing"));
  assert.equal(new Set(all).size, all.length);
  for (const h of all) assert.ok(existsSync(`app${h}/page.tsx`), h);
});

test("restricted actions follow the rule of the page they open", () => {
  assert.ok(hrefs(person("MEMBER", "sales-and-marketing")).includes("/leads/new"));
  assert.ok(!hrefs(person("MEMBER", "technology")).includes("/leads/new"));
  assert.ok(hrefs(person("MEMBER", "technology")).includes("/projects/new"));
  assert.ok(!hrefs(person("MEMBER")).includes("/projects/new"), "no department: the page would send them away");
  assert.ok(hrefs(person("ADMIN")).includes("/projects/new"));
  assert.match(read("app/projects/new/page.tsx"), /user\.memberships\.length === 0 && user\.systemRole !== "ADMIN"/);
});

test("the palette and the top bar menu share one list", () => {
  const shell = read("lib/shell.tsx");
  assert.match(shell, /const create = createActions\(user\)/);
  assert.match(shell, /\.\.\.create\.map\(/);
  assert.match(shell, /create=\{create\}/);
  assert.match(read("lib/shell-client.tsx"), /<QuickCreate actions=\{create\} \/>/);
});

test("the menu is a disclosure: state is announced, Escape closes it and returns focus", () => {
  const src = read("lib/quick-create.tsx");
  for (const s of ["aria-expanded={open}", 'aria-controls="quick-create"', "hidden={!open}", 'e.key === "Escape"', "button.current?.focus()"]) assert.ok(src.includes(s), s);
});
