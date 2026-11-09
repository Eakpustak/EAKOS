import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import {
  DOCUMENT_ADDED_TITLE, DOCUMENT_VISIBLE_TITLE, GITHUB_RELEASE_TITLE, MAX_RECIPIENTS, RELEASE_DEPLOYED_TITLE, TECH_SLUG,
  documentUploadRecipient, documentVisibleRecipient, isNewGithubRelease, releaseRecipients,
} from "../lib/new-item-notifications";
import { NOTIFICATION_KINDS, REF_COLUMNS, kindColumn, notificationKind, notificationPath } from "../lib/notification-link";
import { notificationWhere } from "../lib/notification-center";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

test("document upload: only a person who can open the document is told", () => {
  assert.equal(documentUploadRecipient({ visibility: "EMPLOYEE", subjectId: "emp", actorId: "hr" }), "emp");
  assert.equal(documentUploadRecipient({ visibility: "ORGANIZATION", subjectId: "emp", actorId: "hr" }), "emp");
  assert.equal(documentUploadRecipient({ visibility: "PRIVATE", subjectId: "emp", actorId: "hr" }), null, "PRIVATE must not even reveal that it exists");
  assert.equal(documentUploadRecipient({ visibility: "EMPLOYEE", subjectId: "hr", actorId: "hr" }), null, "never tell people about their own action");
  assert.equal(documentUploadRecipient({ visibility: "toString", subjectId: "emp", actorId: "hr" }), null, "unknown visibility fails closed");
  assert.equal(documentUploadRecipient({ visibility: "__proto__", subjectId: "emp", actorId: "hr" }), null);
});

test("document edit: told only when the edit newly lets them in", () => {
  const base = { subjectId: "emp", actorId: "hr" };
  assert.equal(documentVisibleRecipient({ ...base, from: "PRIVATE", to: "EMPLOYEE" }), "emp");
  assert.equal(documentVisibleRecipient({ ...base, from: "PRIVATE", to: "ORGANIZATION" }), "emp");
  assert.equal(documentVisibleRecipient({ ...base, from: "PRIVATE", to: "PRIVATE" }), null);
  assert.equal(documentVisibleRecipient({ ...base, from: "EMPLOYEE", to: "ORGANIZATION" }), null, "already allowed in");
  assert.equal(documentVisibleRecipient({ ...base, from: "ORGANIZATION", to: "EMPLOYEE" }), null);
  assert.equal(documentVisibleRecipient({ ...base, from: "EMPLOYEE", to: "PRIVATE" }), null, "being locked out is never announced");
});

test("release recipients: active Technology members, once each, never the actor", () => {
  const m = (userId: string, o: { status?: string; departmentSlug?: string } = {}) => ({ userId, status: "ACTIVE", departmentSlug: TECH_SLUG, ...o });
  assert.deepEqual(releaseRecipients([m("a"), m("b"), m("c")], "b"), ["a", "c"]);
  assert.deepEqual(releaseRecipients([m("a"), m("a")], null), ["a"], "a person in two rows is told once");
  assert.deepEqual(releaseRecipients([m("a", { status: "DEACTIVATED" })], null), []);
  assert.deepEqual(releaseRecipients([m("a", { departmentSlug: "sales-and-marketing" })], null), [], "other departments are never told");
  assert.deepEqual(releaseRecipients([], "x"), []);
  const many = Array.from({ length: MAX_RECIPIENTS + 50 }, (_, i) => m(`u${i}`));
  assert.equal(releaseRecipients(many, null).length, MAX_RECIPIENTS);
});

test("github release: new only when no row existed", () => {
  assert.equal(isNewGithubRelease(null), true);
  assert.equal(isNewGithubRelease({ id: "r1" }), false);
});

