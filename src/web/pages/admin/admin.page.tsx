import { useState } from "react";
import { approveItem, listLog, listQueue, listReports, rejectItem, resolveReport, type Cursor, type Me } from "@/lib/account.client.ts";
import { useAsync } from "@/lib/use.async.ts";
import { isSuperAdmin } from "@/components/require.role.tsx";
import { LogPanel, QueuePanel, ReportsPanel } from "@/components/mod.panels.tsx";
import { ErrorState, StatusPage } from "@/components/state.views.tsx";
import { SettingsPage } from "@/pages/settings.page.tsx";
import { CategoriesPanel, FeaturedPanel } from "./catalog.panels.tsx";
import { usePaged } from "./staff.client.ts";
import { LoadMore, Notice, Skeleton, StaffLayout, type NavItem } from "./staff.layout.tsx";

export const ADMIN_NAV: NavItem[] = [
  { href: "/admin", label: "Overview" }, { href: "/admin/queue", label: "Review queue" }, { href: "/admin/reports", label: "Reports" },
  { href: "/admin/audit", label: "Audit log" }, { href: "/admin/featured", label: "Featured" }, { href: "/admin/categories", label: "Categories" },
  { href: "/admin/settings", label: "Settings" },
];

function Overview() {
  const counts = useAsync(async () => {
    const [q, r] = await Promise.all([listQueue(), listReports()]);
    const n = (p: Cursor<unknown> | null) => `${p?.items.length ?? 0}${p?.nextCursor ? "+" : ""}`;
    return { queue: n(q), reports: n(r) };
  }, "overview");
  if (counts.state === "loading") return <Skeleton />;
  if (counts.state === "error") return <ErrorState message={counts.error.message} />;
  const card = "block min-h-11 rounded-xl border bg-card p-4 hover:bg-surface-hover";
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <a href="/admin/queue" className={card}><p className="text-3xl font-semibold">{counts.data.queue}</p><p className="text-sm text-muted-foreground">versions waiting for review</p></a>
      <a href="/admin/reports" className={card}><p className="text-3xl font-semibold">{counts.data.reports}</p><p className="text-sm text-muted-foreground">open reports</p></a>
    </div>
  );
}

const LOADERS = { queue: listQueue, reports: listReports, audit: listLog } as const;

/** Review queue, reports or the audit log, paged with "Load more"; actions reload the list. */
function ModerationList({ what }: { what: keyof typeof LOADERS }) {
  const list = usePaged<unknown>((c) => LOADERS[what](c).then((p) => p!), what);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const act = (f: () => Promise<unknown>, done: string) => {
    setMsg(null);
    f().then(() => { setMsg({ ok: true, text: done }); list.reload(); }, (e: Error) => setMsg({ ok: false, text: e.message }));
  };
  if (list.first.state === "loading") return <Skeleton />;
  if (list.first.state === "error") return <ErrorState message={list.first.error.message} onRetry={list.reload} />;
  const items = list.items as never[];
  return (
    <>
      <Notice msg={msg} />
      {what === "queue" && <QueuePanel items={items} onApprove={(id) => act(() => approveItem(id), "Approved.")} onReject={(id, r) => act(() => rejectItem(id, r), "Rejected.")} />}
      {what === "reports" && <ReportsPanel items={items} onResolve={(id, o) => act(() => resolveReport(id, o), o === "actioned" ? "Marked actioned." : "Dismissed.")} />}
      {what === "audit" && <LogPanel items={items} />}
      <LoadMore next={list.next} busy={list.busy} error={list.moreError} onMore={list.more} />
    </>
  );
}

/** /admin/* for admins and super admins (RequireRole guards it; the API checks every call). */
export function AdminPage({ path, me }: { path: string; me: Me | null }) {
  const item = ADMIN_NAV.find((i) => i.href === path);
  if (!item) return <StatusPage code={404} title="Page not found" hint={`Nothing lives at ${path}.`} />;
  const body = {
    "/admin": <Overview />,
    "/admin/queue": <ModerationList key="queue" what="queue" />,
    "/admin/reports": <ModerationList key="reports" what="reports" />,
    "/admin/audit": <ModerationList key="audit" what="audit" />,
    "/admin/featured": <FeaturedPanel />,
    "/admin/categories": <CategoriesPanel />,
    "/admin/settings": <SettingsPage canEditSignIn={isSuperAdmin(me)} />,
  }[path];
  return (
    <StaffLayout title="Admin" items={ADMIN_NAV} current={path}>
      {path !== "/admin/settings" && <h1 className="text-2xl font-semibold">{item.label}</h1>}
      {body}
    </StaffLayout>
  );
}
