import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { csvCell, mapColumns, parseCsv, toCsv, MAX_ROWS } from "../lib/csv";
import { checkClients, checkHolidays, checkPeople, capErrors, COLUMNS } from "../lib/csv-import";
import { agingByCurrency, countByMonth, lastMonths, sumByCurrencyMonth, sumByKey, tasksByPerson } from "../lib/reports";

test("CSV out: quoting, formula guard, BOM, CRLF", () => {
  assert.equal(csvCell('He said "hi", then left'), '"He said ""hi"", then left"');
  assert.equal(csvCell("=HYPERLINK(\"x\")"), "\"'=HYPERLINK(\"\"x\"\")\"");
  assert.equal(csvCell("+91 98000"), "'+91 98000");
  assert.equal(csvCell("@cmd"), "'@cmd");
  assert.equal(csvCell(-12.5), "-12.5", "numbers are not text, so no guard");
  assert.equal(csvCell(null), "");
  assert.equal(csvCell(new Date("2027-01-05T10:00:00Z")), "2027-01-05");
  const out = toCsv(["A", "B"], [["x", "line1\nline2"]]);
  assert.ok(out.startsWith("﻿A,B\r\n"));
  assert.ok(out.endsWith('x,"line1\nline2"\r\n'));
});

test("CSV in: round-trips what we write; handles quotes, newlines, CRLF, BOM, blank lines", () => {
  const rows = [["Acme, Inc", 'Say "yes"', "two\nlines"], ["plain", "", "ok"]];
  const p = parseCsv(toCsv(["Name", "Note", "Extra"], rows));
  assert.ok(p.ok);
  if (p.ok) {
    assert.deepEqual(p.header, ["name", "note", "extra"]);
    assert.deepEqual(p.rows, rows);
  }
  const lf = parseCsv("a,b\n1,2\n\n3,4\n");
  assert.ok(lf.ok && lf.rows.length === 2);
  assert.equal(parseCsv('a\n"open').ok, false);
  assert.equal(parseCsv("").ok, false);
  const big = "h\n" + "x\n".repeat(MAX_ROWS + 5);
  assert.equal(parseCsv(big).ok, false);
});

test("columns: required ones must be there; unknown ones are reported; header is case- and space-insensitive", () => {
  const p = parseCsv("Email, Name ,Shoe size\nA@x.io,Asha,9\n");
  assert.ok(p.ok);
  if (!p.ok) return;
  const m = mapColumns(p, ["email", "name"], ["designation"]);
  assert.ok(m.ok);
  if (m.ok) {
    assert.deepEqual(m.records, [{ email: "A@x.io", name: "Asha", designation: "" }]);
    assert.deepEqual(m.ignored, ["shoe size"]);
  }
  const bad = mapColumns(p, ["email", "phone"], []);
  assert.match((bad as { error: string }).error, /Missing column: phone/);
});

const person = (o: Partial<Record<string, string>>) => ({ email: "", name: "", designation: "", departments: "", "head of": "", ...o });
test("people import: emails, duplicates, departments by name, heads", () => {
  const depts = new Map([["design", "d1"], ["marketing", "d2"]]);
  const r = checkPeople([
    person({ email: "Asha@Example.com", name: " Asha  Rao ", departments: "Design; Marketing", "head of": "design" }),
    person({ email: "asha@example.com", name: "Dup" }),
    person({ email: "taken@example.com", name: "T" }),
    person({ email: "nope", name: "N" }),
    person({ email: "x@example.com", name: "X", departments: "Finance" }),
  ], { existingEmails: new Set(["taken@example.com"]), departments: depts });
  assert.equal(r.rows.length, 1);
  assert.deepEqual(r.rows[0], { email: "asha@example.com", displayName: "Asha Rao", designation: null, departments: [{ departmentId: "d1", type: "HEAD", isPrimary: true }, { departmentId: "d2", type: "MEMBER", isPrimary: false }] });
  assert.deepEqual(r.errors.map((e) => e.slice(0, 6)), ["Row 3:", "Row 4:", "Row 5:", "Row 6:"]);
  assert.match(r.errors[3], /no department called "Finance"/);
});