test("titles are generic: no file name, version, tag, repository or type in the preview", () => {
  for (const t of [DOCUMENT_ADDED_TITLE, DOCUMENT_VISIBLE_TITLE, RELEASE_DEPLOYED_TITLE, GITHUB_RELEASE_TITLE]) {
    assert.ok(t.length > 10 && t.length < 60, t);
    assert.ok(!/[:"'\d]/.test(t), `${t} must not carry data`);
  }
});

test("links and kinds: each new reference points at the page that re-checks access", () => {
  assert.equal(notificationPath({ documentId: "d1" }), "/documents/d1");
  assert.equal(notificationPath({ releaseId: "r1" }), "/releases/r1");
  assert.equal(notificationPath({ githubRepoId: "g1" }), "/repositories/g1");
  assert.equal(notificationPath({ documentId: "a/b?c" }), "/documents/a%2Fb%3Fc");
  assert.deepEqual(notificationKind({ documentId: "d" }), { kind: "document", label: "Document" });
  assert.deepEqual(notificationKind({ releaseId: "r" }), { kind: "release", label: "Release" });
  assert.deepEqual(notificationKind({ githubRepoId: "g" }), { kind: "repository", label: "Repository release" });
  for (const k of ["document", "release", "repository"]) assert.ok(NOTIFICATION_KINDS.some((x) => x.kind === k), k);
  assert.equal(kindColumn("document"), "documentId");
  assert.equal(kindColumn("release"), "releaseId");
  assert.equal(kindColumn("repository"), "githubRepoId");
  assert.ok(JSON.stringify(notificationWhere("u", { view: "all", kind: "document" })).includes('"documentId":{"not":null}'));
  const general = JSON.stringify(notificationWhere("u", { view: "all", kind: "general" }));
  for (const c of ["documentId", "releaseId", "githubRepoId"]) assert.ok(REF_COLUMNS.includes(c as never) && general.includes(`"${c}":null`), `${c} excluded from Other`);
});

test("email outbox selects every reference column, or the email link would be missing", () => {
  const src = read("lib/notification-email.ts");
  for (const c of REF_COLUMNS) assert.ok(new RegExp(`\\b${c}: true`).test(src), `${c} not selected in lib/notification-email.ts`);
});

test("schema and migration agree: three nullable columns, cascading foreign keys, one reference at most", () => {
  const schema = read("prisma/schema.prisma");
  const model = schema.slice(schema.indexOf("model Notification {"), schema.indexOf("\n}", schema.indexOf("model Notification {")));
  for (const c of ["documentId", "releaseId", "githubRepoId"]) assert.match(model, new RegExp(`\\n\\s+${c}\\s+String\\?`), c);
  assert.match(model, /document\s+EmployeeDocument\?\s+@relation\(fields: \[documentId\], references: \[id\], onDelete: Cascade\)/);
  assert.match(model, /release\s+Release\?\s+@relation\(fields: \[releaseId\], references: \[id\], onDelete: Cascade\)/);
  assert.match(model, /githubRepo\s+GithubRepo\?\s+@relation\(fields: \[githubRepoId\], references: \[id\], onDelete: Cascade\)/);
  const dir = readdirSync(new URL("../prisma/migrations", import.meta.url)).find((d) => d.endsWith("_notification_new_items"));
  assert.ok(dir, "migration folder exists");
  const sql = read(`prisma/migrations/${dir}/migration.sql`);
  for (const c of ["documentId", "releaseId", "githubRepoId"]) {
    assert.match(sql, new RegExp(`ADD COLUMN "${c}" TEXT;`), c);
    assert.match(sql, new RegExp(`FOREIGN KEY \\("${c}"\\) REFERENCES "\\w+"\\("id"\\) ON DELETE CASCADE`), c);
  }
  assert.match(sql, /CHECK \(/);
  const all = readdirSync(new URL("../prisma/migrations", import.meta.url)).filter((d) => /^\d{14}_/.test(d)).sort();
  // Later migrations are expected; this one only has to sort after the launcher migration that was last when it was written.
  assert.ok(all.indexOf(dir!) > all.indexOf("20261213000000_application_launcher"), "sorts after the migration that came before it");
  assert.equal(all.filter((d) => d < dir!).length, all.indexOf(dir!), "migrations are applied in name order");
});

test("wiring: the notification is written inside the same transaction as the change", () => {
  const docs = read("app/documents/actions.ts");
  const up = docs.slice(docs.indexOf("export async function uploadDocument"), docs.indexOf("export async function deleteDocument"));
  assert.match(up, /tx\.notification\.create\([^]*documentId: d\.id/);
  assert.ok(up.indexOf("tx.employeeDocument.create") < up.indexOf("tx.notification.create"));
  assert.ok(up.indexOf("tx.notification.create") < up.indexOf("} catch (e)", up.indexOf("db.$transaction")), "inside the transaction that owns the row");
  assert.match(up, /documentUploadRecipient\(/);
  const upd = docs.slice(docs.indexOf("export async function updateDocument"));
  assert.match(upd, /documentVisibleRecipient\(\{ from: d\.visibility, to: m\.visibility/);
  assert.match(upd, /tx\.notification\.create\([^]*documentId: d\.id/);

  const rel = read("app/releases/actions.ts");
  assert.match(rel, /if \(action === "deploy"\)/);
  assert.match(rel, /tx\.notification\.createMany\([^]*releaseId: x\.id/);
  assert.ok(rel.indexOf("updateMany({ where: { id: x.id, status: x.status }") < rel.indexOf("createMany"), "after the status guard, so a stale click sends nothing");

  const gh = read("lib/github-ingest.ts");
  assert.match(gh, /isNewGithubRelease\(before\)/);
  assert.ok(gh.indexOf("findUnique({ where: { repoId_githubId") < gh.indexOf("githubRelease.upsert"), "existence is read before the upsert");
  assert.match(gh, /githubRepoId: repo\.id/);
  assert.match(gh, /user: \{ status: "ACTIVE" \}/, "only active people");
  assert.ok(!/fetch\(|octokit|GITHUB_TOKEN/i.test(gh), "still no outbound GitHub calls");
});

test("no notification text carries data from the item", () => {
  for (const f of ["app/documents/actions.ts", "app/releases/actions.ts", "lib/github-ingest.ts"]) {
    const src = read(f);
    for (const m of src.matchAll(/notification\.create(?:Many)?\([^]*?\)\s*[;}]/g)) {
      const call = m[0];
      if (!/documentId|releaseId|githubRepoId/.test(call)) continue;
      assert.match(call, /title: [A-Z_]+_TITLE/, `${f}: title must be a fixed constant`);
      assert.ok(!/title: `/.test(call) && !/title: [a-z]/.test(call), `${f}: no interpolated title`);
    }
  }
});
