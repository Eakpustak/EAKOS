"use server";
import { REMINDER_SETTING, isRemindable, manualStage, parseReminderForm } from "@/lib/invoice-reminders";
import { sendReminderEmail } from "@/lib/invoice-reminders-server";
import { loadSmtpConfig } from "@/lib/mail";
import { todayStr } from "@/lib/tasks";
import { invoiceGstFacts, missingHsn } from "@/lib/gst";
import { can } from "@/lib/permissions";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { Prisma } from "@prisma/client";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { decideInvoice, LINE_SLOTS, validateInvoice, type InvoiceAction } from "@/lib/sales-invoices";
import { docCounterKey, formatDocNumber } from "@/lib/doc-template";
import { loadTemplate } from "@/lib/doc-template-store";
import { validateClient } from "@/lib/clients";
import { checkInvoiceLinks, effectiveLeadId, invoiceLeadNote } from "@/lib/deal-links";

/** Redirect back with a message. Never call inside try/catch (redirect throws). */
function back(path: string, kind: "error" | "ok", msg: string, keep?: Record<string, string>): never {
  redirect(`${path}?${new URLSearchParams({ [kind]: msg, ...(keep ?? {}) }).toString()}`);
}
const g = (f: FormData, k: string) => String(f.get(k) ?? "");
const isUnique = (e: unknown, field: string) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002" && JSON.stringify(e.meta ?? {}).includes(field);

async function requireManager() {
  const user = await requireUser();
  if (!can(user, "finance.records.manage")) {
    await db.auditEvent.create({ data: { actorUserId: user.id, action: "sales.write", resourceType: "sales-invoice", outcome: "denied" } });
    redirect("/");
  }
  return user;
}
const day = (s: string) => new Date(`${s}T00:00:00.000Z`);

// ---- Clients --------------------------------------------------------------------------------------------

export async function createClient(formData: FormData) {
  const user = await requireManager();
  const raw = { name: g(formData, "name"), email: g(formData, "email"), phone: g(formData, "phone"), address: g(formData, "address"), taxId: g(formData, "taxId"), stateCode: g(formData, "stateCode") };
  const token = g(formData, "clientToken");
  const fail = (m: string): never => back("/clients", "error", m, raw);
  if (token.length < 8 || token.length > 80) fail("Could not submit the form. Reload and try again.");
  if (await db.client.findUnique({ where: { clientToken: token }, select: { id: true } })) redirect("/clients");
  const v = validateClient(raw);
  if (!v.ok) return fail(v.error);
  try {
    await db.$transaction(async (tx) => {
      const c = await tx.client.create({ data: { name: v.name, nameKey: v.nameKey, email: v.email, phone: v.phone, address: v.address, taxId: v.taxId, stateCode: v.stateCode, createdById: user.id, clientToken: token } });
      await tx.auditEvent.create({ data: { actorUserId: user.id, action: "client.create", resourceType: "client", resourceId: c.id, outcome: "success" } });
    });
  } catch (e) {
    if (isUnique(e, "nameKey")) fail("A client with that name already exists.");
    if (isUnique(e, "clientToken")) redirect("/clients");
    console.error("createClient failed", e);
    fail("The client could not be saved. Nothing was added; please try again.");
  }
  revalidatePath("/clients");
  back("/clients", "ok", "Client added.");
}

/** Edit a client's contact and tax details (not the name, which keys the duplicate check). Draft invoices pick up the change when saved. */
export async function updateClient(formData: FormData) {
  const user = await requireManager();
  const id = g(formData, "id");
  const path = `/clients/${encodeURIComponent(id)}`;
  const cur = await db.client.findUnique({ where: { id }, select: { id: true, name: true } });
  if (!cur) back("/clients", "error", "That client no longer exists.");
  const v = validateClient({ name: cur!.name, email: g(formData, "email"), phone: g(formData, "phone"), address: g(formData, "address"), taxId: g(formData, "taxId"), stateCode: g(formData, "stateCode") });
  if (!v.ok) back(path, "error", v.error);
  const ok = v as Extract<typeof v, { ok: true }>;
  await db.$transaction([
    db.client.update({ where: { id }, data: { email: ok.email, phone: ok.phone, address: ok.address, taxId: ok.taxId, stateCode: ok.stateCode } }),
    db.auditEvent.create({ data: { actorUserId: user.id, action: "client.update", resourceType: "client", resourceId: id, outcome: "success" } }),
  ]);
  revalidatePath("/clients"); revalidatePath(path);
  back(path, "ok", "Client saved. Invoices already sent keep the details they were sent with.");
}

