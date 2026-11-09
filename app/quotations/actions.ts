"use server";
import { can } from "@/lib/permissions";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { Prisma } from "@prisma/client";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { todayStr } from "@/lib/tasks";
import { canConvert, decideQuotation, validateConversion, validateQuotation, type QuoteAction } from "@/lib/quotations";
import { LINE_SLOTS, computeTotals } from "@/lib/sales-invoices";
import { docCounterKey, formatDocNumber } from "@/lib/doc-template";
import { loadTemplate } from "@/lib/doc-template-store";

/** Redirect back with a message. Never call inside try/catch (redirect throws). */
function back(path: string, kind: "error" | "ok", msg: string, keep?: Record<string, string>): never {
  redirect(`${path}?${new URLSearchParams({ [kind]: msg, ...(keep ?? {}) }).toString()}`);
}
const g = (f: FormData, k: string) => String(f.get(k) ?? "");
const isUnique = (e: unknown, field: string) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002" && JSON.stringify(e.meta ?? {}).includes(field);
const day = (s: string) => new Date(`${s}T00:00:00.000Z`);
const iso = (d: Date) => d.toISOString().slice(0, 10);

async function requireManager() {
  const user = await requireUser();
  if (!can(user, "finance.records.manage")) {
    await db.auditEvent.create({ data: { actorUserId: user.id, action: "quotation.write", resourceType: "quotation", outcome: "denied" } });
    redirect("/");
  }
  return user;
}

function readForm(f: FormData) {
  const rows = Array.from({ length: LINE_SLOTS }, (_, i) => ({ d: g(f, `d${i}`), q: g(f, `q${i}`), p: g(f, `p${i}`), t: g(f, `t${i}`) }));
  return { clientId: g(f, "clientId"), currency: g(f, "currency"), issueDate: g(f, "issueDate"), validUntil: g(f, "validUntil"), discount: g(f, "discount"), terms: g(f, "terms"), notes: g(f, "notes"), rows };
}
/** Everything the form held, as query parameters, so a rejected form is not lost. */
function keepOf(form: ReturnType<typeof readForm>, token: string): Record<string, string> {
  const k: Record<string, string> = { clientId: form.clientId, currency: form.currency, issueDate: form.issueDate, validUntil: form.validUntil, discount: form.discount, terms: form.terms, notes: form.notes, clientToken: token };
  form.rows.forEach((r, i) => { if (r.d) k[`d${i}`] = r.d; if (r.q) k[`q${i}`] = r.q; if (r.p) k[`p${i}`] = r.p; if (r.t) k[`t${i}`] = r.t; });
  return k;
}

// ---- Create / edit a draft ------------------------------------------------------------------------------

