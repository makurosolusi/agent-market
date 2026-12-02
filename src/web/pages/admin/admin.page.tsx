import { approveItem, listLog, listQueue, listReports, rejectItem, resolveReport, type Cursor, type Me } from "@/lib/account.client.ts";
import { useAsync } from "@/lib/use.async.ts";
import { isSuperAdmin } from "@/components/require.role.tsx";
import { LogPanel, QueuePanel, ReportsPanel } from "@/components/mod.panels.tsx";
import { ErrorState, StatusPage } from "@/components/state.views.tsx";
import { SettingsPage } from "@/pages/settings.page.tsx";
import { CategoriesPanel, FeaturedPanel } from "./catalog.panels.tsx";
import { usePaged } from "./staff.client.ts";
import { LoadMore } from "./staff.layout.tsx";
import { ADMIN_NAV, ConsoleShell } from "./console.shell.tsx";
import { SkeletonRows, toast, toastError } from "./console.ui.tsx";
import { Icons } from "@/lib/icons.ts";

export { ADMIN_NAV };

function Overview() {
  const counts = useAsync(async () => {
    const [q, r] = await Promise.all([listQueue(), listReports()]);
    const n = (p: Cursor<unknown> | null) => `${p?.items.length ?? 0}${p?.nextCursor ? "+" : ""}`;
    return { queue: n(q), reports: n(r) };
  }, "overview");
  if (counts.state === "loading") return <div role="status" aria-label="Loading" className="grid gap-3 sm:grid-cols-2"><div className="h-28 animate-pulse rounded-xl border bg-muted" /><div className="h-28 animate-pulse rounded-xl border bg-muted" /></div>;
  if (counts.state === "error") return <ErrorState message={counts.error.message} />;
  const card = "group flex min-h-11 flex-col gap-2 rounded-xl border bg-card p-5 hover:bg-surface-hover";
  const Stat = ({ href, n, label, Icon }: { href: string; n: string; label: string; Icon: typeof Icons.review }) => (
    <a href={href} className={card}>
      <span className="flex items-center justify-between text-sm text-muted-foreground"><span className="flex items-center gap-2"><Icon aria-hidden className="size-4" />{label}</span><Icons.next aria-hidden className="size-4 opacity-0 transition group-hover:opacity-100" /></span>
      <span className="text-3xl font-semibold tabular-nums">{n}</span>
    </a>
  );
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Stat href="/admin/queue" n={counts.data.queue} label="Versions waiting for review" Icon={Icons.review} />
      <Stat href="/admin/reports" n={counts.data.reports} label="Open reports" Icon={Icons.report} />
    </div>
  );
}

const LOADERS = { queue: listQueue, reports: listReports, audit: listLog } as const;

/** Review queue, reports or the audit log, paged with "Load more"; actions reload the list. */
function ModerationList({ what }: { what: keyof typeof LOADERS }) {
  const list = usePaged<unknown>((c) => LOADERS[what](c).then((p) => p!), what);
  const act = (f: () => Promise<unknown>, done: string) => {
    f().then(() => { toast(done); list.reload(); }, toastError);
  };
  if (list.first.state === "loading") return <SkeletonRows />;
  if (list.first.state === "error") return <ErrorState message={list.first.error.message} onRetry={list.reload} />;
  const items = list.items as never[];
  return (
    <>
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
  // Settings renders its own heading and save bar.
  return <ConsoleShell me={me} current={path} header={path !== "/admin/settings"}>{body}</ConsoleShell>;
}
