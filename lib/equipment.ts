/**
 * Company equipment. Pure.
 *
 * - Managed by an Administrator or the head of Operations (`people.equipment.manage`); everyone sees what they hold.
 * - Statuses: IN_STOCK -> ASSIGNED (to an active person) -> IN_STOCK (returned); either -> REPAIR -> IN_STOCK; IN_STOCK or REPAIR
 *   -> RETIRED (final). Every change is kept as an event.
 */
import { DEPT, isHeadOf, type DeptViewer } from "./dept-rules";

export const EQUIPMENT_STATUSES = ["IN_STOCK", "ASSIGNED", "REPAIR", "RETIRED"] as const;
export type EquipmentStatus = (typeof EQUIPMENT_STATUSES)[number];
export const EQUIPMENT_STATUS_LABEL: Record<EquipmentStatus, string> = { IN_STOCK: "In stock", ASSIGNED: "Assigned", REPAIR: "In repair", RETIRED: "Retired" };
export const EQUIPMENT_CATEGORIES = ["Laptop", "Desktop", "Monitor", "Phone", "Tablet", "Accessory", "Furniture", "Other"] as const;

export function canManageEquipment(u: DeptViewer & { systemRole?: string }): boolean {
  return u.systemRole === "ADMIN" || isHeadOf(u, DEPT.OPERATIONS);
}

export type EquipmentAction = "assign" | "return" | "repair" | "repaired" | "retire";
export const EQUIPMENT_ACTION_LABEL: Record<EquipmentAction, string> = { assign: "Assigned", return: "Returned", repair: "Sent for repair", repaired: "Back from repair", retire: "Retired" };
export function availableEquipmentActions(status: string): EquipmentAction[] {
  switch (status) {
    case "IN_STOCK": return ["assign", "repair", "retire"];
    case "ASSIGNED": return ["return", "repair"];
    case "REPAIR": return ["repaired", "retire"];
    default: return [];
  }
}
export function nextStatus(a: EquipmentAction): EquipmentStatus {
  return a === "assign" ? "ASSIGNED" : a === "repair" ? "REPAIR" : a === "retire" ? "RETIRED" : "IN_STOCK";
}

export type EquipmentInput = { tag: string; name: string; category: string; serial: string; purchasedOn: string; notes: string };
export function validateEquipment(i: EquipmentInput): { ok: true; tag: string; name: string; category: string; serial: string | null; purchasedOn: string | null; notes: string | null } | { ok: false; error: string } {
  const tag = i.tag.trim().toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9-]{1,30}$/.test(tag)) return { ok: false, error: "The asset tag is 2–31 letters, digits or dashes (for example LT-014)." };
  const name = i.name.trim();
  if (!name || name.length > 120) return { ok: false, error: "Give the item a name (up to 120 characters)." };
  if (!(EQUIPMENT_CATEGORIES as readonly string[]).includes(i.category)) return { ok: false, error: "Choose a category." };
  const serial = i.serial.trim();
  if (serial.length > 80) return { ok: false, error: "The serial number is too long." };
  if (i.purchasedOn && !/^\d{4}-\d{2}-\d{2}$/.test(i.purchasedOn)) return { ok: false, error: "The purchase date is not valid." };
  const notes = i.notes.trim();
  if (notes.length > 1000) return { ok: false, error: "The notes are too long (max 1000)." };
  return { ok: true, tag, name, category: i.category, serial: serial || null, purchasedOn: i.purchasedOn || null, notes: notes || null };
}
