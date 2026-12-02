import { useState, type ReactNode } from "react";
import { Menu, type LucideIcon } from "lucide-react";
import type { Me } from "@/lib/account.client.ts";
import { cn } from "@/lib/cn.ts";
import { Icons, STAFF_NAV_ICON } from "@/lib/icons.ts";
import { isSuperAdmin } from "@/components/require.role.tsx";
import { ICON_BTN, Modal, Toaster } from "./console.ui.tsx";

export interface NavItem { href: string; label: string; description: string; icon: LucideIcon }
const item = (href: string, label: string, description: string): NavItem => ({ href, label, description, icon: STAFF_NAV_ICON[href]! });

export const ADMIN_NAV: NavItem[] = [
  item("/admin", "Overview", "What needs a moderator's attention right now."),
  item("/admin/settings", "Settings", "Site name, sign-in providers and AI keys."),
  item("/admin/queue", "Review queue", "Versions waiting for a human look before they are listed."),
  item("/admin/reports", "Reports", "Open reports from signed-in users."),
  item("/admin/audit", "Moderation log", "Every moderator and admin action, newest first."),
  item("/admin/featured", "Featured", "The agents shown first on the market, in order."),
  item("/admin/categories", "Categories", "Category chips on the market: label, bot face, order, visibility."),
];
export const DEV_NAV: NavItem[] = [
  item("/dev/users", "Users", "Every account: roles, status, sessions and audit trail."),
  item("/dev/team", "Team & invites", "Admins, super admins and pending invites."),
  item("/dev/logs", "Logs", "Recent server log lines, redacted."),
  item("/dev/system", "System", "Version, uptime, database, signing keys and backups."),
  item("/dev/flags", "Flags", "Feature switches that change how the market behaves."),
];

/** The nav item for a path (exact match), or undefined. */
export const navItemFor = (path: string) => [...ADMIN_NAV, ...DEV_NAV].find((i) => i.href === path);

function SideNav({ me, current, onPick }: { me: Me | null; current: string; onPick?: () => void }) {
  const groups = [{ title: "Admin", items: ADMIN_NAV }, ...(isSuperAdmin(me) ? [{ title: "Dev", items: DEV_NAV, note: "Super admin" }] : [])];
  return (
    <nav aria-label="Console" className="space-y-5">
      {groups.map((g) => (
        <div key={g.title}>
          <p className="mb-1 flex items-center gap-2 px-2.5 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            {g.title === "Admin" ? <Icons.admin aria-hidden className="size-3.5" /> : <Icons.dev aria-hidden className="size-3.5" />}{g.title}
          </p>
          <ul className="space-y-0.5">
            {g.items.map((i) => (
              <li key={i.href}>
                <a href={i.href} onClick={onPick} aria-current={i.href === current ? "page" : undefined}
                  className={cn("flex min-h-11 md:min-h-10 items-center gap-2.5 rounded-md px-2.5 text-sm font-medium text-muted-foreground hover:bg-surface-hover hover:text-foreground",
                    i.href === current && "bg-muted text-foreground")}>
                  <i.icon aria-hidden className="size-4 shrink-0" />{i.label}
                </a>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}

/**
 * Admin / Dev console frame: a sidebar with grouped sections (a drawer on phones), breadcrumbs, the page header
 * (title, description, primary actions) and the toast region. `current` is the open section's href.
 */
export function ConsoleShell({ me, current, actions, header = true, children }: {
  me: Me | null; current: string; actions?: ReactNode; header?: boolean; children: ReactNode;
}) {
  const [drawer, setDrawer] = useState(false);
  const page = navItemFor(current);
  const area = current.startsWith("/dev") ? { label: "Dev", href: "/dev/users" } : { label: "Admin", href: "/admin" };
  return (
    <div className="flex gap-8">
      <aside className="hidden w-56 shrink-0 lg:block">
        <div className="sticky top-20"><SideNav me={me} current={current} /></div>
      </aside>
      <Modal open={drawer} onClose={() => setDrawer(false)} label="Console navigation" side="left">
        <div className="flex items-center justify-between border-b px-4 py-3"><span className="font-semibold">Console</span>
          <button type="button" onClick={() => setDrawer(false)} aria-label="Close navigation" className={ICON_BTN}><Icons.close aria-hidden className="size-4" /></button>
        </div>
        <div className="p-3"><SideNav me={me} current={current} onPick={() => setDrawer(false)} /></div>
      </Modal>
      <div className="min-w-0 flex-1 space-y-5">
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => setDrawer(true)} aria-label="Open console navigation" aria-expanded={drawer} className={cn(ICON_BTN, "-ml-2 lg:hidden")}><Menu aria-hidden className="size-5" /></button>
          <nav aria-label="Breadcrumb">
            <ol className="flex flex-wrap items-center gap-1.5 text-sm text-muted-foreground">
              <li><a href={area.href} className="inline-flex min-h-11 items-center hover:text-foreground md:min-h-0">{area.label}</a></li>
              {page && <><li aria-hidden>/</li><li aria-current="page" className="text-foreground">{page.label}</li></>}
            </ol>
          </nav>
        </div>
        {header && page && (
          <header className="flex flex-wrap items-end justify-between gap-3 border-b pb-4">
            <div className="min-w-0">
              <h1 className="text-2xl font-semibold tracking-tight">{page.label}</h1>
              <p className="mt-1 text-sm text-muted-foreground">{page.description}</p>
            </div>
            {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
          </header>
        )}
        {children}
      </div>
      <Toaster />
    </div>
  );
}
