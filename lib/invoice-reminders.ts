/**
 * Payment reminders for sales invoices (feature: payment reminders). Pure: no DB, no SMTP.
 *
 * - Internal: the day after an unpaid invoice falls due, the person who created it (or, if they left, the Finance heads) gets one
 *   "An invoice is overdue" notification. Always on.
 * - Client emails: OFF until Finance turns them on. Then an unpaid invoice gets a friendly email `daysBefore` days before it is due
 *   (0 = none), one on the due date, and one every `repeatDays` after it, at most `maxOverdue` times.
 * - Each stage goes out once: the job records (invoice, stage, channel) under a unique key before sending. If the job was down, only
 *   the CURRENT stage is sent (never a burst of old ones).
 * - Only SENT and PARTIALLY_PAID invoices with money still owed; cancelled, paid and draft invoices are never reminded.
 * - Finance may also send one by hand from the invoice page, at most once a day.
 */

export type ReminderSettings = { clientEmails: boolean; daysBefore: number; repeatDays: number; maxOverdue: number };
export const DEFAULT_REMINDERS: ReminderSettings = { clientEmails: false, daysBefore: 3, repeatDays: 7, maxOverdue: 3 };
export const REMINDER_SETTING = "invoices.reminders";
export const LIMITS = { daysBefore: [0, 30], repeatDays: [1, 60], maxOverdue: [0, 12] } as const;

const DAY = 86_400_000;
const at = (s: string) => Date.parse(`${s}T00:00:00.000Z`);
const days = (fromISO: string, toISO: string) => Math.round((at(toISO) - at(fromISO)) / DAY);

export function parseReminderSettings(raw: string | null | undefined): ReminderSettings {
  if (!raw) return { ...DEFAULT_REMINDERS };
  try {
    const j = JSON.parse(raw) as Partial<Record<keyof ReminderSettings, unknown>>;
    const n = (k: keyof typeof LIMITS) => {
      const v = j[k];
      return typeof v === "number" && Number.isInteger(v) && v >= LIMITS[k][0] && v <= LIMITS[k][1] ? v : DEFAULT_REMINDERS[k];
    };
    return { clientEmails: j.clientEmails === true, daysBefore: n("daysBefore"), repeatDays: n("repeatDays"), maxOverdue: n("maxOverdue") };
  } catch {
    return { ...DEFAULT_REMINDERS };
  }
}

export function parseReminderForm(raw: Record<string, string>): { ok: true; value: ReminderSettings } | { ok: false; message: string } {
  const out: ReminderSettings = { ...DEFAULT_REMINDERS, clientEmails: raw.clientEmails === "on" };
  for (const k of ["daysBefore", "repeatDays", "maxOverdue"] as const) {
    const s = (raw[k] ?? "").trim();
    const [lo, hi] = LIMITS[k];
    if (!/^\d+$/.test(s) || Number(s) < lo || Number(s) > hi) return { ok: false, message: `${LABEL[k]} must be a whole number from ${lo} to ${hi}.` };
    out[k] = Number(s);
  }
  return { ok: true, value: out };
}
const LABEL = { daysBefore: "Days before the due date", repeatDays: "Days between overdue reminders", maxOverdue: "Overdue reminders" };

/** The stage an invoice is in today, or null when nothing is due (too early, or all overdue reminders were sent). */
export function currentStage(dueISO: string, todayISO: string, s: ReminderSettings): string | null {
  const d = days(dueISO, todayISO); // >0 = days past due
  if (d < 0) return s.daysBefore > 0 && -d <= s.daysBefore ? "before" : null;
  if (d === 0) return "due";
  const k = 1 + Math.floor((d - 1) / s.repeatDays);
  return k <= s.maxOverdue ? `overdue-${k}` : null;
}

export type Remindable = { status: string; totalMinor: number; paidMinor: number };
export function isRemindable(i: Remindable): boolean {
  return (i.status === "SENT" || i.status === "PARTIALLY_PAID") && i.totalMinor - i.paidMinor > 0;
}

/** First day past due: the internal notice goes out once. */
export function internalDue(dueISO: string, todayISO: string): boolean {
  return days(dueISO, todayISO) >= 1;
}

export const manualStage = (todayISO: string) => `manual-${todayISO}`;

export const STAGE_LABEL = (stage: string): string => {
  if (stage === "before") return "Before the due date";
  if (stage === "due") return "On the due date";
  if (stage === "overdue") return "Overdue notice to Finance";
  const o = /^overdue-(\d+)$/.exec(stage);
  if (o) return `Overdue reminder ${o[1]}`;
  if (stage.startsWith("manual-")) return "Sent by hand";
  return stage;
};

/** The reminder email. Money and dates come preformatted; no portal link (the client has no account). */
export function renderReminderEmail(x: {
  company: string; clientName: string; number: string; outstanding: string; dueDate: string; stage: string; paymentInfo: string | null; contact: string | null;
}): { subject: string; text: string } {
  const overdue = x.stage.startsWith("overdue") || x.stage.startsWith("manual");
  const subject = x.stage === "before"
    ? `${x.company}: invoice ${x.number} is due on ${x.dueDate}`
    : x.stage === "due" ? `${x.company}: invoice ${x.number} is due today` : `${x.company}: payment reminder for invoice ${x.number}`;
  const lines = [
    `Dear ${x.clientName},`,
    "",
    x.stage === "before" ? `This is a friendly reminder that invoice ${x.number} for ${x.outstanding} is due on ${x.dueDate}.`
      : x.stage === "due" ? `Invoice ${x.number} for ${x.outstanding} is due today (${x.dueDate}).`
      : `Our records show ${x.outstanding} still owed on invoice ${x.number}, which was due on ${x.dueDate}.`,
    overdue ? "If you have already paid, thank you, and please ignore this message or reply with the payment reference." : "",
    ...(x.paymentInfo ? ["", "How to pay:", x.paymentInfo] : []),
    ...(x.contact ? ["", `Questions: ${x.contact}`] : []),
    "",
    `Regards,`,
    x.company,
  ];
  return { subject, text: lines.filter((l, i, a) => !(l === "" && a[i - 1] === "")).join("\n") };
}
