import { Icons } from "@/lib/icons.ts";
import { navigate, pathHref, type Route } from "@/lib/path.route.ts";
import { usePackList } from "@/lib/use.pack.list.ts";
import type { PackQuery } from "@/lib/packs.client.ts";
import { PackCard } from "@/components/pack.card.tsx";
import { CatalogTabs } from "@/components/section.tabs.tsx";
import { EmptyState, ErrorState, LoadingGrid } from "@/components/state.views.tsx";
import { CategoryChips, FALLBACK_CATEGORIES } from "@/pages/market.page.tsx";

const SORTS: { value: NonNullable<PackQuery["sort"]>; label: string }[] = [{ value: "downloads", label: "Most downloaded" }, { value: "updated", label: "Recently updated" }];

/** /divisions: same layout as /market (section tabs, header search, category chips, sort) with the filters kept in the URL, cards, empty state and cursor "Load more". */
export function PacksPage({ route }: { route: Route }) {
  const q = route.params.get("q") ?? "";
  const category = route.params.get("category") ?? "";
  const sort = SORTS.find((s) => s.value === route.params.get("sort"))?.value ?? "downloads";
  const list = usePackList({ q, category, sort });
  const filtered = Boolean(q || category);
  const label = FALLBACK_CATEGORIES.find((c) => c.slug === category)?.label ?? category;

  return (
    <div className="space-y-6">
      <div className="space-y-4">
        <CatalogTabs active="/divisions" />
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-0 flex-1 basis-64">
            <h1 className="text-3xl font-semibold tracking-tight">{q ? `Results for "${q}"` : category ? label : "Divisions"}</h1>
            {!filtered && <p className="mt-1 text-muted-foreground">Teams of bots you hire in one step, with shared rules. Every member is pinned to a signed version.</p>}
          </div>
          <a href="/build/division" className="inline-flex min-h-11 items-center gap-2 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground"><Icons.add aria-hidden className="size-4" />New division</a>
        </div>
        <CategoryChips categories={FALLBACK_CATEGORIES} active={category} base="/divisions" />
      </div>

      <section aria-labelledby="results-title" className="space-y-4">
        <div className="flex flex-wrap items-end gap-2">
          <h2 id="results-title" className="text-xl font-semibold">{filtered ? "Matching divisions" : "All divisions"}</h2>
          <label className="ml-auto flex items-center gap-2 text-sm">Sort
            <select value={sort} onChange={(e) => navigate(pathHref("/divisions", { q, category, sort: e.target.value }), true)} className="min-h-11 rounded-md border border-input bg-background px-2">
              {SORTS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
          </label>
        </div>
        {list.status === "loading" && <LoadingGrid label="Loading divisions" />}
        {list.status === "error" && <ErrorState message={list.error} onRetry={list.retry} />}
        {list.status === "ready" && list.items.length === 0 && (
          <EmptyState title="No divisions found" hint={filtered ? "Try a different search or clear the filters." : "Nobody has published a division yet."}>
            {filtered
              ? <a href="/divisions" className="mt-3 inline-flex min-h-11 items-center gap-2 underline"><Icons.close aria-hidden className="size-4" />Clear filters</a>
              : <a href="/build/division" className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-md border px-4 text-sm font-medium"><Icons.build aria-hidden className="size-4" />Build the first one</a>}
          </EmptyState>
        )}
        {list.items.length > 0 && (
          <>
            <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">{list.items.map((p) => <PackCard key={p.id} pack={p} />)}</ul>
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
    </div>
  );
}
