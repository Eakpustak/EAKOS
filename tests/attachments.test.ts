import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { MAX_ATTACHMENT_BYTES, MAX_PER_PARENT, PARENT_TYPES, canRemoveAttachment, checkAttachment, isParentType, parentHref, sizeLabel } from "../lib/attachments";

const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]);

test("files are checked by content, size and count; the name is cleaned and the extension forced", () => {
  const ok = checkAttachment("../../etc/quote.exe", PDF, 0);
  assert.deepEqual(ok, { ok: true, mime: "application/pdf", ext: "pdf", name: "quote.pdf" });
  assert.equal((checkAttachment("x.png", PNG, 0) as { mime: string }).mime, "image/png");
  assert.match((checkAttachment("evil.pdf", new TextEncoder().encode("<html>"), 0) as { error: string }).error, /Only PDF, PNG or JPEG/);
  assert.match((checkAttachment("a.pdf", new Uint8Array(0), 0) as { error: string }).error, /Choose a file/);
  const big = new Uint8Array(MAX_ATTACHMENT_BYTES + 1); big.set(PDF);
  assert.match((checkAttachment("a.pdf", big, 0) as { error: string }).error, /5 MB/);
  assert.match((checkAttachment("a.pdf", PDF, MAX_PER_PARENT) as { error: string }).error, /already has 20/);
});

test("removal: uploader only; expenses and purchases only while undecided", () => {
  assert.equal(canRemoveAttachment("u1", { uploadedById: "u1", parentType: "task" }, "DONE"), true);
  assert.equal(canRemoveAttachment("u2", { uploadedById: "u1", parentType: "task" }, "OPEN"), false);
  assert.equal(canRemoveAttachment("u1", { uploadedById: "u1", parentType: "expense" }, "SUBMITTED"), true);
  assert.equal(canRemoveAttachment("u1", { uploadedById: "u1", parentType: "expense" }, "APPROVED"), false, "receipts are evidence once decided");
  assert.equal(canRemoveAttachment("u1", { uploadedById: "u1", parentType: "purchase" }, "ORDERED"), false);
});

test("parents and paths", () => {
  assert.deepEqual([...PARENT_TYPES], ["task", "project", "service", "expense", "purchase"]);
  assert.equal(isParentType("payslip"), false, "HR and salary records never take attachments here");
  assert.equal(parentHref("service", "a/b"), "/service-requests/a%2Fb");
  assert.equal(sizeLabel(2048), "2 KB");
  assert.equal(sizeLabel(3 * 1024 * 1024), "3.0 MB");
});

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
test("wiring: every read checks the parent's own rule; the card sits on each item page; the migration matches the rules", () => {
  const route = read("app/api/attachments/[id]/route.ts");
  assert.match(route, /parentAccess\(user, a\.parentType, a\.parentId\)/);
  assert.match(route, /nosniff/);
  const act = read("app/attachments/actions.ts");
  assert.equal((act.match(/await parentAccess\(/g) ?? []).length, 2, "upload and remove both check access");
  assert.ok(act.indexOf("putFile(") < act.indexOf("attachment.create"), "file first, then the row; orphan removed on failure");
  assert.match(act, /removeFile\(key\)/);
  const srv = read("lib/attachments-server.ts");
  for (const fn of ["canAccessTask", "canAccessProject", "canViewService", "canViewExpense", "canViewPurchase"]) assert.match(srv, new RegExp(`${fn}\\(user,`), fn);
  for (const [dir, type] of [["tasks", "task"], ["projects", "project"], ["service-requests", "service"], ["expenses", "expense"], ["purchases", "purchase"]]) {
    const page = read(`app/${dir}/[id]/page.tsx`);
    assert.match(page, new RegExp(`<AttachmentsCard type="${type}"`), dir);
    assert.ok(page.indexOf("redirect(") < page.indexOf("<AttachmentsCard"), `${dir}: the page checks access before the card lists`);
  }
  const mig = read("prisma/migrations/20270102000000_attachments/migration.sql");
  for (const t of PARENT_TYPES) assert.match(mig, new RegExp(`'${t}'`));
  assert.match(mig, new RegExp(String(MAX_ATTACHMENT_BYTES)));
});
