"use server";
import { invoiceGstFacts, missingHsn } from "@/lib/gst";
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
import { applyEffects } from "@/lib/workflow-server";
import { decideQuoteAcceptance, decideTransition } from "@/lib/workflow";
import { canEditDealQuotation, canQuoteLead, leadClientKey, quotationLeadNote, invoiceLeadNote, resolveDealClient, soleProjectId, type DealClientPlan } from "@/lib/deal-links";

/** Redirect back with a message. Never call inside try/catch (redirect throws). */
function back(path: string, kind: "error" | "ok", msg: string, keep?: Record<string, string>): never {
  redirect(`${path}?${new URLSearchParams({ [kind]: msg, ...(keep ?? {}) }).toString()}`);
}
const g = (f: FormData, k: string) => String(f.get(k) ?? "");
const isUnique = (e: unknown, field: string) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002" && JSON.stringify(e.meta ?? {}).includes(field);
const day = (s: string) => new Date(`${s}T00:00:00.000Z`);
const iso = (d: Date) => d.toISOString().slice(0, 10);

async function deny(userId: string): Promise<never> {
  await db.auditEvent.create({ data: { actorUserId: userId, action: "quotation.write", resourceType: "quotation", outcome: "denied" } });
  redirect("/");
}

/** Send, accept, reject and convert: the Finance head only. */
async function requireManager() {
  const user = await requireUser();
  if (!can(user, "finance.records.manage")) return deny(user.id);
  return user;
}

function readForm(f: FormData) {
  const rows = Array.from({ length: LINE_SLOTS }, (_, i) => ({ d: g(f, `d${i}`), q: g(f, `q${i}`), p: g(f, `p${i}`), t: g(f, `t${i}`), h: g(f, `h${i}`) }));
  return { leadId: g(f, "leadId"), clientId: g(f, "clientId"), currency: g(f, "currency"), issueDate: g(f, "issueDate"), validUntil: g(f, "validUntil"), discount: g(f, "discount"), terms: g(f, "terms"), notes: g(f, "notes"), rows };
}
/** Everything the form held, as query parameters, so a rejected form is not lost. */
function keepOf(form: ReturnType<typeof readForm>, token: string): Record<string, string> {
  const k: Record<string, string> = { clientId: form.clientId, currency: form.currency, issueDate: form.issueDate, validUntil: form.validUntil, discount: form.discount, terms: form.terms, notes: form.notes, clientToken: token };
  if (form.leadId) k.leadId = form.leadId;
  form.rows.forEach((r, i) => { if (r.d) k[`d${i}`] = r.d; if (r.q) k[`q${i}`] = r.q; if (r.p) k[`p${i}`] = r.p; if (r.t) k[`t${i}`] = r.t; if (r.h) k[`h${i}`] = r.h; });
  return k;
}

/** The deal will not take this change (paused, lost or cancelled). Thrown inside the transaction so nothing is saved, and shown as-is. */
class DealRefusal extends Error {}

const loadLead = (id: string) => db.lead.findUnique({ where: { id }, select: { id: true, ownerId: true, createdById: true, stage: true, organizationName: true, contactEmail: true, contactPhone: true, clientId: true } });

// ---- Create / edit a draft ------------------------------------------------------------------------------