export async function setClientStatus(formData: FormData) {
  const user = await requireManager();
  const id = g(formData, "id");
  const to = g(formData, "to") === "ACTIVE" ? "ACTIVE" : "INACTIVE";
  const res = await db.client.updateMany({ where: { id, status: { not: to } }, data: { status: to } });
  if (res.count === 1) await db.auditEvent.create({ data: { actorUserId: user.id, action: "client.status", resourceType: "client", resourceId: id, outcome: "success", metadata: { to } } });
  revalidatePath("/clients");
  back("/clients", "ok", to === "ACTIVE" ? "Client reactivated." : "Client deactivated. Existing invoices are unchanged.");
}

// ---- Invoices -------------------------------------------------------------------------------------------

function readForm(f: FormData) {
  const rows = Array.from({ length: LINE_SLOTS }, (_, i) => ({ d: g(f, `d${i}`), q: g(f, `q${i}`), p: g(f, `p${i}`), t: g(f, `t${i}`), h: g(f, `h${i}`) }));
  return { leadId: g(f, "leadId"), projectId: g(f, "projectId"), clientId: g(f, "clientId"), currency: g(f, "currency"), issueDate: g(f, "issueDate"), dueDate: g(f, "dueDate"), discount: g(f, "discount"), notes: g(f, "notes"), rows };
}
/** Everything the form held, as query parameters, so a rejected form is not lost. */
function keepOf(form: ReturnType<typeof readForm>, token: string): Record<string, string> {
  const k: Record<string, string> = { clientId: form.clientId, currency: form.currency, issueDate: form.issueDate, dueDate: form.dueDate, discount: form.discount, notes: form.notes, clientToken: token };
  if (form.leadId) k.leadId = form.leadId;
  if (form.projectId) k.projectId = form.projectId;
  form.rows.forEach((r, i) => { if (r.d) k[`d${i}`] = r.d; if (r.q) k[`q${i}`] = r.q; if (r.p) k[`p${i}`] = r.p; if (r.t) k[`t${i}`] = r.t; if (r.h) k[`h${i}`] = r.h; });
  return k;
}

