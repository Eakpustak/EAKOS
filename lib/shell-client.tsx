"use client";
import { BrandMark } from "./brand";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { CommandPalette, type PaletteItem } from "./command-palette";
import { QuickCreate } from "./quick-create";
import { FileCheck, NotebookPen, Telescope, Eye, Gavel, PackageCheck, MessagesSquare, Video, Activity, Building2, LayoutGrid, Radio, BarChart3, Bell, Briefcase, Mail, Monitor, Moon, Sun, ListChecks, FileText, Receipt, FileSpreadsheet, RefreshCw, Rocket, ScrollText, Database, ShieldCheck, Server, Siren, ShoppingCart, LifeBuoy, Store, CalendarCheck, CalendarDays, HeartHandshake, ClipboardList, FolderKanban, Handshake, LayoutDashboard, Megaphone, Menu, Search, Settings, Users, UserCog, X, FileSignature, Timer, Inbox, Contact, Wallet, Gauge, LayoutTemplate, ChevronRight, CalendarCog, IdCard, FileStack, Stamp, PieChart, Upload, CalendarRange, Clock3, ClipboardCheck, Laptop, Vote } from "lucide-react";

const ICONS = { meetings: Video, work: LayoutDashboard, tasks: ClipboardList, handovers: Handshake, hub: Megaphone, leads: Briefcase, projects: FolderKanban, holidays: CalendarCheck, hr: HeartHandshake, leave: CalendarDays, bell: Bell, people: Users, admin: UserCog, email: Mail, settings: Settings, pipeline: BarChart3, checklists: ListChecks, documents: FileText, expenses: Receipt, purchases: ShoppingCart, service: LifeBuoy, vendors: Store, invoices: FileSpreadsheet, renewals: RefreshCw, assets: Server, incidents: Siren, monitoring: Activity, apps: LayoutGrid, releases: Rocket, pulse: Radio, department: Building2, search: Search, audit: ScrollText, backups: Database, access: ShieldCheck,
  quotations: FileSignature, clients: Contact, templates: LayoutTemplate, salary: Wallet, timelimits: Timer, intake: Inbox, status: Gauge,
  decisions: Gavel, requests: FileCheck, updates: NotebookPen, overview: Telescope, companyaccess: Eye, feasibility: PackageCheck, calendarsetup: CalendarCog, discord: MessagesSquare, roles: IdCard, records: FileStack, approvals: Stamp, reports: PieChart, import: Upload, calendar: CalendarRange, timesheet: Clock3, reviews: ClipboardCheck, equipment: Laptop, polls: Vote } as const;
export type NavIcon = keyof typeof ICONS;

/** True when `href` is the current page or one of its sub-pages ("/" only matches itself). */
export function isActivePath(path: string, href: string): boolean {
  return href === "/" ? path === "/" : path === href || path.startsWith(`${href}/`);
}

export function NavItem({ href, label, icon, count, countLabel = "unread" }: { href: string; label: string; icon: NavIcon; count?: number; countLabel?: string }) {
  const path = usePathname();
  const active = isActivePath(path, href);
  const Icon = ICONS[icon];
  return (
    <Link href={href} aria-current={active ? "page" : undefined}>
      <Icon className="ic" aria-hidden="true" />
      {label}
      {count ? <span className="count" aria-label={`${count} ${countLabel}`}>{count > 99 ? "99+" : count}</span> : null}
    </Link>
  );
}

/**
 * A labelled sidebar group that folds away (native <details>: keyboard and screen-reader friendly with no extra ARIA).
 * Open or closed is remembered in this browser. The group holding the current page always opens, and a closed group
 * shows the total of its counts so nothing waiting is hidden.
 */
export function NavSection({ label, hrefs, total, defaultCollapsed, children }: {
  label: string; hrefs: string[]; total: number; defaultCollapsed?: boolean; children: React.ReactNode;
}) {
  const path = usePathname();
  const hasActive = hrefs.some((h) => isActivePath(path, h));
  const key = `eakos-nav:${label}`;
  const [open, setOpen] = useState(!defaultCollapsed || hasActive);
  useEffect(() => {
    let saved: string | null = null;
    try { saved = localStorage.getItem(key); } catch { /* storage blocked: keep the default */ }
    setOpen(hasActive || (saved === null ? !defaultCollapsed : saved === "1"));
  }, [key, hasActive, defaultCollapsed]);
  return (
    <details className="nav-section" open={open} onToggle={(e) => {
      const now = e.currentTarget.open;
      if (now === open) return; // React set it (route change), not the person: don't overwrite their choice
      setOpen(now);
      try { localStorage.setItem(key, now ? "1" : "0"); } catch { /* ignore */ }
    }}>
      <summary className="nav-label">
        <span>{label}</span>
        {!open && total > 0 && <span className="count" aria-label={`${total} waiting`}>{total > 99 ? "99+" : total}</span>}
        <ChevronRight className="ic chev" aria-hidden="true" />
      </summary>
      <div className="nav">{children}</div>
    </details>
  );
}

