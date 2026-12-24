import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

// Next 15 / React 19 upgrade: request APIs are async, and forms that show server errors must not lose what was typed.

const read = (p: string) => readFileSync(p, "utf8");
const walk = (dir: string, out: string[] = []): string[] => {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(tsx?|mjs)$/.test(e)) out.push(p);
  }
  return out;
};
const source = [...walk("app"), ...walk("lib"), "middleware.ts"];

test("the installed versions are the ones the security advisories need", () => {
  const pkg = JSON.parse(read("package.json"));
  const [maj, min, patch] = String(pkg.dependencies.next).replace(/^[^\d]*/, "").split(".").map(Number);
  assert.ok(maj > 15 || (maj === 15 && (min > 5 || (min === 5 && patch >= 29))), `next ${pkg.dependencies.next} >= 15.5.29`);
  assert.match(String(pkg.dependencies.react), /^\^?19\./);
  assert.match(String(pkg.dependencies["react-dom"]), /^\^?19\./);
});

test("request APIs are awaited: no synchronous params, searchParams, headers() or cookies()", () => {
  for (const f of source) {
    const src = read(f);
    assert.doesNotMatch(src, /UnsafeUnwrapped(Headers|Cookies|SearchParams|Params)/, `${f}: no unsafe unwrapping`);
    assert.doesNotMatch(src, /(?<!await |await\s\()\b(headers|cookies)\(\)\.get\(/, `${f}: headers()/cookies() are awaited before use`);
    if (/\/(page|layout)\.tsx$/.test(f)) {
      // A page that takes params or searchParams receives them as a Promise.
      assert.doesNotMatch(src, /export default (async )?function \w*\(\{[^)]*\b(params|searchParams)\b[^)]*\}: \{[^)]*(params|searchParams): \{/, `${f}: props are Promises`);
    }
  }
});

test("useFormState is gone; forms use React 19's useActionState", () => {
  for (const f of source) assert.doesNotMatch(read(f), /\buseFormState\b/, f);
});

test("ActionForm and ImportForm keep typed values after an error (no React 19 auto-reset) and still show pending", () => {
  for (const f of ["lib/action-form.tsx", "app/import/import-form.tsx"]) {
    const src = read(f);
    assert.match(src, /useActionState\(/, f);
    assert.match(src, /onSubmit=\{\(e\) => \{[\s\S]*?e\.preventDefault\(\);[\s\S]*?if \(pending\) return;[\s\S]*?new FormData\(e\.currentTarget, \(e\.nativeEvent as SubmitEvent\)\.submitter\)[\s\S]*?startTransition\(\(\) => formAction\(data\)\)/, `${f} dispatches by hand, with the submitter`);
    assert.match(src, /<FormPendingContext\.Provider value=\{pending\}>/, `${f} tells SubmitButton it is pending`);
  }
  const btn = read("lib/submit-button.tsx");
  assert.match(btn, /export const FormPendingContext = createContext\(false\)/);
  // Both hooks are always called (never behind ||), then combined.
  assert.match(btn, /const status = useFormStatus\(\);\n\s+const manual = useContext\(FormPendingContext\);[^\n]*\n\s+const pending = status\.pending \|\| manual;/);
});

test("next.config drops the instrumentation flag (on by default in Next 15) and keeps the upload limit", () => {
  const cfg = read("next.config.mjs");
  assert.doesNotMatch(cfg, /instrumentationHook/);
  assert.match(cfg, /serverActions: \{ bodySizeLimit: "6mb" \}/);
});

test("zod 4: the advisory is closed, issue paths with symbols are accepted, and user-facing limits keep their own wording", async () => {
  const pkg = JSON.parse(read("package.json"));
  assert.match(String(pkg.dependencies.zod), /^\^?4\.(6\.([6-9]|\d{2,})|([7-9]|\d{2,})\.)/, "zod >= 4.6.6");
  const { issueField } = await import("../lib/form-action");
  assert.equal(issueField([{ path: ["title"] }]), "title");
  assert.equal(issueField([{ path: [Symbol("x")] }]), null);
  assert.equal(issueField([{ path: [0] }]), null);
  assert.match(read("app/leads/actions.ts"), /max\(254, "Email address is too long \(max 254\)"\)/);
  assert.match(read("app/leads/actions.ts"), /max\(25, "Phone number is too long \(max 25\)"\)/);
  assert.match(read("app/admin/users/actions.ts"), /max\(200, "Temporary password is too long \(max 200\)"\)/);
});

test("postcss: one copy, at a version without the published advisories (next pins an old one, so package.json overrides it)", () => {
  const lock = JSON.parse(read("package-lock.json")).packages as Record<string, { version: string }>;
  const copies = Object.entries(lock).filter(([k]) => /(^|\/)node_modules\/postcss$/.test(k)).map(([, v]) => v.version);
  assert.equal(copies.length, 1);
  const [maj, min, patch] = copies[0].split(".").map(Number);
  assert.ok(maj === 8 && (min > 5 || (min === 5 && patch >= 23)), copies[0]);
});
