import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MAX_DOC_BYTES, attachmentHeader, auditMeta, canManageDocuments, canReadDocument, docKindLabel, fmtSize, isSafeStorageKey,
  newStorageKey, safeFileName, sniffType, validateUpload,
  documentFilterWhere, documentReadWhere, documentStatus, inlineHeader, parseDocFilters, validateDocMeta, visibilityLabel,
} from "../lib/documents";
import { readFileSync } from "node:fs";

const m = (slug: string, type = "MEMBER") => ({ departmentId: `d-${slug}`, type, department: { slug } });
const hr = { id: "hr", memberships: [m("human-resources", "HEAD")] };
const hrMember = { id: "hm", memberships: [m("human-resources")] };
const admin = { id: "ad", memberships: [m("management", "HEAD")] };
const sales = { id: "sh", memberships: [m("sales-and-marketing", "HEAD")] };
const emp = { id: "e1", memberships: [m("technology")] };

const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]);
const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);

test("read: visibility decides who beyond the HR head may open a document", () => {
  const d = (visibility: string, subjectId = "e1") => ({ subjectId, visibility });
  // HR head: everything.
  for (const v of ["PRIVATE", "EMPLOYEE", "ORGANIZATION"]) assert.equal(canReadDocument(hr, d(v)), true, `hr ${v}`);
  // The employee: own EMPLOYEE and ORGANIZATION, never own PRIVATE.
  assert.equal(canReadDocument(emp, d("EMPLOYEE")), true);
  assert.equal(canReadDocument(emp, d("ORGANIZATION")), true);
  assert.equal(canReadDocument(emp, d("PRIVATE")), false, "private is HR head only, even for the employee it is about");
  // Another employee: only ORGANIZATION.
  assert.equal(canReadDocument(emp, d("EMPLOYEE", "e2")), false, "another employee is denied");
  assert.equal(canReadDocument(emp, d("PRIVATE", "e2")), false);
  assert.equal(canReadDocument(emp, d("ORGANIZATION", "e2")), true);
  // Roles that grant nothing by themselves.
  for (const u of [hrMember, admin, sales]) {
    assert.equal(canReadDocument(u, d("EMPLOYEE")), false);
    assert.equal(canReadDocument(u, d("PRIVATE")), false);
  }
  assert.equal(canReadDocument(emp, d("SOMETHING_ELSE")), false, "unknown visibility denies");
  assert.equal(canReadDocument(emp, d("")), false);
});

test("manage: only the HR head, never about themselves", () => {
  assert.equal(canManageDocuments(hr, "e1"), true);
  assert.equal(canManageDocuments(hr, "hr"), false, "HR head cannot edit their own record");
  assert.equal(canManageDocuments(hrMember, "e1"), false);
  assert.equal(canManageDocuments(admin, "e1"), false);
  assert.equal(canManageDocuments(emp, "e1"), false, "an employee cannot add or delete their own documents");
});

test("file type comes from the bytes, not the name", () => {
  assert.deepEqual(sniffType(pdf), { mime: "application/pdf", ext: "pdf" });
  assert.deepEqual(sniffType(png), { mime: "image/png", ext: "png" });
  assert.deepEqual(sniffType(jpg), { mime: "image/jpeg", ext: "jpg" });
  assert.equal(sniffType(new TextEncoder().encode("<html><script>alert(1)</script>")), null);
  assert.equal(sniffType(new TextEncoder().encode("PK\u0003\u0004")), null, "zip/docx is refused");
  assert.equal(sniffType(new Uint8Array([0x25, 0x50])), null, "truncated header");
  assert.equal(sniffType(new Uint8Array()), null);
});

