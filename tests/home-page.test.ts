import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

// app/page.tsx was twice found to be a byte copy of another module's page (Directory, Documents, Vendors).
test("home page is the My work dashboard, not a copy of another page", () => {
  const home = readFileSync("app/page.tsx", "utf8");
  assert.match(home, /title="My work"/);
  assert.doesNotMatch(home, /from "\.\/actions"/, "home has no actions module of its own");
  for (const dir of readdirSync("app")) {
    if (!statSync(join("app", dir)).isDirectory()) continue;
    const p = join("app", dir, "page.tsx");
    try { assert.notEqual(readFileSync(p, "utf8"), home, `home page equals ${p}`); } catch (e) { if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e; }
  }
});

test("every My work tile links to a list that exists", () => {
  const home = readFileSync("app/page.tsx", "utf8");
  for (const href of ["/tasks", "/handovers", "/notifications"]) {
    assert.ok(home.includes(`"${href}`), href);
    assert.ok(statSync(join("app", href, "page.tsx")).isFile(), href);
  }
});
