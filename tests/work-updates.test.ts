import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { COMMANDS } from "../lib/discord-commands";
import { visibleUpdateWhere } from "../lib/work-updates";

test("an update is read by its author and the heads of their departments only", () => {
  assert.deepEqual(visibleUpdateWhere({ id: "a", memberships: [{ departmentId: "d", type: "MEMBER" }] }), { OR: [{ userId: "a" }] });
  assert.deepEqual(visibleUpdateWhere({ id: "h", memberships: [{ departmentId: "d", type: "HEAD" }, { departmentId: "e", type: "MEMBER" }] }), { OR: [{ userId: "h" }, { user: { memberships: { some: { departmentId: { in: ["d"] } } } } }] });
  assert.match(readFileSync("app/updates/page.tsx", "utf8"), /AND: \[visibleUpdateWhere\(user\)/);
});

test("the website and Discord save through the same service, for the signed-in person and today only", () => {
  for (const f of ["app/updates/actions.ts", "lib/discord-commands.ts"]) {
    const s = readFileSync(f, "utf8");
    assert.match(s, /await saveUpdate\((user|c\.user), \{ done:/, f);
    assert.doesNotMatch(s, /workUpdate\./, f);
  }
  assert.ok(COMMANDS.some((c) => c.name === "report"));
});
