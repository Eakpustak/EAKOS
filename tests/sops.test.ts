import { test } from "node:test";
import assert from "node:assert/strict";
import { techContentSecretProblem } from "../lib/assets";

const tech = { scope: "DEPARTMENTS", departmentSlugs: ["technology"] };

test("Technology-addressed content: secrets are refused in title and body", () => {
  assert.ok(techContentSecretProblem(tech, "Restore runbook", "Connect with postgres://admin:pw@db/app"));
  assert.ok(techContentSecretProblem(tech, "Deploy", "The api_key: abc12345 goes in the header"));
  assert.ok(techContentSecretProblem(tech, "ghp_abcdefghijklmnopqrstuvwxyz0123", "steps"));
  assert.ok(techContentSecretProblem({ scope: "DEPARTMENTS", departmentSlugs: ["sales-and-marketing", "technology"] }, "x", "-----BEGIN RSA PRIVATE KEY-----"));
});

test("ordinary SOP text and other audiences are not checked", () => {
  assert.equal(techContentSecretProblem(tech, "Restore runbook", "Credentials are kept in the team vault. Ask the Technology head."), null);
  assert.equal(techContentSecretProblem({ scope: "DEPARTMENTS", departmentSlugs: ["human-resources"] }, "x", "password: hunter22"), null);
  assert.equal(techContentSecretProblem({ scope: "ALL", departmentSlugs: [] }, "x", "password: hunter22"), null);
});

test("an unreadable hub item redirects with a message, never silently", async () => {
  const { readFileSync } = await import("node:fs");
  const { HUB_UNAVAILABLE } = await import("../lib/hub");
  const src = readFileSync("app/hub/[id]/page.tsx", "utf8");
  assert.ok(HUB_UNAVAILABLE.length > 20);
  assert.ok(src.includes("/hub?error="), "detail page explains why it bounced");
  assert.ok(!/redirect\("\/hub"\)/.test(src), "no silent redirect to /hub");
});