export async function saveInvoice(formData: FormData) {
  const user = await requireManager();
  const invoiceId = g(formData, "invoiceId");
  const editing = invoiceId !== "";
  const token = g(formData, "clientToken");
  const form = readForm(formData);
  const path = editing ? `/sales-invoices/${invoiceId}/edit` : "/sales-invoices/new";
  const fail = (m: string): never => back(path, "error", m, keepOf(form, token));

  if (!editing) {
    if (token.length < 8 || token.length > 80) fail("Could not submit the form. Reload and try again.");
    const dup = await db.salesInvoice.findUnique({ where: { clientToken: token }, select: { id: true, createdById: true } });
    if (dup) { if (dup.createdById !== user.id) fail("Could not submit the form."); redirect(`/sales-invoices/${dup.id}`); }
  }
  const v = validateInvoice(form);
  if (!v.ok) return fail(v.error);

  let existing: { id: string; clientId: string } | null = null;
  if (editing) {
    existing = await db.salesInvoice.findFirst({ where: { id: invoiceId, status: "DRAFT" }, select: { id: true, clientId: true } });
    if (!existing) back(`/sales-invoices/${invoiceId}`, "error", "Only a draft can be edited.");
  }
  // The client is read server-side. A new invoice needs an active client; an existing draft may keep its (possibly deactivated) one.
  const client = await db.client.findUnique({ where: { id: v.clientId }, select: { id: true, status: true, taxId: true, stateCode: true } });
  if (!client || (client.status !== "ACTIVE" && client.id !== existing?.clientId)) fail("Choose an active client.");

  // GST (lib/gst.ts): while it is on, taxed lines need HSN/SAC, and the supply type, place of supply and GSTINs are fixed on the draft.
  const tplNow = await loadTemplate();
  const gstFacts = tplNow.gst ? invoiceGstFacts(tplNow.gst, client!) : { gstMode: null, placeOfSupply: null, sellerGstin: null, buyerGstin: null };
  if (tplNow.gst) {
    if (v.currency !== "INR") fail("GST invoices are in INR. Change the currency, or turn GST off for this company.");
    const missing = missingHsn(v.lines);
    if (missing) fail(missing);
  }

  // V3: a new invoice may belong to a deal and its delivery project. The ids are only requests; they are read here, must agree with each other
  // and with the deal's client, and are stored once (an existing draft keeps the links it was created with).
  let leadId: string | null = null, projectId: string | null = null;
  if (!editing && (form.leadId || form.projectId)) {
    const project = form.projectId ? await db.project.findUnique({ where: { id: form.projectId }, select: { id: true, handover: { select: { leadId: true } } } }) : null;
    const pj = project ? { id: project.id, handoverLeadId: project.handover?.leadId ?? null } : null;
    const wanted = effectiveLeadId(form.leadId || null, pj);
    const lead = wanted ? await db.lead.findUnique({ where: { id: wanted }, select: { id: true, clientId: true } }) : null;
    const chk = checkInvoiceLinks({ leadId: form.leadId || null, projectId: form.projectId || null, clientId: v.clientId, lead, project: pj });
    if (!chk.ok) fail(chk.message);
    const okLinks = chk as Extract<typeof chk, { ok: true }>;
    leadId = okLinks.leadId; projectId = okLinks.projectId;
  }

  const lineData = (id: string) => v.lines.map((l, i) => ({ invoiceId: id, position: i + 1, description: l.description, quantityMilli: l.quantityMilli, unitPriceMinor: l.unitPriceMinor, taxBps: l.taxBps, hsnSac: l.hsnSac }));
  const money = { currency: v.currency, issueDate: day(v.issueDate), dueDate: day(v.dueDate), discountBps: v.discountBps, subtotalMinor: v.totals.subtotalMinor, discountMinor: v.totals.discountMinor, taxMinor: v.totals.taxMinor, totalMinor: v.totals.totalMinor, notes: v.notes, clientId: v.clientId, ...gstFacts };

  let id: string;
  try {
    id = await db.$transaction(async (tx) => {
      if (existing) {
        const res = await tx.salesInvoice.updateMany({ where: { id: existing.id, status: "DRAFT" }, data: money });
        if (res.count !== 1) throw new Error("STALE");
        await tx.salesInvoiceLine.deleteMany({ where: { invoiceId: existing.id } });
        await tx.salesInvoiceLine.createMany({ data: lineData(existing.id) });
        await tx.salesInvoiceEvent.create({ data: { invoiceId: existing.id, actorId: user.id, action: "edit", fromStatus: "DRAFT", toStatus: "DRAFT" } });
        await tx.auditEvent.create({ data: { actorUserId: user.id, action: "sales-invoice.edit", resourceType: "sales-invoice", resourceId: existing.id, outcome: "success", metadata: { totalMinor: v.totals.totalMinor, currency: v.currency } } });
        return existing.id;
      }
      const year = new Date().getUTCFullYear();
      const tpl = await loadTemplate(tx);
      const key = docCounterKey(tpl.invoicePrefix, tpl, year);
      const c = await tx.docCounter.upsert({ where: { key }, create: { key, next: 2 }, update: { next: { increment: 1 } }, select: { next: true } });
      const inv = await tx.salesInvoice.create({ data: { ...money, number: formatDocNumber(tpl.invoicePrefix, tpl, year, c.next - 1), createdById: user.id, clientToken: token, leadId, projectId } });
      if (leadId) {
        await tx.leadInteraction.create({ data: { leadId, actorId: user.id, type: "NOTE", summary: invoiceLeadNote(inv.number, user.displayName, null) } });
        await tx.lead.updateMany({ where: { id: leadId }, data: { lastActivityAt: new Date() } });
      }
      await tx.salesInvoiceLine.createMany({ data: lineData(inv.id) });
      await tx.salesInvoiceEvent.create({ data: { invoiceId: inv.id, actorId: user.id, action: "create", toStatus: "DRAFT" } });
      await tx.auditEvent.create({ data: { actorUserId: user.id, action: "sales-invoice.create", resourceType: "sales-invoice", resourceId: inv.id, outcome: "success", metadata: { totalMinor: v.totals.totalMinor, currency: v.currency, ...(leadId ? { leadId } : {}), ...(projectId ? { projectId } : {}) } } });
      return inv.id;
    });
  } catch (e) {
    if (e instanceof Error && e.message === "STALE") back(`/sales-invoices/${invoiceId}`, "error", "This invoice changed since you opened it. Review it and try again.");
    if (isUnique(e, "clientToken")) {
      const again = await db.salesInvoice.findUnique({ where: { clientToken: token }, select: { id: true, createdById: true } });
      if (again && again.createdById === user.id) redirect(`/sales-invoices/${again.id}`);
    }
    console.error("saveInvoice failed", e);
    fail("The invoice could not be saved. Nothing was changed; please try again.");
  }
  revalidatePath("/sales-invoices");
  back(`/sales-invoices/${id!}`, "ok", editing ? "Draft updated." : "Draft created.");
}

const SUCCESS: Record<InvoiceAction, string> = { send: "Marked as sent.", pay: "Payment recorded.", cancel: "Invoice cancelled. It stays on record." };

