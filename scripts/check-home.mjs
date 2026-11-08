// Fails the build if app/page.tsx is not the "My work" dashboard (it has been overwritten with another page's copy four times).
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
const home = readFileSync("app/page.tsx", "utf8");
const problems = [];
if (!home.includes('title="My work"')) problems.push('app/page.tsx does not contain title="My work"');
if (home.includes('from "./actions"')) problems.push('app/page.tsx imports "./actions" (it is a copy of another module\'s page)');
for (const d of readdirSync("app")) {
  const p = join("app", d, "page.tsx");
  try { if (statSync(p).isFile() && readFileSync(p, "utf8") === home) problems.push(`app/page.tsx is byte-identical to ${p}`); } catch {}
}
if (problems.length) { console.error("HOME PAGE CHECK FAILED:\n- " + problems.join("\n- ")); process.exit(1); }
