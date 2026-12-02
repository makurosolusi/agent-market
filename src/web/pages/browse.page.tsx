import { useAgentList } from "@/lib/use.agent.list.ts";
import { CATEGORIES } from "@/lib/categories.ts";
import { hashHref, type Route } from "@/lib/hash.route.ts";
import { cn } from "@/lib/cn.ts";
import { AgentCard } from "@/components/agent.card.tsx";
import { EmptyState, ErrorState, LoadingGrid } from "@/components/state.views.tsx";
import type { ListQuery } from "@/lib/market.client.ts";

const SORTS: { value: NonNullable<ListQuery["sort"]>; label: string }[] = [
  { value: "downloads", label: "Most downloaded" }, { value: "updated", label: "Recently updated" }, { value: "rating", label: "Top rated" },
];
const chip = "inline-flex min-h-11 items-center rounded-full border px-4 text-sm";

/** Browse route: search (`q`), category chips, sort, cursor-paged grid. Filters live in the URL hash. */
export function BrowsePage({ route }: { route: Route }) {
  const q = route.params.get("q") ?? "";
  const category = route.params.get("category") ?? "";
  const sort = (SORTS.find((s) => s.value === route.params.get("sort"))?.value ?? "downloads");
  const list = useAgentList({ q, category, sort });
  const href = (patch: Record<string, string>) => hashHref("/", { q, category, sort, ...patch });

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">{q ? `Results for "${q}"` : "Browse agents"}</h1>
      <div className="flex flex-wrap items-center gap-2">
        <nav aria-label="Category" className="flex flex-wrap gap-2">
          <a href={href({ category: "" })} aria-current={category === "" ? "true" : undefined} className={cn(chip, category === "" && "bg-primary text-primary-foreground")}>All</a>
          {CATEGORIES.map((c) => (
            <a key={c} href={href({ category: c })} aria-current={category === c ? "true" : undefined} className={cn(chip, category === c && "bg-primary text-primary-foreground")}>{c}</a>
          ))}
        </nav>
        <label className="ml-auto flex items-center gap-2 text-sm">
          Sort
          <select
            value={sort}
            onChange={(e) => { location.hash = href({ sort: e.target.value }); }}
            className="min-h-11 rounded-md border border-input bg-background px-2"
          >
            {SORTS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
          </select>
        </label>
      </div>

      {list.status === "loading" && <LoadingGrid />}
      {list.status === "error" && <ErrorState message={list.error} onRetry={list.retry} />}
      {list.status === "ready" && list.items.length === 0 && (
        <EmptyState title="No agents found" hint={q || category ? "Try a different search or clear the filters." : "Nothing has been published yet."}>
          {(q || category) && <a href="#/" className="mt-3 inline-flex min-h-11 items-center underline">Clear filters</a>}
        </EmptyState>
      )}
      {list.items.length > 0 && (
        <>
          <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">{list.items.map((a) => <AgentCard key={a.id} agent={a} />)}</ul>
          {list.nextCursor && (
            <div className="text-center">
              <button type="button" onClick={list.loadMore} disabled={list.more} className="min-h-11 rounded-md border px-6 text-sm font-medium hover:bg-surface-hover disabled:opacity-60">
                {list.more ? "Loading..." : "Load more"}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
