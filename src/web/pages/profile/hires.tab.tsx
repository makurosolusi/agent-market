import { useState } from "react";
import { shortDate } from "@/lib/format.ts";
import { agentHref } from "@/lib/path.route.ts";
import { useAsync } from "@/lib/use.async.ts";
import { Icons, PROFILE_TAB_ICON } from "@/lib/icons.ts";
import { EmptyState, ErrorState } from "@/components/state.views.tsx";
import { BotFace } from "@/bots/index.ts";
import { listMyHires, type MyHire } from "./profile.client.ts";

/** Bots this account hired, newest first, with Load more. */
export function HiresTab() {
  const [n, setN] = useState(0);
  const [more, setMore] = useState<{ items: MyHire[]; next: string | null; err: string | null } | null>(null);
  const first = useAsync(async () => (await listMyHires())!, "hires", n);
  if (first.state === "loading") return <div role="status" aria-label="Loading hires" className="h-32 animate-pulse rounded-xl border bg-muted" />;
  if (first.state === "error") return <ErrorState message={first.error.message} onRetry={() => { setMore(null); setN((x) => x + 1); }} />;
  const items = [...first.data.items, ...(more?.items ?? [])];
  const next = more ? more.next : first.data.nextCursor;
  if (!items.length) return <EmptyState icon={PROFILE_TAB_ICON["/profile/hires"]} title="You have not hired a bot yet" hint="Hire one from the market with claude-manager and it shows up here."><a href="/market" className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-md border px-4 text-sm font-medium"><Icons.market aria-hidden className="size-4" />Browse the market</a></EmptyState>;
  const loadMore = () => {
    listMyHires(next).then((p) => setMore({ items: [...(more?.items ?? []), ...p!.items], next: p!.nextCursor, err: null }), (e: Error) => setMore({ items: more?.items ?? [], next, err: e.message }));
  };
  return (
    <div className="space-y-3">
      <ul className="divide-y rounded-xl border bg-card">
        {items.map((h) => (
          <li key={h.id} className="flex items-center gap-3 p-3">
            <BotFace id="default" size={40} decorative className="shrink-0" />
            <div className="min-w-0 flex-1">
              <a href={agentHref(h.id)} className="font-medium break-words underline">{h.title}</a>
              <p className="text-sm text-muted-foreground break-all">{h.id} · v{h.version} · hired {shortDate(h.firstAt)}</p>
            </div>
          </li>
        ))}
      </ul>
      {more?.err && <p role="alert" className="text-sm text-danger">{more.err}</p>}
      {next && <button type="button" onClick={loadMore} className="inline-flex min-h-11 items-center gap-2 rounded-md border px-4 text-sm font-medium"><Icons.down aria-hidden className="size-4" />Load more</button>}
    </div>
  );
}
