import { useState } from "react";
import { CATEGORIES } from "@/lib/categories.ts";
import { Icons } from "@/lib/icons.ts";
import { navigate, pathHref, type Route } from "@/lib/path.route.ts";
import { usePackList } from "@/lib/use.pack.list.ts";
import type { PackQuery } from "@/lib/packs.client.ts";
import { PackCard } from "@/components/pack.card.tsx";
import { EmptyState, ErrorState, LoadingGrid } from "@/components/state.views.tsx";

const SORTS: { value: NonNullable<PackQuery["sort"]>; label: string }[] = [{ value: "downloads", label: "Most downloaded" }, { value: "updated", label: "Recently updated" }];
const select = "min-h-11 rounded-md border border-input bg-background px-2 text-sm";

/** /divisions: search, category and sort (kept in the URL), cards, empty state and cursor "Load more". */
export function PacksPage({ route }: { route: Route }) {
  const q = route.params.get("q") ?? "";
  const category = route.params.get("category") ?? "";
  const sort = SORTS.find((s) => s.value === route.params.get("sort"))?.value ?? "downloads";
  const list = usePackList({ q, category, sort });
  const [draft, setDraft] = useState(q);
  const go = (next: Partial<Record<"q" | "category" | "sort", string>>) => navigate(pathHref("/divisions", { q, category, sort: route.params.get("sort") ?? undefined, ...next }), true);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-0 flex-1 basis-64">
          <h1 className="text-3xl font-semibold tracking-tight">Divisions</h1>
          <p className="mt-1 text-muted-foreground">Teams of bots you hire in one step, with shared rules. Every member is pinned to a signed version.</p>
        </div>
        <a href="/build/division" className="inline-flex min-h-11 items-center gap-2 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground"><Icons.build aria-hidden className="size-4" />Build a division</a>
      </div>

      <form role="search" onSubmit={(e) => { e.preventDefault(); go({ q: draft.trim() }); }} className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-0 flex-1 basis-56">
          <span className="sr-only">Search divisions</span>
          <Icons.search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <input type="search" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Search divisions" className="min-h-11 w-full rounded-md border border-input bg-background pr-3 pl-9 text-sm" />
        </label>
        <label className="flex items-center gap-2 text-sm">Category
          <select value={category} onChange={(e) => go({ category: e.target.value })} className={select}>
            <option value="">All</option>
            {CATEGORIES.map((c) => <option key={c} value={c}>{c[0]!.toUpperCase() + c.slice(1)}</option>)}
          </select>
        </label>
        <label className="flex items-center gap-2 text-sm">Sort
          <select value={sort} onChange={(e) => go({ sort: e.target.value })} className={select}>
            {SORTS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
          </select>
        </label>
        <button type="submit" className="inline-flex min-h-11 items-center gap-2 rounded-md border px-4 text-sm font-medium hover:bg-surface-hover">Search</button>
      </form>

      {list.status === "loading" && <LoadingGrid />}
      {list.status === "error" && <ErrorState message={list.error} onRetry={list.retry} />}
      {list.status === "ready" && list.items.length === 0 && (
        <EmptyState title="No divisions found" hint={q || category ? "Try a different search or clear the filters." : "Nobody has published a division yet."}>
          {q || category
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
    </div>
  );
}
