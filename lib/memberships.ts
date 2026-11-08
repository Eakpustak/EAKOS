/**
 * A person can belong to several departments. Per department they are a member or its head, and
 * exactly one department is their primary one (shown first, used as the default in forms).
 * This module turns what the admin form submitted into the rows to store, and is pure so the
 * rules can be tested without a database or session.
 */
export type MembershipRow = { departmentId: string; type: "HEAD" | "MEMBER"; isPrimary: boolean };

export type MembershipForm = {
  /** Department ids ticked as "member", in form order. */
  member: string[];
  /** Department ids ticked as "head". Being head implies being a member. */
  head: string[];
  /** Department id chosen as primary, if any. */
  primary: string | null;
};

export type Normalized = { ok: true; rows: MembershipRow[] } | { ok: false; error: string };

export function normalizeMemberships(form: MembershipForm, validIds?: ReadonlySet<string>): Normalized {
  const order: string[] = [];
  for (const id of [...form.member, ...form.head]) {
    const v = id.trim();
    if (v && !order.includes(v)) order.push(v);
  }
  if (order.length === 0) return { ok: false, error: "Choose at least one department." };
  if (validIds && order.some((id) => !validIds.has(id))) return { ok: false, error: "One of the chosen departments no longer exists." };

  const heads = new Set(form.head.map((s) => s.trim()));
  const primary = form.primary && order.includes(form.primary.trim()) ? form.primary.trim() : order[0];
  return {
    ok: true,
    rows: order.map((departmentId) => ({
      departmentId,
      type: heads.has(departmentId) ? "HEAD" : "MEMBER",
      isPrimary: departmentId === primary,
    })),
  };
}

/** Read the repeated `dept`, `head` and `primary` fields of the editor out of a form. */
export function readMembershipForm(fd: { getAll(name: string): unknown[]; get(name: string): unknown }): MembershipForm {
  const strings = (name: string) => fd.getAll(name).filter((v): v is string => typeof v === "string");
  const p = fd.get("primary");
  return { member: strings("dept"), head: strings("head"), primary: typeof p === "string" && p ? p : null };
}

/** Departments where the person used to be head and no longer is. */
export function droppedHeadships(before: MembershipRow[], after: MembershipRow[]): string[] {
  const nowHead = new Set(after.filter((r) => r.type === "HEAD").map((r) => r.departmentId));
  return before.filter((r) => r.type === "HEAD" && !nowHead.has(r.departmentId)).map((r) => r.departmentId);
}

/** True when the stored rows already equal the submitted ones (so the save can be a no-op). */
export function sameMemberships(a: MembershipRow[], b: MembershipRow[]): boolean {
  const key = (r: MembershipRow) => `${r.departmentId}|${r.type}|${r.isPrimary ? 1 : 0}`;
  const x = a.map(key).sort(); const y = b.map(key).sort();
  return x.length === y.length && x.every((v, i) => v === y[i]);
}

/** Display order: primary first, then by name. */
export function sortForDisplay<T extends { isPrimary: boolean; department: { name: string } }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary) || a.department.name.localeCompare(b.department.name));
}
