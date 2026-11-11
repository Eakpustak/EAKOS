import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = readFileSync("scripts/journey-smoke.mjs", "utf8");
const pkg = JSON.parse(readFileSync("package.json", "utf8"));

test("the journey smoke script refuses to run unless told the database is scratch and local", () => {
  assert.match(src, /SMOKE_CONFIRM_SCRATCH !== "1"/);
  assert.match(src, /\["localhost", "127\.0\.0\.1"/);
  assert.ok(src.indexOf("SMOKE_CONFIRM_SCRATCH") < src.indexOf("new PrismaClient"), "guards run before any connection");
});

test("it is a script, not part of npm test, and it never imports the web framework", () => {
  assert.equal(pkg.scripts["smoke:journey"], "tsx scripts/journey-smoke.mjs");
  assert.doesNotMatch(pkg.scripts.test, /smoke/);
  const code = src.replace(/^\s*\/\/.*$/gm, "");
  assert.doesNotMatch(code, /from "next|requireUser|revalidatePath|redirect\(/);
});

test("it walks every step of the Phase 1 journey through the real workflow and write helpers", () => {
  for (const needle of [
    'decideTransition("contact"', '"qualify"', '"quote_created"', "decideQuoteAcceptance", "db.handover.create", "decideHandoverAcceptance",
    "createProjectFromHandover", "decideProjectCompletion", "db.salesInvoice.create", "financialStatus", "closedOutcomes",
  ].map((n) => n.replace('decideTransition("contact"', "move(lead.id, \"contact\"")) ) {
    assert.ok(src.includes(needle), needle);
  }
  assert.match(src, /applyEffects/);
  for (const needle of ["P2002", "STALE", "deal_review", "CHECK constraints"]) assert.ok(src.includes(needle), needle);
});