/** One entry point for send, pay and cancel. The write is guarded on the status AND paid amount that were read. */
export async function actOnInvoice(formData: FormData) {
  const user = await requireManager();
  const id = g(formData, "invoiceId");
  const action = g(formData, "action");
  const path = `/sales-invoices/${id}`;
  const inv = await db.salesInvoice.findUnique({ where: { id }, select: { id: true, status: true, totalMinor: true, paidMinor: true } });
  if (!inv) back("/sales-invoices", "error", "That invoice is not available.");
  const i = inv!;
  const dec = decideInvoice(user, i, action, g(formData, "text"), g(formData, "amount"));
  if (!dec.ok) back(path, "error", dec.message);
  const ok = dec as Extract<typeof dec, { ok: true }>;
  try {
    await db.$transaction(async (tx) => {
      const res = await tx.salesInvoice.updateMany({
        where: { id: i.id, status: i.status as "DRAFT", paidMinor: i.paidMinor },
        data: { status: ok.to, paidMinor: ok.paidMinor, ...(action === "send" ? { sentAt: new Date() } : {}) },
      });
      if (res.count !== 1) throw new Error("STALE");
      await tx.salesInvoiceEvent.create({ data: { invoiceId: i.id, actorId: user.id, action, fromStatus: i.status, toStatus: ok.to, amountMinor: ok.amountMinor, comment: ok.comment } });
      await tx.auditEvent.create({ data: { actorUserId: user.id, action: `sales-invoice.${action}`, resourceType: "sales-invoice", resourceId: i.id, outcome: "success", metadata: ok.amountMinor ? { amountMinor: ok.amountMinor } : undefined } });
    });
  } catch (e) {
    if (e instanceof Error && e.message === "STALE") back(path, "error", "This invoice changed since you opened it. Review it and try again.");
    console.error("actOnInvoice failed", e);
    back(path, "error", "That could not be saved. Nothing was changed.");
  }
  revalidatePath("/sales-invoices");
  back(path, "ok", SUCCESS[action as InvoiceAction]);
}

// ---- Payment reminders (lib/invoice-reminders.ts) --------------------------------------------------------------------

/** Email the client a reminder now. At most one by hand per invoice per day; SMTP must be set up. */
export async function sendInvoiceReminder(formData: FormData) {
  const user = await requireManager();
  const id = g(formData, "invoiceId");
  const path = `/sales-invoices/${encodeURIComponent(id)}`;
  const inv = await db.salesInvoice.findUnique({
    where: { id },
    select: { id: true, number: true, status: true, currency: true, dueDate: true, totalMinor: true, paidMinor: true, createdById: true, client: { select: { name: true, email: true } } },
  });
  if (!inv) back("/sales-invoices", "error", "That invoice is not available.");
  if (!isRemindable(inv!)) back(path, "error", "Only sent invoices with money still owed can be reminded.");
  if (!inv!.client.email) back(path, "error", "The client has no email address.");
  if (!loadSmtpConfig()) back(path, "error", "Email is not set up on this server (SMTP), so nothing was sent.");
  const r = await sendReminderEmail(inv!, manualStage(todayStr()), user.id);
  await db.auditEvent.create({ data: { actorUserId: user.id, action: "sales-invoice.remind", resourceType: "sales-invoice", resourceId: id, outcome: r === "sent" ? "success" : "failure" } });
  revalidatePath(path);
  if (r === "skipped") back(path, "error", "A reminder was already sent by hand today.");
  if (r === "failed") back(path, "error", "The email could not be sent. The reason is shown under Payment reminders.");
  back(path, "ok", "Reminder emailed.");
}

/** Reminder settings (Finance managers). Client emails stay off until switched on. */
export async function saveReminderSettings(formData: FormData) {
  const user = await requireManager();
  const raw: Record<string, string> = {};
  for (const k of ["clientEmails", "daysBefore", "repeatDays", "maxOverdue"]) raw[k] = g(formData, k);
  const p = parseReminderForm(raw);
  if (!p.ok) back("/sales-invoices/reminders", "error", p.message);
  const value = JSON.stringify((p as { value: object }).value);
  await db.$transaction([
    db.appSetting.upsert({ where: { key: REMINDER_SETTING }, create: { key: REMINDER_SETTING, value, updatedById: user.id }, update: { value, updatedById: user.id } }),
    db.auditEvent.create({ data: { actorUserId: user.id, action: "sales-invoice.reminder_settings", resourceType: "app_setting", resourceId: REMINDER_SETTING, outcome: "success" } }),
  ]);
  revalidatePath("/sales-invoices/reminders");
  back("/sales-invoices/reminders", "ok", "Reminder settings saved.");
}
