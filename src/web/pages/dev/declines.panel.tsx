/** /dev › Logs › Assistant declines: who the build assistant refused, and why (category only, never the message text). */
import { useEffect, useState } from "react";
import { listLog, type Cursor, type LogItem } from "@/lib/account.client.ts";
import { EmptyState, ErrorState } from "@/components/state.views.tsx";
import { BTN_SM, SkeletonRows } from "@/pages/admin/console.ui.tsx";
import { cn } from "@/lib/cn.ts";

export const DECLINE_ACTION = "assistant.decline";

/** Rows: user id, category, time. */
export function DeclineTable({ items }: { items: LogItem[] }) {
  if (!items.length) return <EmptyState title="No declines" hint="The assistant has not refused anyone yet." />;
  const th = "px-3 py-2.5 text-left text-xs font-medium text-muted-foreground";
  return (
    <div className="max-h-[36rem] overflow-auto rounded-xl border bg-card">
      <table className="w-full text-sm">
        <caption className="sr-only">Assistant declines</caption>
        <thead className="sticky top-0 border-b bg-card"><tr><th scope="col" className={th}>User ID</th><th scope="col" className={th}>Category</th><th scope="col" className={th}>Time</th></tr></thead>
        <tbody className="divide-y">
          {items.map((l) => (
            <tr key={l.id}>
              <td className="px-3 py-2 font-mono text-xs">{l.actorId ?? "-"}</td>
              <td className="px-3 py-2">{l.reason ?? "other"}</td>
              <td className="px-3 py-2 whitespace-nowrap text-muted-foreground"><time dateTime={l.createdAt}>{l.createdAt.slice(0, 19).replace("T", " ")}</time></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Newest declines first, loaded a page at a time. */
export function DeclinesPanel() {
  const [pages, setPages] = useState<Cursor<LogItem> | null>(null);
  const [items, setItems] = useState<LogItem[]>([]);
  const [err, setErr] = useState<Error | null>(null);
  const [busy, setBusy] = useState(true);
  const load = (cursor?: string | null) => {
    setBusy(true); setErr(null);
    listLog(cursor, DECLINE_ACTION).then((r) => { setPages(r); setItems((p) => [...(cursor ? p : []), ...(r?.items ?? [])]); }, setErr).finally(() => setBusy(false));
  };
  useEffect(() => load(), []);
  return (
    <section aria-label="Assistant declines" className="space-y-3">
      <p className="text-xs text-muted-foreground">Requests the build assistant refused: user id, category and time. The message text is never stored.</p>
      {busy && !items.length && <SkeletonRows rows={5} label="Loading declines" />}
      {err && <ErrorState message={err.message} onRetry={() => load(pages?.nextCursor)} />}
      {!err && (!busy || items.length > 0) && <DeclineTable items={items} />}
      {pages?.nextCursor && <button type="button" disabled={busy} onClick={() => load(pages.nextCursor)} className={cn(BTN_SM, "min-h-11 md:min-h-10")}>{busy ? "Loading…" : "Load more"}</button>}
    </section>
  );
}
