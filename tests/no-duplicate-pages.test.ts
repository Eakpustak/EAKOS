import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

// A list page was once overwritten by a copy of its own detail page, in about 25 modules at once. Every page.tsx must be unique,
// and a page may only import "../actions" when it really is one level below the folder that holds actions.ts.
function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (name === "node_modules" || name === ".next") continue;
    if (statSync(p).isDirectory()) walk(p, out);
    else if (name === "page.tsx") out.push(p);
  }
  return out;
}

test("no two page.tsx files are byte-identical", () => {
  const seen = new Map<string, string>();
  const dupes: string[] = [];
  for (const f of walk("app")) {
    const h = createHash("sha1").update(readFileSync(f)).digest("hex");
    const prev = seen.get(h);
    if (prev) dupes.push(`${prev} == ${f}`);
    else seen.set(h, f);
  }
  assert.deepEqual(dupes, []);
});

test("a top-level list page never imports ../actions", () => {
  const bad = walk("app").filter((f) => /^app[\\/][^\\/]+[\\/]page\.tsx$/.test(f) && /from "\.\.\/actions"/.test(readFileSync(f, "utf8")));
  assert.deepEqual(bad, []);
});
