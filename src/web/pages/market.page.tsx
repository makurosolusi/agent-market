import type { AgentSummary } from "../../contract/contract.types.ts";
import { parseAgentList } from "../../contract/contract.validate.ts";
import { Icons } from "@/lib/icons.ts";
import { BotFace } from "@/bots/index.ts";
import { CATEGORIES } from "@/lib/categories.ts";
import { cn } from "@/lib/cn.ts";
import { listAgents, type ListQuery } from "@/lib/market.client.ts";
import { pathHref, type Route } from "@/lib/path.route.ts";
import { useAsync } from "@/lib/use.async.ts";
import { AgentCard } from "@/components/agent.card.tsx";
import { CatalogTabs } from "@/components/section.tabs.tsx";
import { ErrorState } from "@/components/state.views.tsx";
import { BrowseResults } from "@/pages/browse.page.tsx";

/** A browse category: `GET /v1/categories` item (PLAN §5). */
export interface Category { slug: string; label: string; botIcon: string }

/** Bot face per built-in category, used until `GET /v1/categories` exists (it is seeded from the same list). */
const CATEGORY_BOTS: Record<string, string> = { review: "reviewer", testing: "tester", docs: "writer", security: "knight", refactoring: "coder", devops: "releaser" };
export const FALLBACK_CATEGORIES: Category[] = CATEGORIES.map((c) => ({ slug: c, label: c[0]!.toUpperCase() + c.slice(1), botIcon: CATEGORY_BOTS[c] ?? "default" }));

/** GETs an optional catalogue endpoint; null when it is missing or fails, so the caller shows its fallback instead of an error. */
async function optionalJson(path: string, signal: AbortSignal): Promise<{ items?: unknown } | null> {
  const res = await fetch(path, { signal, headers: { accept: "application/json" } }).catch(() => null); // offline: use the fallback
  return res?.ok ? res.json().catch(() => null) : null;
}

/** `GET /v1/categories`, or the built-in list when that endpoint is unavailable. */
export async function getCategories(signal: AbortSignal): Promise<Category[]> {
  const j = await optionalJson("/v1/categories", signal);
  const items = Array.isArray(j?.items) ? (j.items as Partial<Category>[]).filter((c) => typeof c.slug === "string") : [];
  return items.length ? items.map((c) => ({ slug: c.slug!, label: c.label ?? c.slug!, botIcon: c.botIcon ?? "default" })) : FALLBACK_CATEGORIES;
}

/** `GET /v1/featured` (admin-picked, in order); empty when unavailable. */
export async function getFeatured(signal: AbortSignal): Promise<AgentSummary[]> {
  const j = await optionalJson("/v1/featured", signal);
  return j && Array.isArray(j.items) ? parseAgentList({ items: j.items, nextCursor: null }, "featured").items : [];
}

/** Category chips with bot faces; `active` is the selected slug ("" = all). */
export function CategoryChips({ categories, active, base = "/market" }: { categories: Category[]; active: string; base?: "/market" | "/divisions" }) {
  const chip = "inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full border px-3 pr-4 text-sm font-medium hover:bg-surface-hover";
  return (
    <nav aria-label="Categories" className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1">
      <a href={base} aria-current={active === "" ? "page" : undefined} className={cn(chip, "px-4", active === "" && "bg-primary text-primary-foreground hover:bg-primary")}>All</a>
      {categories.map((c) => (
        <a key={c.slug} href={pathHref(base, { category: c.slug })} aria-current={active === c.slug ? "page" : undefined} className={cn(chip, active === c.slug && "bg-primary text-primary-foreground hover:bg-primary")}>
          <BotFace id={c.botIcon} size={28} decorative />{c.label}
        </a>
      ))}
    </nav>
  );
}

/** One horizontally scrolling row of cards ("Top downloads", ...) with a "See all" link. Hidden when empty. */
function Shelf({ title, load, seeAll, k }: { title: string; load: (s: AbortSignal) => Promise<AgentSummary[]>; seeAll?: string; k: string }) {
  const r = useAsync(load, k);
  if (r.state === "ready" && r.data.length === 0) return null;
  return (
    <section aria-label={title} className="space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="text-xl font-semibold">{title}</h2>
        {seeAll && <a href={seeAll} className="inline-flex min-h-11 items-center gap-1 px-2 text-sm font-medium text-brand hover:underline">See all<Icons.next aria-hidden className="size-4" /></a>}
      </div>
      {r.state === "loading" && <div role="status" aria-label={`Loading ${title}`} className="h-44 animate-pulse rounded-xl border bg-muted" />}
      {r.state === "error" && <ErrorState message={r.error.message} />}
      {r.state === "ready" && (
        <ul className="-mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-2 *:w-72 *:shrink-0 *:snap-start">
          {r.data.map((a) => <AgentCard key={a.id} agent={a} />)}
        </ul>
      )}
    </section>
  );
}

const SHELF_SIZE = 8;
const top = (sort: NonNullable<ListQuery["sort"]>) => async (s: AbortSignal) => (await listAgents({ sort, limit: SHELF_SIZE }, s)).items;

/**
 * /market, app-store style: category chips; with no filter the Featured / Top downloads / Recently updated / Top rated
 * shelves, then the full grid. A search (`q`), category or explicit `sort` shows just the filtered grid.
 */
export function MarketPage({ route }: { route: Route }) {
  const cats = useAsync(getCategories, "categories");
  const categories = cats.state === "ready" ? cats.data : FALLBACK_CATEGORIES;
  const q = route.params.get("q") ?? "";
  const category = route.params.get("category") ?? "";
  const filtered = Boolean(q || category || route.params.get("sort"));
  const label = categories.find((c) => c.slug === category)?.label ?? category;

  return (
    <div className="space-y-8">
      <div className="space-y-4">
        <CatalogTabs active="/market" />
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-0 flex-1 basis-64">
            <h1 className="text-3xl font-semibold tracking-tight">{q ? `Results for "${q}"` : category ? label : "Bots"}</h1>
            {!filtered && <p className="mt-1 text-muted-foreground">Ready-made Claude Code agents. Every version is signed and scanned.</p>}
          </div>
          <a href="/build" className="inline-flex min-h-11 items-center gap-2 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground"><Icons.add aria-hidden className="size-4" />New bot</a>
        </div>
        <CategoryChips categories={categories} active={category} />
      </div>
      {!filtered && (
        <>
          <Shelf k="featured" title="Featured" load={getFeatured} />
          <Shelf k="downloads" title="Top downloads" load={top("downloads")} seeAll="/market?sort=downloads" />
          <Shelf k="updated" title="Recently updated" load={top("updated")} seeAll="/market?sort=updated" />
          <Shelf k="rating" title="Top rated" load={top("rating")} seeAll="/market?sort=rating" />
        </>
      )}
      <BrowseResults route={route} title={q || category ? "Matching bots" : "All bots"} />
    </div>
  );
}
