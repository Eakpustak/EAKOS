import { test } from "node:test";
import assert from "node:assert/strict";
import { startsNavigation, withoutParams, type ClickInfo } from "../lib/nav-progress-logic";

const base: ClickInfo = { href: "/tasks", button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, defaultPrevented: false };
const here = "https://app.example.com/leads?x=1";

test("internal link to another page starts the bar", () => {
  assert.equal(startsNavigation(base, here), true);
  assert.equal(startsNavigation({ ...base, href: "/leads?x=2" }, here), true);
  assert.equal(startsNavigation({ ...base, href: "https://app.example.com/hub" }, here), true);
});
test("clicks that do not navigate in-app never start it", () => {
  for (const c of [
    { ...base, href: "https://other.example.com/x" }, { ...base, href: "mailto:a@b.co" }, { ...base, href: "javascript:alert(1)" },
    { ...base, href: "/leads?x=1" }, { ...base, href: "/leads?x=1#top" }, { ...base, href: "#top" }, { ...base, href: null },
    { ...base, target: "_blank" }, { ...base, download: true }, { ...base, button: 1 }, { ...base, ctrlKey: true },
    { ...base, metaKey: true }, { ...base, shiftKey: true }, { ...base, defaultPrevented: true },
  ]) assert.equal(startsNavigation(c, here), false, JSON.stringify(c));
});
test("garbage href or current URL does not throw", () => {
  assert.equal(startsNavigation({ ...base, href: "http://[bad" }, here), false);
  assert.equal(startsNavigation(base, "not a url"), false);
});
test("withoutParams drops only the named params and keeps the rest", () => {
  assert.equal(withoutParams("https://a.co/tasks?ok=Saved&q=x&title=a%20b#h", ["ok"]), "/tasks?q=x&title=a+b#h");
  assert.equal(withoutParams("https://a.co/tasks?ok=Saved", ["ok"]), "/tasks");
  assert.equal(withoutParams("https://a.co/tasks", ["ok"]), "/tasks");
});
