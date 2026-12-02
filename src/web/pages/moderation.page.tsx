import { useState } from "react";
import { approveItem, listLog, listQueue, listReports, rejectItem, resolveReport } from "@/lib/account.client.ts";
import { isAdmin } from "@/components/require.role.tsx";
import { useAsync } from "@/lib/use.async.ts";
import { useMe } from "@/lib/use.me.ts";
import { LogPanel, QueuePanel, ReportsPanel } from "@/components/mod.panels.tsx";
import { ErrorState } from "@/components/state.views.tsx";

const TABS = [["queue", "Review queue"], ["reports", "Reports"], ["log", "Moderation log"]] as const;
type Tab = (typeof TABS)[number][0];

/** Moderator-only area: review queue, reports and the moderation log. Anyone else sees a plain "not available" message (the API enforces the role too). */
export function ModerationPage() {
  const me = useMe();
  const [tab, setTab] = useState<Tab>("queue");
  const [n, setN] = useState(0);
  const [err, setErr] = useState<Error | null>(null);
  const allowed = me.state === "ready" && isAdmin(me.data);
  const list = useAsync(async () => {
    if (!allowed) return null;
    return tab === "queue" ? { tab, page: await listQueue() } : tab === "reports" ? { tab, page: await listReports() } : { tab, page: await listLog() };
  }, `${tab}:${allowed}`, n);

  if (me.state === "loading") return <div role="status" aria-label="Loading" className="h-32 animate-pulse rounded-xl border bg-muted" />;
  if (!allowed) return <p>Moderation is only available to moderators. <a className="underline" href="/market">Back to the market</a></p>;
  const act = (f: () => Promise<unknown>) => { setErr(null); f().then(() => setN((x) => x + 1), (e: Error) => setErr(e)); };

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">Moderation</h1>
      <div role="tablist" aria-label="Moderation sections" className="flex flex-wrap gap-2">
        {TABS.map(([id, label]) => (
          <button key={id} role="tab" type="button" aria-selected={tab === id} onClick={() => setTab(id)}
            className={`min-h-11 rounded-md border px-4 text-sm font-medium ${tab === id ? "bg-muted" : ""}`}>{label}</button>
        ))}
      </div>
      {err && <ErrorState message={err.message} />}
      {list.state === "loading" && <div role="status" aria-label="Loading" className="h-32 animate-pulse rounded-xl border bg-muted" />}
      {list.state === "error" && <ErrorState message={list.error.message} onRetry={() => setN((x) => x + 1)} />}
      {list.state === "ready" && list.data && (
        <>
          {list.data.tab === "queue" && <QueuePanel items={list.data.page!.items} onApprove={(id) => act(() => approveItem(id))} onReject={(id, r) => act(() => rejectItem(id, r))} />}
          {list.data.tab === "reports" && <ReportsPanel items={list.data.page!.items} onResolve={(id, o) => act(() => resolveReport(id, o))} />}
          {list.data.tab === "log" && <LogPanel items={list.data.page!.items} />}
          {list.data.page!.nextCursor && <p className="text-sm text-muted-foreground">Showing the first page; older entries are not loaded yet.</p>}
        </>
      )}
    </div>
  );
}
