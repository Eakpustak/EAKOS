"use server";
import { randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { revalidatePath } from "next/cache";
import { Prisma } from "@prisma/client";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { can } from "@/lib/permissions";
import { mapColumns, parseCsv } from "@/lib/csv";
import {
  COLUMNS, EMPTY_RESULT, ROW_LIMIT, capErrors, checkClients, checkHolidays, checkPeople, isImportKind, type ImportKind, type ImportResult,
} from "@/lib/csv-import";

const MAX_FILE = 2 * 1024 * 1024;
const PERMISSION: Record<ImportKind, Parameters<typeof can>[1]> = { people: "admin.users.manage", clients: "finance.records.manage", holidays: "hr.holidays.manage" };
const fail = (checkOnly: boolean, errors: string[], rows = 0, ignored: string[] = []): ImportResult => ({ ...EMPTY_RESULT, done: true, checkOnly, rows, errors: capErrors(errors), ignored });

/** Check, or check and create. All-or-nothing; the whole result comes back to the form (nothing goes in the URL). */
export async function runImport(_prev: ImportResult, formData: FormData): Promise<ImportResult> {
  const user = await requireUser();
  const kind = String(formData.get("kind") ?? "");
  const checkOnly = formData.get("checkOnly") === "on";
  if (!isImportKind(kind) || !can(user, PERMISSION[kind])) return fail(checkOnly, ["You cannot import this."]);
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) return fail(checkOnly, ["Choose a CSV file."]);
  if (file.size > MAX_FILE) return fail(checkOnly, ["The file is larger than 2 MB."]);
  const text = new TextDecoder("utf-8", { fatal: false }).decode(await file.arrayBuffer());
  if (text.includes("\u0000")) return fail(checkOnly, ["This does not look like a CSV file. In Excel use Save As → CSV UTF-8."]);
  const parsed = parseCsv(text);
  if (!parsed.ok) return fail(checkOnly, [parsed.error]);
  const mapped = mapColumns(parsed, COLUMNS[kind].required, COLUMNS[kind].optional);
  if (!mapped.ok) return fail(checkOnly, [mapped.error]);
  const records = mapped.records;
  if (records.length === 0) return fail(checkOnly, ["The file has a header row but no data rows."], 0, mapped.ignored);
  if (records.length > ROW_LIMIT[kind]) return fail(checkOnly, [`At most ${ROW_LIMIT[kind]} rows at a time; this file has ${records.length}.`], records.length, mapped.ignored);

  try {
    const created = await importKind(kind, records, user.id, checkOnly);
    if (typeof created !== "number") return fail(checkOnly, created, records.length, mapped.ignored);
    if (!checkOnly) {
      await db.auditEvent.create({ data: { actorUserId: user.id, action: "import.csv", resourceType: "import", resourceId: kind, outcome: "success", metadata: { rows: created } } });
      revalidatePath(kind === "people" ? "/admin/users" : kind === "clients" ? "/clients" : "/holidays");
    }
    return { done: true, checkOnly, rows: records.length, created: checkOnly ? 0 : created, errors: [], ignored: mapped.ignored };
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return fail(checkOnly, ["Someone added a matching record while this ran. Nothing was imported; check the file again."], records.length);
    console.error("runImport failed", e);
    return fail(checkOnly, ["The import failed. Nothing was imported; please try again."], records.length);
  }
}

/** Returns the number created (or that would be), or the list of problems. */
async function importKind(kind: ImportKind, records: Record<string, string>[], actorId: string, checkOnly: boolean): Promise<number | string[]> {
  if (kind === "people") {
    const [users, depts] = await Promise.all([db.user.findMany({ select: { email: true } }), db.department.findMany({ select: { id: true, name: true } })]);
    const c = checkPeople(records, { existingEmails: new Set(users.map((u) => u.email.toLowerCase())), departments: new Map(depts.map((d) => [d.name.toLowerCase(), d.id])) });
    if (c.errors.length) return c.errors;
    if (checkOnly) return c.rows.length;
    // Nobody knows these passwords: each person sets their own with "Forgot password?" (or the admin sets a temporary one).
    const hashes = await Promise.all(c.rows.map(() => bcrypt.hash(randomBytes(24).toString("base64url"), 10)));
    await db.$transaction(async (tx) => {
      for (const [i, r] of c.rows.entries()) {
        const u = await tx.user.create({ data: { email: r.email, displayName: r.displayName, designation: r.designation, passwordHash: hashes[i], mustChangePassword: true, memberships: { create: r.departments } } });
        await tx.auditEvent.create({ data: { actorUserId: actorId, action: "user.create", resourceType: "user", resourceId: u.id, outcome: "success", metadata: { departments: r.departments, via: "import" } } });
      }
    }, { timeout: 60_000 });
    return c.rows.length;
  }
  if (kind === "clients") {
    const existing = await db.client.findMany({ select: { nameKey: true } });
    const c = checkClients(records, { existingKeys: new Set(existing.map((x) => x.nameKey)) });
    if (c.errors.length) return c.errors;
    if (checkOnly) return c.rows.length;
    await db.$transaction(async (tx) => {
      for (const v of c.rows) {
        const cl = await tx.client.create({ data: { name: v.name, nameKey: v.nameKey, email: v.email, phone: v.phone, address: v.address, taxId: v.taxId, stateCode: v.stateCode, createdById: actorId } });
        await tx.auditEvent.create({ data: { actorUserId: actorId, action: "client.create", resourceType: "client", resourceId: cl.id, outcome: "success", metadata: { via: "import" } } });
      }
    }, { timeout: 60_000 });
    return c.rows.length;
  }
  const existing = await db.holiday.findMany({ select: { date: true } });
  const c = checkHolidays(records, { existingDates: new Set(existing.map((h) => h.date.toISOString().slice(0, 10))) });
  if (c.errors.length) return c.errors;
  if (checkOnly) return c.rows.length;
  await db.$transaction(async (tx) => {
    for (const h of c.rows) {
      const row = await tx.holiday.create({ data: { name: h.name, date: new Date(`${h.date}T00:00:00.000Z`), type: h.type, recurring: h.recurring, createdById: actorId } });
      await tx.auditEvent.create({ data: { actorUserId: actorId, action: "holiday.add", resourceType: "holiday", resourceId: row.id, outcome: "success", metadata: { date: h.date, via: "import" } } });
    }
  }, { timeout: 60_000 });
  return c.rows.length;
}
