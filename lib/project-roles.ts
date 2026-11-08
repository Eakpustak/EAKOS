/**
 * Project member roles. Pure, so the rules are unit tested.
 *
 * - A member's role is a row in ProjectRole chosen by id; the page shows the stored role name, never a guess.
 * - The project owner is NOT a member and has no role: they are always labelled "Project owner".
 * - Roles are never deleted. Deactivating hides a role from new assignments; existing members keep showing it.
 */
export const MIN_ROLE_NAME = 2;
export const MAX_ROLE_NAME = 40;
export const OWNER_LABEL = "Project owner";

/** Same normalisation as the DB unique key. */
export function roleNameKey(name: string): string {
  return name.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
}

export type RoleNameOk = { ok: true; name: string; nameKey: string };
export function validateRoleName(raw: string): RoleNameOk | { ok: false; error: string } {
  const name = raw.normalize("NFKC").replace(/\s+/g, " ").trim();
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(name)) return { ok: false, error: "Role name contains characters that are not allowed." };
  if (name.length < MIN_ROLE_NAME) return { ok: false, error: `Role name needs at least ${MIN_ROLE_NAME} characters.` };
  if (name.length > MAX_ROLE_NAME) return { ok: false, error: `Role name is too long (max ${MAX_ROLE_NAME}).` };
  if (roleNameKey(name) === roleNameKey(OWNER_LABEL)) return { ok: false, error: `"${OWNER_LABEL}" is reserved for the project owner.` };
  return { ok: true, name, nameKey: roleNameKey(name) };
}

/** A role may be given to a (new or changed) assignment only while active. */
export function canAssignRole(role: { active: boolean } | null | undefined): boolean {
  return !!role && role.active;
}

/** Who appears on the People list: the owner first, then members in the order they were added. */
export type PersonRow = { userId: string; name: string; label: string; isOwner: boolean; deactivated: boolean };
export function peopleRows(
  owner: { id: string; displayName: string; status: string },
  members: { userId: string; user: { displayName: string; status: string }; role: { name: string } }[],
): PersonRow[] {
  const rows: PersonRow[] = [{ userId: owner.id, name: owner.displayName, label: OWNER_LABEL, isOwner: true, deactivated: owner.status !== "ACTIVE" }];
  const seen = new Set([owner.id]);
  for (const m of members) {
    if (seen.has(m.userId)) continue; // a duplicate or the owner is listed once, as the owner
    seen.add(m.userId);
    rows.push({ userId: m.userId, name: m.user.displayName, label: m.role.name, isOwner: false, deactivated: m.user.status !== "ACTIVE" });
  }
  return rows;
}
