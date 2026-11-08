/**
 * Lead search and filters. Pure: query parameters in, Prisma filter out, so the rules are unit tested.
 *
 * The result is ALWAYS combined (AND) with `visibleLeadWhere(user)` by the caller. Nothing here widens what a
 * person may see: an owner filter on someone else's leads simply matches nothing the viewer is allowed to read.
 */
import type { Prisma } from "@prisma/client";
import { LEAD_SOURCES, LEAD_STAGES, OPEN_STAGES } from "./leads";

export const MAX_Q = 100;
export const PAGE_SIZE = 25;
export const FOLLOW_UPS = ["overdue", "none"] as const;

export type LeadFilters = {
  scope: "mine" | "all";
  stage: string;          // "open" | "all" | a stage
  fu: "" | "overdue" | "none";
  q: string;
  owner: string;          // user id or ""
  source: string;         // one of LEAD_SOURCES or ""
  from: string;           // creation date, YYYY-MM-DD or ""
  to: string;
  page: number;
};

type Raw = Partial<Record<"scope" | "stage" | "fu" | "q" | "owner" | "source" | "from" | "to" | "page", string>>;

const ISO = /^\d{4}-\d{2}-\d{2}$/;
function realDate(s: string): boolean {
  if (!ISO.test(s)) return false;
  const d = new Date(`${s}T00:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** Digits of a phone-like string. */
export const phoneDigits = (s: string) => s.replace(/\D/g, "");

/** Reads untrusted query parameters; anything invalid is dropped rather than trusted. */
export function parseLeadFilters(raw: Raw, canSeeAll: boolean): LeadFilters {
  const stage = raw.stage === "all" || (LEAD_STAGES as readonly string[]).includes(raw.stage ?? "") ? raw.stage! : "open";
  const fu = (FOLLOW_UPS as readonly string[]).includes(raw.fu ?? "") ? (raw.fu as "overdue" | "none") : "";
  let from = realDate(raw.from ?? "") ? raw.from! : "";
  let to = realDate(raw.to ?? "") ? raw.to! : "";
  if (from && to && from > to) [from, to] = [to, from];
  const n = Number.parseInt(raw.page ?? "1", 10);
  return {
    scope: raw.scope === "all" && canSeeAll ? "all" : "mine",
    stage, fu,
    q: (raw.q ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_Q),
    owner: (raw.owner ?? "").trim().slice(0, 64),
    source: (LEAD_SOURCES as readonly string[]).includes(raw.source ?? "") ? raw.source! : "",
    from, to,
    page: Number.isFinite(n) ? Math.max(1, Math.min(1000, n)) : 1,
  };
}

/** Start of a calendar day in a timezone, as a UTC instant. */
export function dayStartUtc(dateISO: string, tz: string): Date {
  const [y, m, d] = dateISO.split("-").map(Number);
  const guess = Date.UTC(y, m - 1, d);
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" }).formatToParts(new Date(guess));
  const get = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  const asLocal = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return new Date(guess - (asLocal - guess));
}

/** True when the text looks like a phone number (digits and the usual separators only). */
export const looksLikePhone = (q: string) => /^[\d\s+().-]+$/.test(q) && phoneDigits(q).length >= 3;

/** Search terms: company, contact name, email, phone. Case-insensitive; phone matches on digits only. */
export function searchWhere(q: string): Prisma.LeadWhereInput | null {
  if (!q) return null;
  const or: Prisma.LeadWhereInput[] = [
    { organizationName: { contains: q, mode: "insensitive" } },
    { contactName: { contains: q, mode: "insensitive" } },
    { contactEmail: { contains: q, mode: "insensitive" } },
  ];
  if (looksLikePhone(q)) or.push({ contactPhoneDigits: { contains: phoneDigits(q) } });
  return { OR: or };
}

export function leadFilterWhere(f: LeadFilters, ownerUserId: string, today: Date, tz: string): Prisma.LeadWhereInput[] {
  const and: Prisma.LeadWhereInput[] = [];
  const open: Prisma.LeadWhereInput = { stage: { in: OPEN_STAGES } };
  // An owner filter means "look at that person's leads", so it replaces the My leads scope.
  if (f.scope === "mine" && !f.owner) and.push({ ownerId: ownerUserId });
  if (f.stage === "open") and.push(open);
  else if (f.stage !== "all") and.push({ stage: f.stage as (typeof LEAD_STAGES)[number] });
  if (f.fu === "overdue") and.push({ AND: [open, { nextFollowUpAt: { lt: today } }] });
  if (f.fu === "none") and.push({ AND: [open, { nextFollowUpAt: null }] });
  const s = searchWhere(f.q);
  if (s) and.push(s);
  if (f.owner) and.push({ ownerId: f.owner });
  if (f.source) and.push({ source: f.source });
  if (f.from) and.push({ createdAt: { gte: dayStartUtc(f.from, tz) } });
  if (f.to) and.push({ createdAt: { lt: new Date(dayStartUtc(f.to, tz).getTime() + 86_400_000) } });
  return and;
}

/** True when any filter beyond the defaults is active (shows "Clear"). */
export function isFiltered(f: LeadFilters): boolean {
  return !!(f.q || f.owner || f.source || f.from || f.to || f.fu || f.stage !== "open");
}
