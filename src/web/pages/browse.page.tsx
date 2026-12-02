import { useAgentList } from "@/lib/use.agent.list.ts";
import { navigate, pathHref, type Route } from "@/lib/path.route.ts";
import { AgentCard } from "@/components/agent.card.tsx";
import { Icons } from "@/lib/icons.ts";
import { EmptyState, ErrorState, LoadingGrid } from "@/components/state.views.tsx";
import type { ListQuery } from "@/lib/market.client.ts";

export const SORTS: { value: NonNullable<ListQuery["sort"]>; label: string }[] = [
  { value: "downloads", label: "Most downloaded" }, { value: "updated", label: "Recently updated" }, { value: "rating", label: "Top rated" },
];

/** The /market grid: filters from the URL (`q`, `category`, `sort`), a sort select and cursor "Load more". */
export function BrowseResults({ route, title }: { route: Route; title: string }) {
  const q = route.params.get("q") ?? "";
  const category = route.params.get("category") ?? "";
  const sort = SORTS.find((s) => s.value === route.params.get("sort"))?.value ?? "downloads";
  const list = useAgentList({ q, category, sort });

  return (
    <section aria-labelledby="results-title" className="space-y-4">
      <div className="flex flex-wrap items-end gap-2">
        <h2 id="results-title" className="text-xl font-semibold">{title}</h2>
        <label className="ml-auto flex items-center gap-2 text-sm">
          Sort
          <select
            value={sort}
            onChange={(e) => navigate(pathHref("/market", { q, category, sort: e.target.value }), true)}
            className="min-h-11 rounded-md border border-input bg-background px-2"
          >
            {SORTS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
          </select>
        </label>
      </div>

      {list.status === "loading" && <LoadingGrid />}
      {list.status === "error" && <ErrorState message={list.error} onRetry={list.retry} />}
      {list.status === "ready" && list.items.length === 0 && (
        <EmptyState title="No bots found" hint={q || category ? "Try a different search or clear the filters." : "Nothing has been published yet."}>
          {q || category
            ? <a href="/market" className="mt-3 inline-flex min-h-11 items-center gap-2 underline"><Icons.close aria-hidden className="size-4" />Clear filters</a>
            : <a href="/build" className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-md border px-4 text-sm font-medium"><Icons.build aria-hidden className="size-4" />Build the first one</a>}
        </EmptyState>
      )}
      {list.items.length > 0 && (
        <>
          <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">{list.items.map((a) => <AgentCard key={a.id} agent={a} />)}</ul>
          {list.nextCursor && (
            <div className="text-center">
              <button type="button" onClick={list.loadMore} disabled={list.more} className="inline-flex min-h-11 items-center gap-2 rounded-md border px-6 text-sm font-medium hover:bg-surface-hover disabled:opacity-60">
                <Icons.down aria-hidden className="size-4" />{list.more ? "Loading..." : "Load more"}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
