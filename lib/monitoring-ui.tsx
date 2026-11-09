import { monitorStatusLabel } from "./monitoring";

/** Status never relies on colour alone: the label is always shown. */
export function MonitorStatusBadge({ status }: { status: string }) {
  const cls = status === "UP" ? "lv-resolved" : status === "DOWN" ? "lv-rejected" : status === "MAINTENANCE" ? "lv-in_progress" : "lv-closed";
  return <span className={`badge ${cls}`}>{monitorStatusLabel(status)}</span>;
}

export const pingLabel = (ms: number | null) => (ms === null ? "—" : `${ms} ms`);