test("upload validation", () => {
  const ok = validateUpload({ kind: "CONTRACT", fileName: "evil.html", bytes: pdf, note: "  signed  " });
  assert.equal(ok.ok && ok.name, "evil.pdf", "extension is forced to the real type");
  assert.equal(ok.ok && ok.note, "signed");
  assert.equal(ok.ok && ok.mime, "application/pdf");
  const html = validateUpload({ kind: "OTHER", fileName: "a.pdf", bytes: new TextEncoder().encode("<html>"), note: "" });
  assert.equal(html.ok, false, "a .pdf name does not make it a PDF");
  assert.equal(validateUpload({ kind: "nope", fileName: "a.pdf", bytes: pdf, note: "" }).ok, false);
  assert.equal(validateUpload({ kind: "constructor", fileName: "a.pdf", bytes: pdf, note: "" }).ok, false);
  assert.equal(validateUpload({ kind: "OTHER", fileName: "a.pdf", bytes: new Uint8Array(), note: "" }).ok, false);
  const big = new Uint8Array(MAX_DOC_BYTES + 1); big.set(pdf);
  assert.equal(validateUpload({ kind: "OTHER", fileName: "a.pdf", bytes: big, note: "" }).ok, false);
  const edge = new Uint8Array(MAX_DOC_BYTES); edge.set(pdf);
  assert.equal(validateUpload({ kind: "OTHER", fileName: "a.pdf", bytes: edge, note: "" }).ok, true, "exactly 5 MB is allowed");
  assert.equal(validateUpload({ kind: "OTHER", fileName: "a.pdf", bytes: pdf, note: "x".repeat(301) }).ok, false);
});

test("file names are sanitised", () => {
  assert.equal(safeFileName("../../etc/passwd", "pdf"), "passwd.pdf");
  assert.equal(safeFileName("C:\\Users\\a\\cv.final.docx", "pdf"), "cv.final.pdf");
  assert.equal(safeFileName("", "png"), "document.png");
  assert.equal(safeFileName("..", "png"), "document.png");
  assert.equal(safeFileName('a"b<c>.pdf', "pdf"), "abc.pdf");
  assert.equal(safeFileName("exe\u202Efdp.exe", "pdf"), "exefdp.pdf", "bidi override removed");
  assert.ok(safeFileName("x".repeat(500) + ".pdf", "pdf").length <= 120);
});

test("storage keys are generated and guarded against traversal", () => {
  const k = newStorageKey("pdf");
  assert.equal(isSafeStorageKey(k), true);
  assert.notEqual(k, newStorageKey("pdf"));
  for (const bad of ["../x.pdf", "a/b.pdf", "", "x.pdf", `${k}/..`, `${k}.exe`, k.replace(".pdf", ".html"), `/${k}`, `${k}\u0000`]) {
    assert.equal(isSafeStorageKey(bad), false, JSON.stringify(bad));
  }
});

test("download header is always an attachment and cannot be broken out of", () => {
  const h = attachmentHeader('re"port;\r\nX-Evil: 1.pdf');
  assert.ok(h.startsWith("attachment;"));
  assert.equal(/[\r\n]/.test(h), false, "no header injection");
  assert.equal(h.split('"').length, 3, "exactly one quoted value");
  assert.ok(attachmentHeader("résumé.pdf").includes("filename*=UTF-8''r%C3%A9sum%C3%A9.pdf"));
});

test("labels, sizes and audit metadata", () => {
  assert.equal(docKindLabel("ID_PROOF"), "Identity proof");
  assert.equal(docKindLabel("toString"), "toString", "prototype keys are not labels");
  assert.equal(fmtSize(512), "512 B");
  assert.equal(fmtSize(2048), "2 KB");
  assert.equal(fmtSize(5 * 1024 * 1024), "5.0 MB");
  const meta = auditMeta({ kind: "CONTRACT", sizeBytes: 10, fileName: "secret.pdf", note: "n" } as never);
  assert.deepEqual(meta, { kind: "CONTRACT", sizeBytes: 10 }, "no file name or note in the audit trail");
});

test("the list filter matches canReadDocument: HR head sees all, others only what they may open", () => {
  assert.deepEqual(documentReadWhere(hr), {});
  assert.deepEqual(documentReadWhere(emp), { OR: [{ visibility: "ORGANIZATION" }, { visibility: "EMPLOYEE", subjectId: "e1" }] });
  assert.deepEqual(documentReadWhere(admin), documentReadWhere({ id: "z", memberships: [] }).OR ? { OR: [{ visibility: "ORGANIZATION" }, { visibility: "EMPLOYEE", subjectId: "ad" }] } : {});
  // Private never appears for a non-HR viewer, in any branch.
  assert.ok(!JSON.stringify(documentReadWhere(emp)).includes("PRIVATE"));
});

