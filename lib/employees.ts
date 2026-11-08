/**
 * Employee directory and profile rules. Pure: no database, so they are unit tested.
 *
 * The directory lists names, emails, designations, departments and joining dates: the same audience as
 * the old Directory page (every signed-in user). Deactivated people are listed only for Administrators and
 * the HR head. Nothing sensitive (documents, leave, expenses) is shown here.
 */
import type { Prisma } from "@prisma/client";
import { isHrHead, type LeaveViewer } from "./leave";

export const MAX_DESIGNATION = 80;
export const MAX_QUERY = 100;
export const PAGE_SIZE = 25;
export const EARLIEST_JOIN = "1980-01-01";
const FUTURE_JOIN_DAYS = 90; // a person may be added shortly before they start

export type EmployeeViewer = LeaveViewer & { systemRole: string };

/** Who may list deactivated people. */
export function canSeeInactive(u: EmployeeViewer): boolean {
  return u.systemRole === "ADMIN" || isHrHead(u);
}

// ---- Profile input -----------------------------------------------------------------------------------------

const ISO = /^\d{4}-\d{2}-\d{2}$/;
function realDate(s: string): boolean {
  if (!ISO.test(s)) return false;
  const d = new Date(`${s}T00:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export type ProfileOk = { ok: true; designation: string | null; joinedOn: string | null };
export function validateProfile(rawDesignation: string, rawJoinedOn: string, todayISO: string): ProfileOk | { ok: false; error: string } {
  const designation = rawDesignation.replace(/\s+/g, " ").trim();
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(designation)) return { ok: false, error: "Designation contains characters that are not allowed." };
  if (designation.length > MAX_DESIGNATION) return { ok: false, error: `Designation is too long (max ${MAX_DESIGNATION} characters).` };
  const joined = rawJoinedOn.trim();
  if (joined) {
    if (!realDate(joined)) return { ok: false, error: "Enter the joining date as a real date." };
    if (joined < EARLIEST_JOIN) return { ok: false, error: `Joining date cannot be before ${EARLIEST_JOIN}.` };
    const limit = new Date(new Date(`${todayISO}T00:00:00.000Z`).getTime() + FUTURE_JOIN_DAYS * 86_400_000).toISOString().slice(0, 10);
    if (joined > limit) return { ok: false, error: `Joining date is too far in the future (max ${FUTURE_JOIN_DAYS} days ahead).` };
  }
  return { ok: true, designation: designation || null, joinedOn: joined || null };
}

// ---- Directory filters -------------------------------------------------------------------------------------

export type StatusFilter = "ACTIVE" | "DEACTIVATED" | "ALL";
export type DirectoryFilters = { q: string; dept: string; status: StatusFilter; page: number };

type Raw = { q?: string; dept?: string; status?: string; page?: string };

/** Reads untrusted query parameters. A status the viewer may not use falls back to ACTIVE. */
export function parseFilters(raw: Raw, u: EmployeeViewer): DirectoryFilters {
  const q = (typeof raw.q === "string" ? raw.q : "").replace(/\s+/g, " ").trim().slice(0, MAX_QUERY);
  const dept = typeof raw.dept === "string" ? raw.dept.trim().slice(0, 64) : "";
  const wanted = raw.status === "DEACTIVATED" || raw.status === "ALL" ? raw.status : "ACTIVE";
  const status: StatusFilter = wanted !== "ACTIVE" && !canSeeInactive(u) ? "ACTIVE" : wanted;
  const n = Number.parseInt(raw.page ?? "1", 10);
  const page = Number.isFinite(n) ? Math.max(1, Math.min(1000, n)) : 1;
  return { q, dept, status, page };
}

/** Prisma filter for the directory. Search matches name, email and designation (case-insensitive). */
export function directoryWhere(f: DirectoryFilters): Prisma.UserWhereInput {
  const and: Prisma.UserWhereInput[] = [];
  if (f.status !== "ALL") and.push({ status: f.status });
  if (f.dept) and.push({ memberships: { some: { departmentId: f.dept } } });
  if (f.q) {
    and.push({
      OR: [
        { displayName: { contains: f.q, mode: "insensitive" } },
        { email: { contains: f.q, mode: "insensitive" } },
        { designation: { contains: f.q, mode: "insensitive" } },
      ],
    });
  }
  return and.length ? { AND: and } : {};
}

/** Profile visibility: an inactive person's profile is visible only to those who may list them. */
export function canViewProfile(u: EmployeeViewer, target: { status: string }): boolean {
  return target.status === "ACTIVE" || canSeeInactive(u);
}

// ---- Display -----------------------------------------------------------------------------------------------

/** "2 years, 3 months", "5 months", "12 days", "Joined today", or "Starts in 4 days". */
export function tenureLabel(joinedISO: string | null, todayISO: string): string {
  if (!joinedISO || !realDate(joinedISO) || !realDate(todayISO)) return "";
  if (joinedISO > todayISO) {
    const n = Math.round((Date.parse(joinedISO) - Date.parse(todayISO)) / 86_400_000);
    return `Starts in ${n} day${n === 1 ? "" : "s"}`;
  }
  if (joinedISO === todayISO) return "Joined today";
  const [jy, jm, jd] = joinedISO.split("-").map(Number);
  const [ty, tm, td] = todayISO.split("-").map(Number);
  let months = (ty - jy) * 12 + (tm - jm);
  if (td < jd) months -= 1;
  if (months <= 0) {
    const days = Math.round((Date.parse(todayISO) - Date.parse(joinedISO)) / 86_400_000);
    return `${days} day${days === 1 ? "" : "s"}`;
  }
  const y = Math.floor(months / 12), m = months % 12;
  const parts = [y ? `${y} year${y === 1 ? "" : "s"}` : "", m ? `${m} month${m === 1 ? "" : "s"}` : ""].filter(Boolean);
  return parts.join(", ");
}