export async function saveQuotation(formData: FormData) {
  const user = await requireUser();
  const quotationId = g(formData, "quotationId");
  const editing = quotationId !== "";
  const token = g(formData, "clientToken");
  const form = readForm(formData);
  // Finance may write any draft. Anyone else (a Sales owner or head) may only start a quotation for a deal, or edit a draft made for a deal they can still quote;
  // the deal itself is read and checked on the server below, never taken from the form.
  const isFinance = can(user, "finance.records.manage");
  if (!isFinance) {
    if (!editing && !form.leadId) return deny(user.id);
    if (editing) {
      const row = await db.quotation.findUnique({ where: { id: quotationId }, select: { status: true, leadId: true } });
      const own = row?.leadId ? await loadLead(row.leadId) : null;
      if (!row || !canEditDealQuotation(user, row, own)) return deny(user.id);
    }
  }
  const path = editing ? `/quotations/${quotationId}/edit` : "/quotations/new";
  const fail = (m: string): never => back(path, "error", m, keepOf(form, token));

  if (!editing) {
    if (token.length < 8 || token.length > 80) fail("Could not submit the form. Reload and try again.");
    const dup = await db.quotation.findUnique({ where: { clientToken: token }, select: { id: true, createdById: true } });
    if (dup) { if (dup.createdById !== user.id) fail("Could not submit the form."); redirect(`/quotations/${dup.id}`); }
  }
  const v = validateQuotation(form);
  if (!v.ok) return fail(v.error);
  // GST (lib/gst.ts): while it is on, taxed lines need HSN/SAC, so the invoice made from this quotation can be a valid tax invoice.
  if ((await loadTemplate()).gst) {
    if (v.currency !== "INR") fail("GST quotations are in INR. Change the currency, or turn GST off for this company.");
    const missing = missingHsn(v.lines);
    if (missing) fail(missing);
  }

  let existing: { id: string; clientId: string; leadId: string | null } | null = null;
  if (editing) {
    existing = await db.quotation.findFirst({ where: { id: quotationId, status: "DRAFT" }, select: { id: true, clientId: true, leadId: true } });
    if (!existing) back(`/quotations/${quotationId}`, "error", "Only a draft can be edited.");
    // One deal, one client: a draft made for a deal keeps the deal's client, whoever edits it.
    if (existing.leadId) {
      const deal = await db.lead.findUnique({ where: { id: existing.leadId }, select: { clientId: true } });
      if (deal?.clientId && deal.clientId !== v.clientId) fail("This deal already belongs to a client. The quotation must use that client.");
    }
  }
  // V3: a quotation made for a deal. The deal is read on the server and the caller must be allowed to manage it: the form's lead id is only a request.
  // Only a NEW quotation can be linked; an existing draft keeps the link it was created with.
  let lead: Awaited<ReturnType<typeof loadLead>> = null;
  let plan: DealClientPlan | null = null;
  if (!editing && form.leadId) {
    lead = await loadLead(form.leadId);
    const may = lead ? canQuoteLead(user, lead) : { ok: false as const, message: "That deal is not available." };
    if (!may.ok) fail(may.message);
    const matched = lead!.clientId ? null : await db.client.findUnique({ where: { nameKey: leadClientKey(lead!.organizationName) }, select: { id: true, status: true } });
    const p = resolveDealClient(lead!, v.clientId, matched);
    if (!p.ok) fail(p.message);
    plan = p as DealClientPlan;
  }
  // The client is read server-side. A new quotation needs an active client; an existing draft may keep its (possibly deactivated) one.
  const clientId = plan ? (plan.kind === "existing" ? plan.clientId : null) : v.clientId;
  if (clientId) {
    const client = await db.client.findUnique({ where: { id: clientId }, select: { id: true, status: true } });
    if (!client || (client.status !== "ACTIVE" && client.id !== existing?.clientId)) fail("Choose an active client.");
  }

  const lineData = (id: string) => v.lines.map((l, i) => ({ quotationId: id, position: i + 1, description: l.description, quantityMilli: l.quantityMilli, unitPriceMinor: l.unitPriceMinor, taxBps: l.taxBps, hsnSac: l.hsnSac }));
  const money = { currency: v.currency, issueDate: day(v.issueDate), validUntil: day(v.validUntil), discountBps: v.discountBps, subtotalMinor: v.totals.subtotalMinor, discountMinor: v.totals.discountMinor, taxMinor: v.totals.taxMinor, totalMinor: v.totals.totalMinor, terms: v.terms, notes: v.notes };

  let id: string;
  try {
    id = await db.$transaction(async (tx) => {
      if (existing) {
        const res = await tx.quotation.updateMany({ where: { id: existing.id, status: "DRAFT" }, data: { ...money, clientId: v.clientId } });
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
      // V3: the deal must still be open for quoting when we write (it may have been marked won or lost since it was read), and a client is made or linked once.
      let finalClientId = clientId;
      if (lead && plan) {
        // Slice 1.3: the workflow decides what making a quotation does to the deal (QUALIFIED -> PROPOSAL; already PROPOSAL stays) and guards the stage.
        const qd = decideTransition("quote_created", user, { lead: { id: lead.id, ownerId: lead.ownerId, createdById: lead.createdById, stage: lead.stage }, actorName: user.displayName });
        if (!qd.ok) throw new Error("LEAD_CHANGED");
        try { await applyEffects(tx, qd.effects, user.id); } catch (e) { throw e instanceof Error && e.message === "STALE" ? new Error("LEAD_CHANGED") : e; }
        if (plan.kind === "create") {
          const nc = plan.client;
          const made = await tx.client.create({ data: { name: nc.name, nameKey: nc.nameKey, email: nc.email, phone: nc.phone, address: nc.address, taxId: nc.taxId, createdById: user.id } });
          await tx.auditEvent.create({ data: { actorUserId: user.id, action: "client.create", resourceType: "client", resourceId: made.id, outcome: "success", metadata: { fromLeadId: lead.id } } });
          finalClientId = made.id;
        }
        if (plan.linkLead) {
          const set = await tx.lead.updateMany({ where: { id: lead.id, clientId: null }, data: { clientId: finalClientId! } });
          if (set.count !== 1) {
            const now = await tx.lead.findUnique({ where: { id: lead.id }, select: { clientId: true } });
            if (now?.clientId !== finalClientId) throw new Error("CLIENT_CONFLICT");
          }
        }
      }
      const c = await tx.docCounter.upsert({ where: { key }, create: { key, next: 2 }, update: { next: { increment: 1 } }, select: { next: true } });
      const number = formatDocNumber(tpl.quotePrefix, tpl, year, c.next - 1);
      const q = await tx.quotation.create({ data: { ...money, clientId: finalClientId!, leadId: lead?.id ?? null, number, createdById: user.id, clientToken: token } });
      if (lead) await tx.leadInteraction.create({ data: { leadId: lead.id, actorId: user.id, type: "NOTE", summary: quotationLeadNote(number, user.displayName, plan?.kind === "create") } });
      await tx.quotationLine.createMany({ data: lineData(q.id) });
      await tx.quotationEvent.create({ data: { quotationId: q.id, actorId: user.id, action: "create", toStatus: "DRAFT" } });
      await tx.auditEvent.create({ data: { actorUserId: user.id, action: "quotation.create", resourceType: "quotation", resourceId: q.id, outcome: "success", metadata: { totalMinor: v.totals.totalMinor, currency: v.currency, ...(lead ? { leadId: lead.id } : {}) } } });
      return q.id;
    });
  } catch (e) {
    if (e instanceof Error && e.message === "STALE") back(`/quotations/${quotationId}`, "error", "This quotation changed since you opened it. Review it and try again.");
    if (e instanceof Error && e.message === "LEAD_CHANGED") fail("This deal is no longer open for a quotation (it may have been won, lost or moved). Check the deal and try again.");
    if (e instanceof Error && e.message === "CLIENT_CONFLICT") fail("Someone linked this deal to a different client while you were saving. Reload the form and try again.");
    if (isUnique(e, "nameKey")) fail("A client with this name was just created. Reload the form, choose it from the list and save again.");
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
  const q = await db.quotation.findUnique({ where: { id }, select: { id: true, number: true, status: true, validUntil: true, leadId: true } });
  if (!q) back("/quotations", "error", "That quotation is not available.");
  const cur = q!;
  const dec = decideQuotation(user, { status: cur.status, validUntilISO: iso(cur.validUntil) }, action, g(formData, "text"), todayStr());
  if (!dec.ok) back(path, "error", dec.message);
  const ok = dec as Extract<typeof dec, { ok: true }>;
  const now = new Date();
  // Slice 1.3: accepting a quotation that belongs to a deal wins the deal, in the same transaction. A paused, lost or cancelled deal refuses the acceptance.
  const wins = action === "accept" && !!cur.leadId;
  try {
    await db.$transaction(async (tx) => {
      const res = await tx.quotation.updateMany({
        where: { id: cur.id, status: cur.status },
        data: { status: ok.to, ...(action === "send" ? { sentAt: now } : { decidedAt: now }) },
      });
      if (res.count !== 1) throw new Error("STALE");
      if (wins) {
        const deal = await tx.lead.findUnique({ where: { id: cur.leadId! }, select: { id: true, ownerId: true, createdById: true, stage: true, heldFromStage: true } });
        if (deal) {
          const verdict = decideQuoteAcceptance(user, { lead: deal, actorName: user.displayName, quotation: { id: cur.id, number: cur.number, status: "ACCEPTED" } });
          if (verdict.kind === "block") throw new DealRefusal(verdict.message);
          if (verdict.kind === "apply") await applyEffects(tx, verdict.decision.effects, user.id);
        }
      }
      await tx.quotationEvent.create({ data: { quotationId: cur.id, actorId: user.id, action, fromStatus: cur.status, toStatus: ok.to, comment: ok.comment } });
      await tx.auditEvent.create({ data: { actorUserId: user.id, action: `quotation.${action}`, resourceType: "quotation", resourceId: cur.id, outcome: "success" } });
    });
  } catch (e) {
    if (e instanceof DealRefusal) back(path, "error", e.message);
    if (e instanceof Error && e.message === "STALE") back(path, "error", "This quotation or its deal changed since you opened it. Review it and try again.");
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
    include: { lines: { orderBy: { position: "asc" } }, client: { select: { status: true, taxId: true, stateCode: true } } },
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
  // V3: the invoice stays on the same deal; it links to the deal's delivery project only when there is exactly one.
  const dealProjects = cur.leadId ? await db.project.findMany({ where: { handover: { leadId: cur.leadId } }, select: { id: true }, take: 2 }) : [];
  const projectId = soleProjectId(dealProjects.map((p) => p.id));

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
          createdById: user.id, quotationId: cur.id, leadId: cur.leadId, projectId,
          // GST facts fixed on the new draft, as when a draft is saved (lines missing HSN/SAC are caught when the draft is next saved).
          ...(tpl.gst && cur.currency === "INR" ? invoiceGstFacts(tpl.gst, cur.client) : {}),
        },
      });
      if (cur.leadId) {
        await tx.leadInteraction.create({ data: { leadId: cur.leadId, actorId: user.id, type: "NOTE", summary: invoiceLeadNote(inv.number, user.displayName, cur.number) } });
        await tx.lead.updateMany({ where: { id: cur.leadId }, data: { lastActivityAt: new Date() } });
      }
      await tx.salesInvoiceLine.createMany({ data: cur.lines.map((l, i) => ({ invoiceId: inv.id, position: i + 1, description: l.description, quantityMilli: l.quantityMilli, unitPriceMinor: l.unitPriceMinor, taxBps: l.taxBps, hsnSac: l.hsnSac })) });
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
