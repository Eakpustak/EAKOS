import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { canForecast, forecastText, forecastTotals, parseForecast } from "../lib/deal-forecast";
import { allowedNextStages } from "../lib/leads";
import { nextAction } from "../lib/workflow";

const T = "2027-01-10", day = (s: string) => new Date(`${s}T00:00:00.000Z`);
const parse = (value: string, currency = "INR", expectedCloseOn = "", current: Date | null = null) => parseForecast({ value, currency, expectedCloseOn }, T, current);

test("the value is exact minor units with a currency, or nothing at all", () => {
  assert.deepEqual(parse("2,50,000.5"), { ok: true, value: { valueMinor: 25000050, valueCurrency: "INR", expectedCloseOn: null } });
  assert.deepEqual(parse(""), { ok: true, value: { valueMinor: null, valueCurrency: null, expectedCloseOn: null } });
  assert.equal(parse("20000000").ok, true);
  for (const bad of ["0", "-5", "1e9", "12.345", "20000000.01", "abc"]) assert.equal(parse(bad).ok, false, bad);
  assert.equal(parse("100", "XYZ").ok, false);
});

test("the close date is today or later, unless it is the saved one that has since passed", () => {
  assert.equal(parse("", "INR", T).ok, true);
  assert.equal(parse("", "INR", "2027-01-09").ok, false);
  assert.equal(parse("", "INR", "2027-01-09", day("2027-01-09")).ok, true);
  assert.equal(parse("", "INR", "2027-02-30").ok, false);
});

test("the forecast is editable until the deal is won, also while paused before that", () => {
  assert.deepEqual(["NEW", "MEETING", "NEGOTIATION", "WON", "DELIVERY", "LOST", "CANCELLED"].filter((stage) => canForecast({ stage })), ["NEW", "MEETING", "NEGOTIATION"]);
  assert.equal(canForecast({ stage: "ON_HOLD", heldFromStage: "PROPOSAL" }), true);
  assert.equal(canForecast({ stage: "ON_HOLD", heldFromStage: "WON" }), false);
});

test("totals never add two currencies together", () => {
  assert.equal(forecastTotals([{ currency: "USD", minor: 100000 }, { currency: null, minor: null }, { currency: "INR", minor: 25000000 }]), "INR 2,50,000.00 + USD 1,000.00");
  assert.equal(forecastTotals([{ currency: null, minor: null }]), "");
  assert.equal(forecastText({ valueMinor: 100, valueCurrency: "INR", expectedCloseOn: day("2027-03-01") }), "Forecast: INR 1.00, expected to close on 2027-03-01");
});

test("the new stages are optional steps, and each has a next action", () => {
  const u = { id: "o", memberships: [{ departmentId: "s", type: "MEMBER", department: { slug: "sales-and-marketing" } }] };
  const next = (stage: string) => allowedNextStages(u, { ownerId: "o", createdById: "o", stage }).filter((s) => s !== "ON_HOLD" && s !== "LOST").sort();
  assert.deepEqual(next("NEW"), ["CONTACTED", "RESEARCHING"]);
  assert.deepEqual(next("RESEARCHING"), ["CONTACTED"]);
  assert.deepEqual(next("QUALIFIED"), ["MEETING", "PROPOSAL"]);
  assert.deepEqual(next("MEETING"), ["PROPOSAL", "QUALIFIED"]);
  assert.deepEqual(next("NEGOTIATION"), ["PROPOSAL", "WON"]);
  for (const stage of ["RESEARCHING", "MEETING", "NEGOTIATION"]) assert.ok(nextAction({ stage, salesOwner: "Asha", lastActivityAt: day(T) }), stage);
});

test("the amount stays with people who can open the lead", () => {
  assert.doesNotMatch(readFileSync("app/pipeline/page.tsx", "utf8"), /valueMinor|valueCurrency|forecast/i);
  const page = readFileSync("app/deals/[id]/page.tsx", "utf8");
  assert.match(page, /\{access\.lead && lead\.valueMinor !== null/);
  assert.match(page, /\{access\.lead && lead\.expectedCloseOn/);
});