type Theme = "system" | "light" | "dark";
const THEME_KEY = "eakos-theme";

/** Cycles system -> light -> dark. The choice is remembered in this browser only; the OS setting is the default. */
function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>("system");
  useEffect(() => {
    try {
      const t = localStorage.getItem(THEME_KEY);
      if (t === "light" || t === "dark") setTheme(t);
    } catch { /* storage can be blocked; the OS setting still applies */ }
  }, []);
  function next() {
    const n: Theme = theme === "system" ? "light" : theme === "light" ? "dark" : "system";
    setTheme(n);
    if (n === "system") document.documentElement.removeAttribute("data-theme");
    else document.documentElement.setAttribute("data-theme", n);
    try { if (n === "system") localStorage.removeItem(THEME_KEY); else localStorage.setItem(THEME_KEY, n); } catch { /* ignore */ }
  }
  const Icon = theme === "light" ? Sun : theme === "dark" ? Moon : Monitor;
  const label = theme === "system" ? "Theme: follows your device. Switch to light" : theme === "light" ? "Theme: light. Switch to dark" : "Theme: dark. Switch to follow your device";
  return (
    <button type="button" className="icon-btn" aria-label={label} title={label} onClick={next}>
      <Icon className="ic" aria-hidden="true" />
    </button>
  );
}

/** Desktop: sidebar is always visible. Mobile: a drawer toggled from the top bar. */
export function ShellFrame({ sidebar, context, unread, userName, palette, create, children }: {
  sidebar: React.ReactNode; context: React.ReactNode; unread: number; userName: string; palette: PaletteItem[]; create: { label: string; href: string }[]; children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const path = usePathname();
  const toggle = useRef<HTMLButtonElement>(null);
  const side = useRef<HTMLElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  const initials = userName.trim().split(/\s+/).filter(Boolean).map((p, i, a) => (i === 0 || i === a.length - 1 ? p[0] : "")).join("").toUpperCase() || "?";

  useEffect(() => setOpen(false), [path]);
  // Drawer open (mobile): move focus into it and make the page behind it unreachable, so Tab can't wander under the scrim.
  useEffect(() => {
    const main = mainRef.current;
    if (open) {
      main?.setAttribute("inert", "");
      side.current?.querySelector<HTMLElement>("a[href], button")?.focus();
    } else main?.removeAttribute("inert");
    return () => main?.removeAttribute("inert");
  }, [open]);
  // Widening the window to the desktop layout closes the drawer, so the page is never left inert.
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 52.0625rem)");
    const onChange = () => { if (mq.matches) setOpen(false); };
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { setOpen(false); toggle.current?.focus(); }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <div className="app" data-nav={open ? "open" : "closed"}>
      <a className="skip-link" href="#main">Skip to content</a>
      <aside ref={side} id="sidebar" className="sidebar" aria-label="Workspace navigation">{sidebar}</aside>
      <div className="scrim" onClick={() => setOpen(false)} aria-hidden="true" />
      <div className="content-col">
        <header className="topbar">
          <button ref={toggle} type="button" className="icon-btn menu-btn" aria-label={open ? "Close menu" : "Open menu"} aria-expanded={open} aria-controls="sidebar" onClick={() => setOpen((v) => !v)}>
            {open ? <X className="ic" aria-hidden="true" /> : <Menu className="ic" aria-hidden="true" />}
          </button>
          <span className="brand"><BrandMark /><span className="brand-name">EAK PUSTAK</span></span>
          <div className="topbar-ctx">{context}</div>
          <div className="topbar-actions">
            <CommandPalette items={palette} />
            <QuickCreate actions={create} />
            <ThemeToggle />
            <Link href="/notifications" className="icon-btn" aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"} title="Notifications">
              <Bell className="ic" aria-hidden="true" />
              {unread > 0 && <span className="dot" aria-hidden="true">{unread > 9 ? "9+" : unread}</span>}
            </Link>
            <Link href="/settings" className="avatar" aria-label="Account settings" title="Account settings">{initials}</Link>
          </div>
        </header>
        <main ref={mainRef} id="main" tabIndex={-1}>{children}</main>
      </div>
    </div>
  );
}
