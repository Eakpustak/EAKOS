import { Activity, BarChart3, Briefcase, CalendarDays, Database, FileText, GitBranch, Globe, KeyRound, LayoutDashboard, Mail, MessageSquare, Search, Server, ShieldCheck, Wrench, type LucideIcon } from "lucide-react";
import { availability, DEFAULT_ICON, type AppIconKey } from "./launcher";

/** Keys come from APP_ICONS only; an unknown stored value falls back to the default icon. */
export const ICON_COMPONENTS: Record<AppIconKey, LucideIcon> = {
  "globe": Globe, "git-branch": GitBranch, "activity": Activity, "key-round": KeyRound, "search": Search,
  "layout-dashboard": LayoutDashboard, "briefcase": Briefcase, "mail": Mail, "file-text": FileText, "server": Server,
  "database": Database, "bar-chart": BarChart3, "calendar": CalendarDays, "message-square": MessageSquare, "shield": ShieldCheck, "wrench": Wrench,
};

export function AppIcon({ icon, className = "ic" }: { icon: string; className?: string }) {
  const Icon = ICON_COMPONENTS[icon as AppIconKey] ?? ICON_COMPONENTS[DEFAULT_ICON];
  return <Icon className={className} aria-hidden="true" />;
}

/** Availability never relies on colour alone: the label is always shown. */
export function AvailabilityBadge({ monitor }: { monitor: { status: string } | null | undefined }) {
  const a = availability(monitor);
  const cls = a.key === "up" ? "lv-resolved" : a.key === "down" ? "lv-rejected" : a.key === "maintenance" ? "lv-in_progress" : "lv-closed";
  return <span className={`badge ${cls}`}>{a.label}</span>;
}
