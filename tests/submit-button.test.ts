import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, sep } from "node:path";

// Files that legitimately own a raw submit button, with the reason.
const ALLOWED = new Map<string, string>([
  ["lib/submit-button.tsx", "the component itself"],
  ["lib/confirm.tsx", "dialog button with its own pending state"],
  ["lib/hub-form.tsx", "client form using onSubmit with its own pending state"],
  ["app/login/page.tsx", "client form using onSubmit with its own pending state"],
]);

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    // Forward slashes on every platform, so the allow-list keys also match on Windows.
    else if (p.endsWith(".tsx")) out.push(p.split(sep).join("/"));
  }
  return out;
}

test("no raw <button type=\"submit\"> outside the allow-list (use SubmitButton)", () => {
  const offenders: string[] = [];
  for (const f of [...walk("app"), ...walk("lib")]) {
    if (ALLOWED.has(f)) continue;
    const src = readFileSync(f, "utf8");
    if (/<button\b[^>]*\btype="submit"/.test(src)) offenders.push(f);
    // A <button> with no type inside a form also submits.
    if (/<button(?![^>]*\btype=)[^>]*>/.test(src) && !/onClick=\{reset\}/.test(src)) offenders.push(f + " (untyped button)");
  }
  assert.deepEqual(offenders, []);
});

test("SubmitButton forces type=submit, drops caller type, and disables while pending (source check)", () => {
  // Rendering needs Next's bundled React (useFormStatus is not in react-dom 18.3.1), so check the source.
  // Behaviour (pending, disabled, single POST on double click) was verified in Chromium against `next start`.
  const src = readFileSync("lib/submit-button.tsx", "utf8");
  assert.match(src, /Omit<ButtonHTMLAttributes<HTMLButtonElement>, "type">/);
  assert.match(src, /\{\.\.\.rest\}[\s\S]*type="submit"/);
  assert.match(src, /disabled=\{disabled \|\| pending\}/);
});
