import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

// Security headers sent by the app (EAKOS-PLAN S1, S2) and the code rules behind them (S7, S8).

const load = async () => {
  const file: string = "../next.config.mjs"; // plain JavaScript, no types
  const cfg = (await import(file)).default as { headers: () => Promise<{ source: string; headers: { key: string; value: string }[] }[]> };
  return cfg.headers();
};
const files = (dir: string): string[] => readdirSync(dir).flatMap((e) => {
  const p = join(dir, e);
  return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(e) ? [p.replaceAll("\\", "/")] : [];
});
const source = [...files("app"), ...files("lib")];

test("every path gets the security headers", async () => {
  const rules = await load();
  assert.equal(rules.length, 1);
  assert.equal(rules[0].source, "/:path*");
  const h = Object.fromEntries(rules[0].headers.map((x) => [x.key, x.value]));
  assert.equal(h["X-Content-Type-Options"], "nosniff");
  assert.equal(h["X-Frame-Options"], "DENY");
  assert.match(h["Strict-Transport-Security"], /^max-age=31536000$/, "this host only: no includeSubDomains, no preload");
  assert.ok(h["Referrer-Policy"] && h["Permissions-Policy"]);
});

test("the content policy only reports until a browser run shows no violations", async () => {
  const keys = (await load())[0].headers.map((x) => x.key);
  assert.ok(keys.includes("Content-Security-Policy-Report-Only"));
  assert.ok(!keys.includes("Content-Security-Policy"));
  const policy = (await load())[0].headers.find((x) => x.key === "Content-Security-Policy-Report-Only")!.value;
  assert.doesNotMatch(policy, /unsafe-eval/, "eval is allowed in next dev only");
});

test("no new raw HTML: only the theme script and the server-made QR code", () => {
  const found = source.filter((f) => readFileSync(f, "utf8").includes("dangerouslySetInnerHTML"));
  assert.deepEqual(found.sort(), ["app/layout.tsx", "lib/two-step-ui.tsx"]);
});

test("no unsafe raw SQL", () => {
  for (const f of source) assert.doesNotMatch(readFileSync(f, "utf8"), /\$(query|execute)RawUnsafe/, f);
});