export async function saveQuotation(formData: FormData) {
  const user = await requireManager();
  const quotationId = g(formData, "quotationId");
  const editing = quotationId !== "";
  const token = g(formData, "clientToken");
  const form = readForm(formData);
  const path = editing ? `/quotations/${quotationId}/edit` : "/quotations/new";
  const fail = (m: string): never => back(path, "error", m, keepOf(form, token));

  if (!editing) {
    if (token.length < 8 || token.length > 80) fail("Could not submit the form. Reload and try again.");
    const dup = await db.quotation.findUnique({ where: { clientToken: token }, select: { id: true, createdById: true } });
    if (dup) { if (dup.createdById !== user.id) fail("Could not submit the form."); redirect(`/quotations/${dup.id}`); }
  }
  const v = validateQuotation(form);
  if (!v.ok) return fail(v.error);

  let existing: { id: string; clientId: string } | null = null;
  if (editing) {
    existing = await db.quotation.findFirst({ where: { id: quotationId, status: "DRAFT" }, select: { id: true, clientId: true } });
    if (!existing) back(`/quotations/${quotationId}`, "error", "Only a draft can be edited.");
  }
  // The client is read server-side. A new quotation needs an active client; an existing draft may keep its (possibly deactivated) one.
  const client = await db.client.findUnique({ where: { id: v.clientId }, select: { id: true, status: true } });
  if (!client || (client.status !== "ACTIVE" && client.id !== existing?.clientId)) fail("Choose an active client.");

  const lineData = (id: string) => v.lines.map((l, i) => ({ quotationId: id, position: i + 1, description: l.description, quantityMilli: l.quantityMilli, unitPriceMinor: l.unitPriceMinor, taxBps: l.taxBps }));
  const money = { currency: v.currency, issueDate: day(v.issueDate), validUntil: day(v.validUntil), discountBps: v.discountBps, subtotalMinor: v.totals.subtotalMinor, discountMinor: v.totals.discountMinor, taxMinor: v.totals.taxMinor, totalMinor: v.totals.totalMinor, terms: v.terms, notes: v.notes, clientId: v.clientId };

  let id: string;
  try {
    id = await db.$transaction(async (tx) => {
      if (existing) {
        const res = await tx.quotation.updateMany({ where: { id: existing.id, status: "DRAFT" }, data: money });
        if (res.count !== 1) throw new Error("STALE");
        await tx.quotationLine.deleteMany({ where: { quotationId: existing.id } });
        await tx.quotationLine.createMany({ data: lineData(existing.id) });
        await tx.quotationEvent.create({ data: { quotationId: existing.id, actorId: user.id, action: "edit", fromStatus: "DRAFT", toStatus: "DRAFT" } });
        await tx.auditEvent.create({ data: { actorUserId: user.id, action: "quotation.edit", resourceType: "quotation", resourceId: existing.id, outcome: "success", metadata: { totalMinor: v.totals.totalMinor, currency: v.currency } } });
        return existing.id;
      }
      const year = new Date().getUTCFullYear();
      const tpl = await loadTemplate(tx);
      const key = docCounterKey(tpl.quotePrefix, tpl, year);
      const c = await tx.docCounter.upsert({ where: { key }, create: { key, next: 2 }, update: { next: { increment: 1 } }, select: { next: true } });
      const q = await tx.quotation.create({ data: { ...money, number: formatDocNumber(tpl.quotePrefix, tpl, year, c.next - 1), createdById: user.id, clientToken: token } });
      await tx.quotationLine.createMany({ data: lineData(q.id) });
      await tx.quotationEvent.create({ data: { quotationId: q.id, actorId: user.id, action: "create", toStatus: "DRAFT" } });
      await tx.auditEvent.create({ data: { actorUserId: user.id, action: "quotation.create", resourceType: "quotation", resourceId: q.id, outcome: "success", metadata: { totalMinor: v.totals.totalMinor, currency: v.currency } } });
      return q.id;
    });
  } catch (e) {
    if (e instanceof Error && e.message === "STALE") back(`/quotations/${quotationId}`, "error", "This quotation changed since you opened it. Review it and try again.");
    if (isUnique(e, "clientToken")) {
      const again = await db.quotation.findUnique({ where: { clientToken: token }, select: { id: true, createdById: true } });
      if (again && again.createdById === user.id) redirect(`/quotations/${again.id}`);
    }
    console.error("saveQuotation failed", e);
    fail("The quotation could not be saved. Nothing was changed; please try again.");
  }
  revalidatePath("/quotations");
  back(`/quotations/${id!}`, "ok", editing ? "Draft updated." : "Draft created.");
}

// ---- Send / accept / reject -----------------------------------------------------------------------------

const SUCCESS: Record<Exclude<QuoteAction, "convert">, string> = { send: "Marked as sent. The draft can no longer be edited.", accept: "Marked as accepted. You can now convert it to an invoice.", reject: "Marked as rejected." };

/** One entry point for send, accept and reject. The write is guarded on the status that was read. */
export async function actOnQuotation(formData: FormData) {
  const user = await requireManager();
  const id = g(formData, "quotationId");
  const action = g(formData, "action");
  const path = `/quotations/${id}`;
  const q = await db.quotation.findUnique({ where: { id }, select: { id: true, status: true, validUntil: true } });
  if (!q) back("/quotations", "error", "That quotation is not available.");
  const cur = q!;
  const dec = decideQuotation(user, { status: cur.status, validUntilISO: iso(cur.validUntil) }, action, g(formData, "text"), todayStr());
  if (!dec.ok) back(path, "error", dec.message);
  const ok = dec as Extract<typeof dec, { ok: true }>;
  const now = new Date();
  try {
    await db.$transaction(async (tx) => {
      const res = await tx.quotation.updateMany({
        where: { id: cur.id, status: cur.status },
        data: { status: ok.to, ...(action === "send" ? { sentAt: now } : { decidedAt: now }) },
      });
      if (res.count !== 1) throw new Error("STALE");
      await tx.quotationEvent.create({ data: { quotationId: cur.id, actorId: user.id, action, fromStatus: cur.status, toStatus: ok.to, comment: ok.comment } });
      await tx.auditEvent.create({ data: { actorUserId: user.id, action: `quotation.${action}`, resourceType: "quotation", resourceId: cur.id, outcome: "success" } });
    });
  } catch (e) {
    if (e instanceof Error && e.message === "STALE") back(path, "error", "This quotation changed since you opened it. Review it and try again.");
    console.error("actOnQuotation failed", e);
    back(path, "error", "That could not be saved. Nothing was changed.");
  }
  revalidatePath("/quotations");
  back(path, "ok", SUCCESS[action as keyof typeof SUCCESS]);
}

