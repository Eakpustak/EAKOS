import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  canManageRepos, canViewRepos, githubUrl, parseGithubEvent, parseRepoInput, safeText, signatureValid, validateLink,
} from "../lib/github";

const m = (slug: string, type = "MEMBER") => ({ departmentId: `d-${slug}`, type, department: { slug } });
const user = (...ms: ReturnType<typeof m>[]) => ({ id: "u", memberships: ms }) as never;
const NOW = new Date("2026-11-09T12:00:00.000Z");
const SECRET = "s".repeat(24);
const sign = (body: string, secret = SECRET) => `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const repo = (over: Record<string, unknown> = {}) => ({ full_name: "Acme/App", html_url: "https://github.com/Acme/App", description: "The app", default_branch: "main", private: false, ...over });
const relBody = (r: Record<string, unknown> = {}, over: Record<string, unknown> = {}) => ({
  action: "published", repository: repo(),
  release: { id: 99, tag_name: "v1.2.0", name: "Spring release", body: "Fixes\n\n\n\nand more", html_url: "https://github.com/Acme/App/releases/tag/v1.2.0", draft: false, prerelease: false, published_at: "2026-11-08T10:00:00Z", author: { login: "dev-one" }, ...r },
  ...over,
});
const SHA = "a".repeat(40);

test("access: Technology reads, only its head manages, nobody else sees anything", () => {
  assert.ok(canViewRepos(user(m("technology"))));
  assert.ok(!canManageRepos(user(m("technology"))));
  assert.ok(canManageRepos(user(m("technology", "HEAD"))));
  assert.ok(!canViewRepos(user(m("finance", "HEAD"))));
  assert.ok(!canViewRepos(user()));
});

test("signature: HMAC over the exact raw body, constant-time, short or missing secret never matches", () => {
  const body = '{"a":1}';
  assert.ok(signatureValid(body, sign(body), SECRET));
  assert.ok(signatureValid(body, sign(body).toUpperCase().replace("SHA256=", "sha256="), SECRET)); // hex case is not significant
  assert.ok(!signatureValid(body + " ", sign(body), SECRET), "a changed body must fail");
  assert.ok(!signatureValid(body, sign(body, "t".repeat(24)), SECRET), "wrong secret");
  assert.ok(!signatureValid(body, null, SECRET));
  assert.ok(!signatureValid(body, "sha256=abc", SECRET), "short digest");
  assert.ok(!signatureValid(body, `sha1=${"0".repeat(64)}`, SECRET), "wrong algorithm prefix");
  assert.ok(!signatureValid(body, sign(body, "short"), "short"), "secret under 16 characters is refused");
  assert.ok(!signatureValid(body, sign(body), undefined));
  assert.ok(!signatureValid(body, sign(body), ""));
});

test("repository input: owner/name and github.com links only", () => {
  const ok = (s: string) => { const r = parseRepoInput(s); assert.ok(r.ok, s); return r as { ok: true; fullName: string; key: string }; };
  assert.equal(ok(" Acme/App ").fullName, "Acme/App");
  assert.equal(ok("Acme/App").key, "acme/app");
  assert.equal(ok("https://github.com/Acme/App.git").fullName, "Acme/App");
  assert.equal(ok("https://github.com/Acme/App/").fullName, "Acme/App");
  assert.equal(ok("acme/my.repo_x-1").fullName, "acme/my.repo_x-1");
  for (const bad of ["", "App", "a/b/c", "-x/y", "x/..", "x/.", "x/y.git", "http://github.com/a/b", "https://evil.example/a/b", "https://github.com/a/b/issues", "a b/c", "a/b c", "https://user:pw@github.com/a/b"]) {
    assert.ok(!parseRepoInput(bad).ok, `should refuse: ${bad}`);
  }
});

test("addresses: only https://github.com is kept, otherwise the fallback is used", () => {
  const fb = "https://github.com/Acme/App";
  assert.equal(githubUrl("https://github.com/Acme/App/releases/tag/v1", fb), "https://github.com/Acme/App/releases/tag/v1");
  assert.equal(githubUrl("https://github.com/Acme/App/releases/tag/v1?token=x#y", fb), "https://github.com/Acme/App/releases/tag/v1");
  for (const bad of ["https://evil.example/x", "http://github.com/x", "https://github.com.evil.example/x", "https://u:p@github.com/x", "javascript:alert(1)", "", 5, null]) assert.equal(githubUrl(bad, fb), fb);
  assert.equal(githubUrl("https://github.com/" + "a".repeat(400), fb), fb);
});

test("text: control characters out, capped, secrets never stored, line breaks kept only when asked", () => {
  assert.equal(safeText("a‮b\u0000c  d", 50), "a b c d");
  assert.equal(safeText("x".repeat(30), 10), "x".repeat(9) + "…");
  assert.equal(safeText("here: ghp_" + "A".repeat(30), 100), "(withheld: it looked like a secret)");
  assert.equal(safeText("a\r\nb\n\n\n\nc‮", 100, true), "a\nb\n\nc");
  assert.equal(safeText("   ", 10), null);
  assert.equal(safeText(5, 10), null);
});

test("ping and unused events are acknowledged without storing anything", () => {
  assert.equal(parseGithubEvent("ping", {}, NOW).kind, "ping");
  assert.equal(parseGithubEvent("issues", { repository: repo() }, NOW).kind, "ignored");
  assert.equal(parseGithubEvent("release", [], NOW).kind, "invalid");
  assert.equal(parseGithubEvent("release", { action: "published" }, NOW).kind, "invalid", "no repository");
  assert.equal(parseGithubEvent("release", { action: "published", repository: repo({ full_name: "evil" }) }, NOW).kind, "invalid");
});

test("release: published and edited are stored, drafts and other actions are not", () => {
  const p = parseGithubEvent("release", relBody(), NOW);
  assert.ok(p.kind === "release");
  if (p.kind !== "release") return;
  assert.equal(p.repo.key, "acme/app");
  assert.equal(p.release.githubId, "99");
  assert.equal(p.release.tag, "v1.2.0");
  assert.equal(p.release.name, "Spring release");
  assert.equal(p.release.notes, "Fixes\n\nand more");
  assert.equal(p.release.authorLogin, "dev-one");
  assert.equal(p.release.publishedAt.toISOString(), "2026-11-08T10:00:00.000Z");
  assert.equal(parseGithubEvent("release", relBody({}, { action: "edited" }), NOW).kind, "release");
  assert.equal(parseGithubEvent("release", relBody({}, { action: "created" }), NOW).kind, "ignored");
  assert.equal(parseGithubEvent("release", relBody({}, { action: "deleted" }), NOW).kind, "ignored");
  assert.equal(parseGithubEvent("release", relBody({ draft: true }), NOW).kind, "ignored", "draft releases are never stored");
});

test("release: bad ids and tags are refused; name equal to the tag is dropped; hostile data is neutralised", () => {
  for (const r of [{ id: "99" }, { id: 0 }, { id: 1.5 }, { tag_name: "" }, { tag_name: "-x" }, { tag_name: "v1 2" }, { tag_name: "v".repeat(101) }]) {
    assert.equal(parseGithubEvent("release", relBody(r), NOW).kind, "invalid", JSON.stringify(r));
  }
  const same = parseGithubEvent("release", relBody({ name: "v1.2.0" }), NOW);
  assert.ok(same.kind === "release" && same.release.name === null);
  const evil = parseGithubEvent("release", relBody({ html_url: "https://evil.example/phish", body: "token ghp_" + "B".repeat(30), author: { login: "x y<script>" }, published_at: "2099-01-01T00:00:00Z" }), NOW);
  assert.ok(evil.kind === "release");
  if (evil.kind !== "release") return;
  assert.equal(evil.release.htmlUrl, "https://github.com/Acme/App/releases/tag/v1.2.0", "address rebuilt from the repository");
  assert.equal(evil.release.notes, "(withheld: it looked like a secret)");
  assert.equal(evil.release.authorLogin, null);
  assert.equal(evil.release.publishedAt.toISOString(), NOW.toISOString(), "a clock in the future cannot pin 'latest'");
  const long = parseGithubEvent("release", relBody({ body: "n".repeat(5000) }), NOW);
  assert.ok(long.kind === "release" && (long.release.notes ?? "").length === 1000);
});

test("push: branch pushes only, first line of the message only, unique key per commit", () => {
  const push = (over: Record<string, unknown> = {}) => ({ ref: "refs/heads/main", after: SHA, deleted: false, repository: repo(), sender: { login: "dev-one" }, head_commit: { message: "Fix login\n\nlong body with details", timestamp: "2026-11-09T09:00:00Z" }, ...over });
  const p = parseGithubEvent("push", push(), NOW);
  assert.ok(p.kind === "activity");
  if (p.kind !== "activity") return;
  assert.equal(p.activity.kind, "PUSH");
  assert.equal(p.activity.ref, "main");
  assert.equal(p.activity.summary, "Fix login");
  assert.equal(p.activity.actorLogin, "dev-one");
  assert.equal(p.activity.dedupeKey, `push:acme/app:${SHA}`);
  assert.equal(parseGithubEvent("push", push({ ref: "refs/tags/v1" }), NOW).kind, "ignored", "tag push");
  assert.equal(parseGithubEvent("push", push({ deleted: true }), NOW).kind, "ignored");
  assert.equal(parseGithubEvent("push", push({ after: "0".repeat(40) }), NOW).kind, "invalid");
  assert.equal(parseGithubEvent("push", push({ after: "xyz" }), NOW).kind, "invalid");
  const secret = parseGithubEvent("push", push({ head_commit: { message: "key AKIAABCDEFGHIJKLMNOP", timestamp: "2026-11-09T09:00:00Z" } }), NOW);
  assert.ok(secret.kind === "activity" && secret.activity.summary === "(withheld: it looked like a secret)");
  const nohead = parseGithubEvent("push", push({ head_commit: null }), NOW);
  assert.ok(nohead.kind === "activity" && nohead.activity.summary === null);
});

test("deployment status: known states only, environment and sha kept, repeated status ids share a key", () => {
  const d = (over: Record<string, unknown> = {}) => ({
    repository: repo(), deployment: { sha: SHA, ref: "main", environment: "production" },
    deployment_status: { id: 555, state: "success", environment: "production", description: "Deployed ok", created_at: "2026-11-09T10:00:00Z", creator: { login: "ci-bot[bot]" } }, ...over,
  });
  const p = parseGithubEvent("deployment_status", d(), NOW);
  assert.ok(p.kind === "activity");
  if (p.kind !== "activity") return;
  assert.equal(p.activity.kind, "DEPLOYMENT");
  assert.equal(p.activity.state, "success");
  assert.equal(p.activity.environment, "production");
  assert.equal(p.activity.sha, SHA);
  assert.equal(p.activity.actorLogin, "ci-bot[bot]");
  assert.equal(p.activity.dedupeKey, "deploy:acme/app:555");
  assert.equal(parseGithubEvent("deployment_status", d({ deployment_status: { id: 1, state: "exploding" } }), NOW).kind, "ignored");
  assert.equal(parseGithubEvent("deployment_status", d({ deployment_status: { state: "success" } }), NOW).kind, "invalid", "no status id");
  assert.equal(parseGithubEvent("deployment_status", { repository: repo() }, NOW).kind, "invalid");
});

test("manage form: project optional, switch must be yes or no", () => {
  assert.deepEqual(validateLink({ projectId: "", active: "yes" }), { ok: true, projectId: null, active: true });
  assert.deepEqual(validateLink({ projectId: " p1 ", active: "no" }), { ok: true, projectId: "p1", active: false });
  assert.ok(!validateLink({ projectId: "", active: "maybe" }).ok);
  assert.ok(!validateLink({ projectId: "x".repeat(65), active: "yes" }).ok);
});

test("webhook route: off without a secret, signature checked before the body is parsed, middleware lets it through", () => {
  const route = read("app/api/github/webhook/route.ts");
  assert.ok(route.includes("if (!secret) return json({ error: \"disabled\" }, 404)"));
  const sig = route.indexOf("signatureValid(");
  const parse = route.indexOf("JSON.parse(");
  assert.ok(sig > 0 && parse > sig, "JSON.parse must come after the signature check");
  assert.ok(read("middleware.ts").includes("api/github/webhook"));
});

test("read-only by construction: no outbound call to GitHub and no token is held", () => {
  for (const f of ["lib/github.ts", "lib/github-ingest.ts", "app/api/github/webhook/route.ts", "app/repositories/actions.ts"]) {
    const t = read(f).replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    assert.ok(!/\bfetch\(|https\.request|axios|octokit|GITHUB_TOKEN/i.test(t), `${f} must not call GitHub`);
  }
});

test("only registered, switched-on repositories are touched; repeats are harmless", () => {
  const ing = read("lib/github-ingest.ts");
  assert.ok(ing.includes("repository not registered") && ing.includes("repository switched off"));
  assert.ok(ing.includes("githubRelease.upsert") && ing.includes("repoId_githubId"));
  assert.ok(ing.includes("dedupeKey"));
  // The ingest never creates a repository from an event.
  assert.ok(!/githubRepo\.create|githubRepo\.upsert/.test(ing));
});

test("every repository page and action checks access first; project names respect project visibility", () => {
  for (const f of ["app/repositories/page.tsx", "app/repositories/[id]/page.tsx"]) {
    const t = read(f);
    assert.ok(t.includes("can(user, \"tech.repos.read\")") && t.includes("redirect(\"/\")"), f);
    assert.ok(t.includes("visibleProjectWhere(user)"), `${f} must scope project names`);
  }
  const act = read("app/repositories/actions.ts");
  assert.equal((act.match(/can\(user, "tech.repos.manage"\)/g) ?? []).length, 2);
  assert.ok(act.includes("github-repo.write") && act.includes("\"denied\""));
  assert.ok(!/metadata: \{[^}]*(fullName|projectId: ok)/.test(act), "audit records field names only");
});

test("project page shows linked repositories to anyone who can open the project", () => {
  const t = read("app/projects/[id]/page.tsx");
  assert.ok(t.includes("githubRepo.findMany") && t.includes("projectId: p.id, active: true") && t.includes("Code and releases"));
  assert.ok(t.indexOf("canAccessProject") > -1 && t.indexOf("canAccessProject") < t.indexOf("githubRepo.findMany"));
});

test("migration, schema, nav and configuration agree", () => {
  const sql = read("prisma/migrations/20261212000000_github/migration.sql");
  for (const c of ["GithubRepo_fullName_shape", "GithubRepo_key_matches", "GithubRepo_url_github", "GithubRelease_repoId_githubId_key", "GithubActivity_dedupeKey_key", "GithubActivity_deploy_state"]) assert.ok(sql.includes(c), c);
  const schema = read("prisma/schema.prisma");
  for (const n of ["model GithubRepo", "model GithubRelease", "model GithubActivity", "enum GithubActivityKind", "githubReposRegistered", "githubRepos        GithubRepo[]"]) assert.ok(schema.includes(n), n);
  assert.ok(read("lib/shell.tsx").includes("/repositories"));
  assert.ok(read(".env.example").includes("GITHUB_WEBHOOK_SECRET"));
  assert.ok(read("docker-compose.yml").includes("GITHUB_WEBHOOK_SECRET"));
  assert.ok(read("install.sh").includes("GITHUB_WEBHOOK_SECRET"));
});
