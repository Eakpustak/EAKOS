import { Prisma } from "@prisma/client";
import { db } from "./db";
import { loadTemplate } from "./doc-template-store";
import { loadSmtpConfig, sendMail } from "./mail";
import { formatMoney } from "./sales-invoices";
import { APP_TIME_ZONE, fmtDate } from "./tasks";
import { DEPT } from "./dept-rules";
import {
  REMINDER_SETTING, currentStage, internalDue, isRemindable, parseReminderSettings, renderReminderEmail, type ReminderSettings,
} from "./invoice-reminders";

const iso = (d: Date) => d.toISOString().slice(0, 10);
const isDup = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";

export async function loadReminderSettings(): Promise<ReminderSettings> {
  const row = await db.appSetting.findUnique({ where: { key: REMINDER_SETTING } });
  return parseReminderSettings(row?.value);
}

type Inv = {
  id: string; number: string; status: string; currency: string; dueDate: Date; totalMinor: number; paidMinor: number; createdById: string;
  client: { name: string; email: string | null };
};

/**
 * Claim (invoice, stage, email) and send. Returns "sent", "skipped" (already claimed, or no address) or "failed". The claim comes
 * first, so two jobs at once cannot both send; a failed send stays FAILED (shown on the invoice page) and is not retried by the job.
 */
export async function sendReminderEmail(inv: Inv, stage: string, sentById: string | null): Promise<"sent" | "skipped" | "failed"> {
  const cfg = loadSmtpConfig();
  if (!cfg || !inv.client.email) return "skipped";
  let id: string;
  try {
    id = (await db.invoiceReminder.create({ data: { invoiceId: inv.id, stage, channel: "email", status: "SENDING", sentTo: inv.client.email, sentById } })).id;
  } catch (e) {
    if (isDup(e)) return "skipped";
    throw e;
  }
  const tpl = await loadTemplate();
  const mail = renderReminderEmail({
    company: tpl.companyName, clientName: inv.client.name, number: inv.number, outstanding: formatMoney(inv.totalMinor - inv.paidMinor, inv.currency),
    dueDate: fmtDate(inv.dueDate), stage, paymentInfo: tpl.paymentInfo, contact: [tpl.email, tpl.phone].filter(Boolean).join(" · ") || null,
  });
  try {
    await sendMail(cfg, { to: inv.client.email, subject: mail.subject, text: mail.text, ...(tpl.email ? { replyTo: tpl.email } : {}) });
    await db.invoiceReminder.update({ where: { id }, data: { status: "SENT" } });
    return "sent";
  } catch (e) {
    await db.invoiceReminder.update({ where: { id }, data: { status: "FAILED", error: (e instanceof Error ? e.message : String(e)).slice(0, 300) } });
    return "failed";
  }
}

/** Who hears about an overdue invoice: its creator if still active, else the active Finance heads. */
async function overdueWatchers(createdById: string): Promise<string[]> {
  const creator = await db.user.findUnique({ where: { id: createdById }, select: { id: true, status: true } });
  if (creator?.status === "ACTIVE") return [creator.id];
  const heads = await db.departmentMembership.findMany({ where: { type: "HEAD", department: { slug: DEPT.FINANCE }, user: { status: "ACTIVE" } }, select: { userId: true } });
  return heads.map((h) => h.userId);
}

/** One pass of the background job. Safe to run often and twice at once. */
export async function runInvoiceReminders(now = new Date()): Promise<number> {
  const s = await loadReminderSettings();
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: APP_TIME_ZONE }).format(now);
  const t = Date.parse(`${today}T00:00:00.000Z`);
  // Window: from the furthest overdue stage still to send, to `daysBefore` ahead.
  const from = new Date(t - (s.repeatDays * Math.max(1, s.maxOverdue) + 1) * 86_400_000);
  const to = new Date(t + s.daysBefore * 86_400_000);
  const invoices = await db.salesInvoice.findMany({
    where: { status: { in: ["SENT", "PARTIALLY_PAID"] }, dueDate: { lte: to } },
    select: { id: true, number: true, status: true, currency: true, dueDate: true, totalMinor: true, paidMinor: true, createdById: true, client: { select: { name: true, email: true } } },
    take: 500, orderBy: { dueDate: "asc" },
  });
  let done = 0;
  for (const inv of invoices) {
    if (!isRemindable(inv)) continue;
    const due = iso(inv.dueDate);
    // Internal notice: once, on any pass from the day after it falls due (even if the invoice is older than the email window).
    if (internalDue(due, today)) {
      try {
        await db.$transaction(async (tx) => {
          await tx.invoiceReminder.create({ data: { invoiceId: inv.id, stage: "overdue", channel: "internal" } });
          for (const uid of await overdueWatchers(inv.createdById)) {
            await tx.notification.create({ data: { userId: uid, type: "sales-invoice.overdue", title: "An invoice is overdue", salesInvoiceId: inv.id } });
          }
        });
        done++;
      } catch (e) {
        if (!isDup(e)) console.error("[reminders] internal notice failed:", e instanceof Error ? e.message : e);
      }
    }
    if (s.clientEmails && inv.dueDate >= from) {
      const stage = currentStage(due, today, s);
      if (stage && (await sendReminderEmail(inv, stage, null)) === "sent") done++;
    }
  }
  return done;
}