// ---- Convert an accepted quotation into a DRAFT sales invoice -------------------------------------------

export async function convertQuotation(formData: FormData) {
  const user = await requireManager();
  const id = g(formData, "quotationId");
  const path = `/quotations/${id}`;
  const q = await db.quotation.findUnique({
    where: { id },
    include: { lines: { orderBy: { position: "asc" } }, client: { select: { status: true } } },
  });
  if (!q) back("/quotations", "error", "That quotation is not available.");
  const cur = q!;
  const today = todayStr();
  const chk = canConvert(user, { status: cur.status, validUntilISO: iso(cur.validUntil) }, cur.client, today);
  if (!chk.ok) back(path, "error", chk.message);
  const due = validateConversion(today, g(formData, "dueDate"));
  if (!due.ok) back(path, "error", due.error);
  // The invoice is built from the stored lines with the shared maths. If that ever disagrees with the stored total, stop rather than invoice a different amount.
  const totals = computeTotals(cur.lines, cur.discountBps);
  if (totals.totalMinor !== cur.totalMinor) {
    console.error("convertQuotation total mismatch", cur.id);
    back(path, "error", "The quotation total does not match its lines, so it was not converted. Nothing was changed.");
  }
  const dueDate = (due as Extract<typeof due, { ok: true }>).dueDate;

  let invoiceId: string;
  try {
    invoiceId = await db.$transaction(async (tx) => {
      // The guard comes first: only one caller can move ACCEPTED -> CONVERTED. The unique quotationId on the invoice is the second lock.
      const res = await tx.quotation.updateMany({ where: { id: cur.id, status: "ACCEPTED" }, data: { status: "CONVERTED" } });
      if (res.count !== 1) throw new Error("STALE");
      const year = new Date().getUTCFullYear();
      const tpl = await loadTemplate(tx);
      const key = docCounterKey(tpl.invoicePrefix, tpl, year);
      const c = await tx.docCounter.upsert({ where: { key }, create: { key, next: 2 }, update: { next: { increment: 1 } }, select: { next: true } });
      const inv = await tx.salesInvoice.create({
        data: {
          number: formatDocNumber(tpl.invoicePrefix, tpl, year, c.next - 1), clientId: cur.clientId, currency: cur.currency, issueDate: day(today), dueDate: day(dueDate),
          discountBps: cur.discountBps, subtotalMinor: totals.subtotalMinor, discountMinor: totals.discountMinor, taxMinor: totals.taxMinor, totalMinor: totals.totalMinor,
          createdById: user.id, quotationId: cur.id,
        },
      });
      await tx.salesInvoiceLine.createMany({ data: cur.lines.map((l, i) => ({ invoiceId: inv.id, position: i + 1, description: l.description, quantityMilli: l.quantityMilli, unitPriceMinor: l.unitPriceMinor, taxBps: l.taxBps })) });
      await tx.salesInvoiceEvent.create({ data: { invoiceId: inv.id, actorId: user.id, action: "create", toStatus: "DRAFT", comment: `Converted from ${cur.number}` } });
      await tx.quotationEvent.create({ data: { quotationId: cur.id, actorId: user.id, action: "convert", fromStatus: "ACCEPTED", toStatus: "CONVERTED", comment: inv.number } });
      await tx.auditEvent.create({ data: { actorUserId: user.id, action: "quotation.convert", resourceType: "quotation", resourceId: cur.id, outcome: "success", metadata: { invoiceId: inv.id, totalMinor: totals.totalMinor, currency: cur.currency } } });
      return inv.id;
    });
  } catch (e) {
    if (e instanceof Error && e.message === "STALE") back(path, "error", "This quotation changed since you opened it. Review it and try again.");
    if (isUnique(e, "quotationId")) back(path, "error", "This quotation was already converted.");
    console.error("convertQuotation failed", e);
    back(path, "error", "It could not be converted. Nothing was changed; please try again.");
  }
  revalidatePath("/quotations");
  revalidatePath("/sales-invoices");
  back(`/sales-invoices/${invoiceId!}`, "ok", "Draft invoice created from the quotation. Review it, then send it.");
}
