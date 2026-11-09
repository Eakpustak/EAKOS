"use server";
import { can } from "@/lib/permissions";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { Prisma } from "@prisma/client";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { validateHolidayInput, type HolidayKind } from "@/lib/holidays";
import { calendarHref, parseCalendarParams } from "@/lib/holiday-calendar";
import { todayStr } from "@/lib/tasks";

const NOT_ALLOWED = "Only the HR head can change the holiday calendar.";

/** Where to return to. Built from validated view parameters, never from a client-supplied URL. */
function back(kind: "error" | "ok", msg: string, formData: FormData, date?: string): never {
  const p = parseCalendarParams({
    view: String(formData.get("view") ?? ""), year: date ? date.slice(0, 4) : String(formData.get("year") ?? ""),
    month: date ? date.slice(5, 7) : String(formData.get("month") ?? ""),
    q: String(formData.get("q") ?? ""), type: String(formData.get("ftype") ?? ""),
  }, todayStr());
  const href = calendarHref(p);
  redirect(`${href}${href.includes("?") ? "&" : "?"}${kind}=${encodeURIComponent(msg)}`);
}

function read(formData: FormData) {
  return {
    name: String(formData.get("name") ?? "").trim(),
    date: String(formData.get("date") ?? ""),
    type: String(formData.get("type") ?? ""),
    recurring: formData.get("recurring") === "on",
  };
}

function refresh() {
  for (const p of ["/holidays", "/leave/new", "/hr", "/"]) revalidatePath(p);
}

export async function addHoliday(formData: FormData) {
  const user = await requireUser();
  if (!can(user, "hr.holidays.manage")) back("error", NOT_ALLOWED, formData);
  const i = read(formData);
  const err = validateHolidayInput(i);
  if (err) back("error", err, formData, /^\d{4}-/.test(i.date) ? i.date : undefined);
  try {
    await db.$transaction(async (tx) => {
      const h = await tx.holiday.create({ data: { name: i.name, date: new Date(`${i.date}T00:00:00.000Z`), type: i.type as HolidayKind, recurring: i.recurring, createdById: user.id } });
      await tx.auditEvent.create({ data: { actorUserId: user.id, action: "holiday.add", resourceType: "holiday", resourceId: h.id, outcome: "success", metadata: { date: i.date, type: i.type, recurring: i.recurring } } });
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") back("error", "There is already a holiday on that date.", formData, i.date);
    console.error("addHoliday failed", e);
    back("error", "The holiday could not be saved. Nothing was changed.", formData, i.date);
  }
  refresh();
  back("ok", `${i.name} added.`, formData, i.date);
}

export async function updateHoliday(formData: FormData) {
  const user = await requireUser();
  if (!can(user, "hr.holidays.manage")) back("error", NOT_ALLOWED, formData);
  const id = String(formData.get("id") ?? "");
  const i = read(formData);
  const fail = (msg: string): never => {
    const p = new URLSearchParams({ error: msg });
    redirect(`/holidays/${encodeURIComponent(id)}?${p.toString()}`);
  };
  const before = await db.holiday.findUnique({ where: { id } });
  if (!before) back("error", "That holiday no longer exists.", formData);
  const err = validateHolidayInput(i);
  if (err) fail(err);
  const was = { date: before!.date.toISOString().slice(0, 10), name: before!.name, type: before!.type, recurring: before!.recurring };
  if (was.date === i.date && was.name === i.name && was.type === i.type && was.recurring === i.recurring) back("ok", "No changes to save.", formData, i.date);
  try {
    await db.$transaction(async (tx) => {
      await tx.holiday.update({ where: { id }, data: { name: i.name, date: new Date(`${i.date}T00:00:00.000Z`), type: i.type as HolidayKind, recurring: i.recurring } });
      await tx.auditEvent.create({ data: { actorUserId: user.id, action: "holiday.update", resourceType: "holiday", resourceId: id, outcome: "success", metadata: { before: was, after: { date: i.date, name: i.name, type: i.type, recurring: i.recurring } } } });
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") fail("There is already a holiday on that date.");
    console.error("updateHoliday failed", e);
    fail("The holiday could not be saved. Nothing was changed.");
  }
  refresh();
  back("ok", `${i.name} updated.`, formData, i.date);
}

export async function removeHoliday(formData: FormData) {
  const user = await requireUser();
  if (!can(user, "hr.holidays.manage")) back("error", NOT_ALLOWED, formData);
  const id = String(formData.get("id") ?? "");
  const h = await db.holiday.findUnique({ where: { id } });
  if (!h) back("ok", "That holiday was already removed.", formData);
  const date = h!.date.toISOString().slice(0, 10);
  try {
    await db.$transaction(async (tx) => {
      const res = await tx.holiday.deleteMany({ where: { id } });
      if (res.count === 1) {
        await tx.auditEvent.create({ data: { actorUserId: user.id, action: "holiday.remove", resourceType: "holiday", resourceId: id, outcome: "success", metadata: { date, name: h!.name, type: h!.type, recurring: h!.recurring } } });
      }
    });
  } catch (e) {
    console.error("removeHoliday failed", e);
    back("error", "That could not be removed. Nothing was changed.", formData, date);
  }
  refresh();
  back("ok", "Holiday removed.", formData, date);
}
