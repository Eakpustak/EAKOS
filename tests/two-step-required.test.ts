import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mustSetUpTwoStep, twoStepLevel, twoStepRequired } from "../lib/two-step";

const p = (systemRole: string, ...types: string[]) => ({ systemRole, memberships: types.map((type) => ({ type })), totpEnabledAt: null as Date | null });
const src = (f: string) => readFileSync(f, "utf8");

test("the setting: off unless it is exactly one of the two levels", () => {
  assert.deepEqual([undefined, "", "off", "yes", "admin", " Admins ", "heads"].map((v) => twoStepLevel({ TWO_STEP_REQUIRED: v })), ["off", "off", "off", "off", "off", "admins", "heads"]);
});

test("administrators first, then heads; never an ordinary member", () => {
  const people = [p("ADMIN"), p("MEMBER", "MEMBER", "HEAD"), p("MEMBER", "MEMBER")];
  assert.deepEqual(people.map((x) => twoStepRequired(x, "off")), [false, false, false]);
  assert.deepEqual(people.map((x) => twoStepRequired(x, "admins")), [true, false, false]);
  assert.deepEqual(people.map((x) => twoStepRequired(x, "heads")), [true, true, false]);
  assert.equal(mustSetUpTwoStep({ ...p("ADMIN"), totpEnabledAt: new Date() }, "admins"), false);
});

test("every page asks; only settings and the setup itself stay open, and it cannot be turned off while required", () => {
  assert.match(src("lib/auth.ts"), /!opts\.allowPasswordChange && !opts\.allowTwoStepSetup && mustSetUpTwoStep\(user\)\) redirect\("\/settings\?twostep=1/);
  const act = src("app/settings/two-step-actions.ts");
  assert.equal(act.match(/allowTwoStepSetup: true/g)?.length, 3, "start, cancel and confirm");
  assert.match(act, /if \(twoStepRequired\(user\)\) back\("error"/);
  assert.match(src("lib/discord-interactions.ts"), /!mustSetUpTwoStep\(link\.user\)/);
  assert.match(src("docker-compose.yml"), /TWO_STEP_REQUIRED: \$\{TWO_STEP_REQUIRED:-off\}/);
});
