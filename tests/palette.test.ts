import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { rankPalette, type PaletteItem } from "../lib/palette";

const items: PaletteItem[] = [
  { label: "New task", href: "/tasks/new", group: "Create", kind: "action" },
  { label: "Tasks", href: "/tasks", group: "Workspace" },
  { label: "Leave", href: "/leave", group: "People" },
  { label: "Request leave", href: "/leave/new", group: "Create", kind: "action" },
  { label: "Sales invoices", href: "/sales-invoices", group: "Money" },
  { label: "Invoices & quotes", href: "/invoices", group: "Money" },
];

test("an empty query lists the first items in their given order", () => {
  assert.deepEqual(rankPalette(items, "  ", 3).map((i) => i.href), ["/tasks/new", "/tasks", "/leave"]);
});

test("prefix beats word match beats substring beats group; ties keep the given order", () => {
  assert.deepEqual(rankPalette(items, "lea").map((i) => i.href), ["/leave", "/leave/new"]);
  assert.deepEqual(rankPalette(items, "inv").map((i) => i.href), ["/invoices", "/sales-invoices"]);
  assert.deepEqual(rankPalette(items, "ask").map((i) => i.href), ["/tasks/new", "/tasks"]);
  assert.deepEqual(rankPalette(items, "money").map((i) => i.href), ["/sales-invoices", "/invoices"]);
  assert.deepEqual(rankPalette(items, "TASK").map((i) => i.href), ["/tasks", "/tasks/new"], "case-insensitive");
  assert.deepEqual(rankPalette(items, "zzz"), []);
});

test("the palette is a combobox over a listbox in a native dialog, opened by Ctrl/⌘+K", () => {
  const src = readFileSync("lib/command-palette.tsx", "utf8");
  for (const s of ['role="combobox"', 'role="listbox"', 'role="option"', "aria-activedescendant", "showModal()", 'e.key.toLowerCase() === "k"']) assert.ok(src.includes(s), s);
  assert.match(readFileSync("lib/shell-client.tsx", "utf8"), /<CommandPalette items=\{palette\} \/>/);
});