test("clients and holidays import", () => {
  const c = checkClients([
    { name: "Acme", email: "", phone: "", address: "", "tax number": "29AAGCB7383J1Z4", "gst state": "" },
    { name: "acme", email: "", phone: "", address: "", "tax number": "", "gst state": "" },
    { name: "Old Co", email: "", phone: "", address: "", "tax number": "", "gst state": "" },
    { name: "Typo", email: "", phone: "", address: "", "tax number": "29AAGCB7383J1Z5", "gst state": "" },
  ], { existingKeys: new Set(["old co"]) });
  assert.equal(c.rows.length, 1);
  assert.equal(c.rows[0].stateCode, "29");
  assert.equal(c.errors.length, 3);
  const h = checkHolidays([
    { date: "2027-01-26", name: "Republic Day", type: "public", recurring: "yes" },
    { date: "2027-08-15", name: "Independence Day", type: "", recurring: "" },
    { date: "2027-01-26", name: "Again", type: "", recurring: "" },
    { date: "2027-13-01", name: "Bad", type: "", recurring: "" },
    { date: "2027-03-01", name: "X", type: "festival", recurring: "" },
  ], { existingDates: new Set() });
  assert.deepEqual(h.rows, [{ date: "2027-01-26", name: "Republic Day", type: "PUBLIC", recurring: true }, { date: "2027-08-15", name: "Independence Day", type: "COMPANY", recurring: false }]);
  assert.equal(h.errors.length, 3);
  assert.equal(capErrors(Array.from({ length: 60 }, (_, i) => String(i))).length, 51);
  for (const k of ["people", "clients", "holidays"] as const) assert.equal(COLUMNS[k].example.length, COLUMNS[k].required.length + COLUMNS[k].optional.length, `${k} template example fits the columns`);
});

test("report maths", () => {
  assert.deepEqual(lastMonths("2027-02-15", 4), ["2026-11", "2026-12", "2027-01", "2027-02"]);
  const months = lastMonths("2027-02-15", 2);
  assert.deepEqual(countByMonth([new Date("2027-01-03Z"), new Date("2027-02-28Z"), new Date("2026-05-01Z")], months), [1, 1]);
  const s = sumByCurrencyMonth([{ at: new Date("2027-01-03Z"), currency: "INR", minor: 100 }, { at: new Date("2027-01-04Z"), currency: "USD", minor: 5 }, { at: new Date("2027-02-01Z"), currency: "INR", minor: 50 }], months);
  assert.deepEqual([...s], [["INR", [100, 50]], ["USD", [5, 0]]], "currencies are never added together");
  const a = agingByCurrency([
    { dueISO: "2027-03-01", currency: "INR", outstandingMinor: 10 }, { dueISO: "2027-02-10", currency: "INR", outstandingMinor: 20 },
    { dueISO: "2026-10-01", currency: "INR", outstandingMinor: 40 }, { dueISO: "2027-01-01", currency: "INR", outstandingMinor: 0 },
  ], "2027-02-15");
  assert.deepEqual(a.get("INR"), [10, 20, 0, 0, 40]);
  const p = tasksByPerson([
    { assignee: "A", status: "TODO", dueISO: "2027-02-01", completedAt: null },
    { assignee: "A", status: "DONE", dueISO: null, completedAt: new Date("2027-02-10Z") },
    { assignee: "A", status: "DONE", dueISO: null, completedAt: new Date("2026-10-10Z") },
    { assignee: "B", status: "IN_PROGRESS", dueISO: null, completedAt: null },
    { assignee: "B", status: "BLOCKED", dueISO: "2027-03-01", completedAt: null },
  ], "2027-02-15");
  assert.deepEqual(p, [{ name: "B", open: 2, overdue: 0, doneRecent: 0 }, { name: "A", open: 1, overdue: 1, doneRecent: 1 }]);
  assert.deepEqual(sumByKey([{ key: "Travel", currency: "INR", minor: 5 }, { key: "Food", currency: "INR", minor: 9 }, { key: "Travel", currency: "INR", minor: 6 }]).map((r) => [r.key, r.minor]), [["Travel", 11], ["Food", 9]]);
});

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
test("wiring: exports use the list pages' access rules and are audited; imports are permission-checked and all-or-nothing", () => {
  const ex = read("lib/csv-export.ts");
  assert.match(ex, /where: visibleTaskWhere\(u\)/);
  assert.match(ex, /all \? \{\} : \{ requesterId: u\.id \}/);
  assert.match(ex, /all \? \{\} : \{ submittedById: u\.id \}/);
  assert.match(ex, /"sales-invoices": \{\s*if \(!can\(u, "finance\.records\.read"\)\) return null;/);
  assert.doesNotMatch(ex, /reason: true|decisionNote: true|passwordHash/, "no free-text personal fields, no secrets");
  assert.match(read("app/api/export/[kind]/route.ts"), /action: "export\.csv"/);
  const imp = read("app/import/actions.ts");
  assert.match(imp, /!can\(user, PERMISSION\[kind\]\)/);
  assert.match(imp, /if \(c\.errors\.length\) return c\.errors;[\s\S]*if \(checkOnly\) return/);
  assert.equal((imp.match(/db\.\$transaction\(/g) ?? []).length, 3, "each kind creates inside one transaction");
});