test("status is derived from the expiry date: valid through the date itself, soon = 30 days", () => {
  const t = "2026-11-08";
  assert.equal(documentStatus(null, t), "NO_EXPIRY");
  assert.equal(documentStatus("2026-11-07", t), "EXPIRED");
  assert.equal(documentStatus("2026-11-08", t), "EXPIRING", "expires today: still valid, flagged soon");
  assert.equal(documentStatus("2026-12-08", t), "EXPIRING", "exactly 30 days ahead");
  assert.equal(documentStatus("2026-12-09", t), "VALID");
});

test("visibility and expiry validation", () => {
  assert.deepEqual(validateDocMeta({ visibility: "PRIVATE", expiresOn: "" }), { ok: true, visibility: "PRIVATE", expiresOn: null });
  const ok = validateDocMeta({ visibility: "ORGANIZATION", expiresOn: "2027-02-28" });
  assert.ok(ok.ok && ok.expiresOn?.toISOString().startsWith("2027-02-28"));
  for (const bad of [{ visibility: "", expiresOn: "" }, { visibility: "PUBLIC", expiresOn: "" }, { visibility: "constructor", expiresOn: "" },
    { visibility: "EMPLOYEE", expiresOn: "2027-02-30" }, { visibility: "EMPLOYEE", expiresOn: "tomorrow" }, { visibility: "EMPLOYEE", expiresOn: "1979-12-31" }, { visibility: "EMPLOYEE", expiresOn: "2101-01-01" }]) {
    assert.equal(validateDocMeta(bad).ok, false, JSON.stringify(bad));
  }
  assert.equal(visibilityLabel("ORGANIZATION"), "Organization");
});

test("filters: URL values are validated, HR-only filters are dropped for others, access is never widened", () => {
  const hrF = parseDocFilters({ q: " cv ", kind: "CONTRACT", visibility: "PRIVATE", status: "EXPIRED", person: "e1", page: "3" }, true);
  assert.deepEqual(hrF, { q: "cv", kind: "CONTRACT", visibility: "PRIVATE", status: "EXPIRED", person: "e1", page: 3 });
  const empF = parseDocFilters({ visibility: "PRIVATE", person: "e2", kind: "nope", status: "x", page: "-4" }, false);
  assert.deepEqual(empF, { q: "", kind: "", visibility: "", status: "", person: "", page: 1 });
  assert.deepEqual(documentFilterWhere(empF, "2026-11-08"), {}, "no filter means no extra clause");
  const w = documentFilterWhere(parseDocFilters({ q: "a", status: "EXPIRING", kind: "OTHER" }, false), "2026-11-08") as { AND: unknown[] };
  assert.equal(w.AND.length, 3);
  // The page ANDs the read filter first; a filter object never contains an OR that could replace it.
  const page = readFileSync("app/documents/page.tsx", "utf8");
  assert.ok(page.includes("AND: [documentReadWhere(user), documentFilterWhere(f, today)]"));
});

test("preview header is inline, sanitised, and only the download header is an attachment", () => {
  const h = inlineHeader('x"\r\ny.pdf');
  assert.ok(h.startsWith("inline;"));
  assert.equal(/[\r\n]/.test(h), false);
});

// Source guards: authorization sits in the server code, not in what the page shows (RULES 2.2, 2.4).
test("download/preview route, detail page and edit action all enforce the new read/manage rules", () => {
  const route = readFileSync("app/api/documents/[id]/route.ts", "utf8");
  assert.match(route, /canReadDocument\(user, doc\)/);
  assert.ok(route.indexOf("canReadDocument(user, doc)") < route.indexOf("getFile("), "permission before any disk read");
  assert.match(route, /document\.preview/);
  const page = readFileSync("app/documents/[id]/page.tsx", "utf8");
  assert.ok(page.indexOf("canReadDocument(user, d)") < page.indexOf("const manage = canManageDocuments"), "read check before anything is shown");
  const actions = readFileSync("app/documents/actions.ts", "utf8");
  const upd = actions.slice(actions.indexOf("export async function updateDocument"));
  assert.ok(upd.indexOf("canManageDocuments(user, doc.subjectId)") < upd.indexOf("tx.employeeDocument.update"));
  assert.ok(!/note[^\n]*metadata|metadata[^\n]*note:/.test(upd), "the note text is never written to the audit trail");
  assert.ok(readFileSync("lib/shell.tsx", "utf8").includes("documentReadWhere(user)"), "nav count uses the same read filter");
});
