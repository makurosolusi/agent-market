import { useRef, useState } from "react";
import { Icons, STATUS_ICON } from "@/lib/icons.ts";
import { compactCount, relativeTime } from "@/lib/format.ts";
import { listMyPacks, removePack, setPackListed, type MyPack } from "@/lib/packs.client.ts";
import { packHref, pathHref } from "@/lib/path.route.ts";
import { useAsync, type Async } from "@/lib/use.async.ts";
import { cn } from "@/lib/cn.ts";
import { EmptyState, ErrorState } from "@/components/state.views.tsx";
import { ConfirmDialog, type ConfirmSpec } from "@/pages/admin/staff.layout.tsx";
import { toast, Toaster, toastError } from "@/pages/admin/console.ui.tsx";
import { STATUS_TONE } from "./my.bots.ts";
import { listBlocked, packChipLabel, packCounts, packFilterOf, PACK_FILTERS, PACK_SORTS, shownPacks, type PackFilter, type PackSortKey } from "./my.packs.ts";

const TONE: Record<string, string> = { ...STATUS_TONE, Withdrawn: "bg-danger-bg text-danger", "Unlisted by admin": "bg-warn-bg text-warn" };
const btn = "inline-flex min-h-11 items-center gap-1.5 rounded-md border px-3 text-sm font-medium hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-50";

/** Status chip: icon and words. */
export function PackStatusChip({ pack }: { pack: MyPack }) {
  const label = packChipLabel(pack);
  const Icon = STATUS_ICON[packFilterOf(pack)] ?? Icons.banned;
  return <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap", TONE[label])}><Icon aria-hidden className="size-3" />{label}</span>;
}

/** Name and id of a division, linking to its page. */
const PackName = ({ pack }: { pack: MyPack }) => (
  <div className="min-w-0">
    <a href={packHref(pack.id)} className="flex min-h-11 items-center font-semibold hover:underline"><span className="truncate">{pack.name}</span></a>
    <p className="-mt-2 truncate font-mono text-xs text-muted-foreground">@{pack.id}</p>
  </div>
);

/** The same actions on every row: manage members, edit details, list or unlist (off with the reason when an admin unlisted it), delete. */
export function PackActions({ pack, onList, onDelete }: { pack: MyPack; onList: (p: MyPack) => void; onDelete: (p: MyPack) => void }) {
  const blocked = listBlocked(pack);
  return (
    <div className="flex flex-wrap gap-2">
      <a href={pathHref(packHref(pack.id), { manage: "1" })} className={btn}><Icons.edit aria-hidden className="size-4" />Manage members</a>
      <a href={pathHref("/build/division", { pack: pack.id })} className={btn}><Icons.settings aria-hidden className="size-4" />Edit details</a>
      {pack.status !== "withdrawn" && (
        <button type="button" onClick={() => onList(pack)} disabled={blocked !== null} title={blocked ?? undefined} aria-label={blocked ? `List ${pack.name} (unavailable: ${blocked})` : undefined} className={btn}>
          {pack.status === "listed" ? <><Icons.hide aria-hidden className="size-4" />Unlist</> : <><Icons.view aria-hidden className="size-4" />List</>}
        </button>
      )}
      <button type="button" onClick={() => onDelete(pack)} className={cn(btn, "text-danger")}><Icons.delete aria-hidden className="size-4" />Delete</button>
    </div>
  );
}

/** One division of mine as a card (phones): status, size, downloads and its actions. */
export function PackRow({ pack, onList, onDelete }: { pack: MyPack; onList: (p: MyPack) => void; onDelete: (p: MyPack) => void }) {
  return (
    <li className="rounded-xl border bg-card p-4">
      <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-56"><PackName pack={pack} /></div>
        <PackStatusChip pack={pack} />
      </div>
      <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
        <span className="font-mono text-foreground">v{pack.latestVersion}</span>
        <span>{pack.members} {pack.members === 1 ? "bot" : "bots"}</span>
        <span>{compactCount(pack.downloads)} downloads</span>
        <span>Updated <time dateTime={pack.updatedAt} title={new Date(pack.updatedAt).toLocaleString()}>{relativeTime(pack.updatedAt)}</time></span>
      </p>
      {listBlocked(pack) && <p className="mt-2 text-sm text-muted-foreground">{listBlocked(pack)}</p>}
      <div className="mt-3"><PackActions pack={pack} onList={onList} onDelete={onDelete} /></div>
    </li>
  );
}

/** My divisions: same layout as My bots (search, sort, status filter with counts, table on wide screens, cards on phones). */
export function PacksTab({ packs, reload }: { packs: Async<MyPack[]>; reload: () => void }) {
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<PackSortKey>("updated");
  const [filter, setFilter] = useState<PackFilter>("All");
  const [confirm, setConfirm] = useState<ConfirmSpec | null>(null);
  const last = useRef<MyPack[] | null>(null); // keep rows on screen while a reload runs
  if (packs.state === "ready") last.current = packs.data;
  const all = last.current ?? [];
  const loaded = last.current !== null;
  const counts = packCounts(all);
  const shown = shownPacks(all, filter, q, sort);
  const run = (p: Promise<unknown>, done: string) => p.then(() => { toast(done); reload(); }, toastError);
  const onList = (p: MyPack) => run(setPackListed(p.id, p.status !== "listed"), p.status === "listed" ? `${p.name} unlisted` : `${p.name} listed`);
  const onDelete = (p: MyPack) => setConfirm({
    title: `Delete ${p.name}?`, body: "It leaves the market. Bots already hired from it keep working; the bots themselves are not touched.",
    typeToConfirm: p.id.split("/")[1] ?? p.id, danger: true, confirmLabel: "Delete division", onConfirm: () => run(removePack(p.id), `${p.name} deleted`),
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-0 flex-1 basis-56">
          <span className="sr-only">Search your divisions</span>
          <Icons.search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search your divisions" className="min-h-11 w-full rounded-md border border-input bg-background pr-3 pl-9 text-sm" />
        </label>
        <label className="flex items-center gap-2 text-sm text-muted-foreground">Sort
          <select value={sort} onChange={(e) => setSort(e.target.value as PackSortKey)} className="min-h-11 rounded-md border border-input bg-background px-2 text-sm text-foreground">
            {PACK_SORTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </label>
        <a href="/build/division" className="inline-flex min-h-11 items-center gap-1.5 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground"><Icons.add aria-hidden className="size-4" />New division</a>
      </div>
      <div className="-mx-4 max-w-[calc(100%+2rem)] overflow-x-auto px-4 sm:mx-0 sm:px-0">
        <div role="group" aria-label="Filter by status" className="inline-flex gap-1 rounded-lg border bg-muted p-1">
          {PACK_FILTERS.map((f) => (
            <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)}
              className={cn("inline-flex min-h-11 items-center gap-1.5 rounded-md px-3 text-sm font-medium whitespace-nowrap text-muted-foreground hover:text-foreground md:min-h-9", filter === f && "bg-card text-foreground shadow-sm")}>
              {f}<span className="rounded-full bg-background px-1.5 text-xs tabular-nums">{counts[f]}</span>
            </button>
          ))}
        </div>
      </div>
      {packs.state === "loading" && !loaded && <div role="status" aria-label="Loading divisions" className="h-32 animate-pulse rounded-xl border bg-muted" />}
      {packs.state === "error" && <ErrorState message={packs.error.message} onRetry={reload} />}
      {loaded && all.length === 0 && (
        <EmptyState icon={Icons.build} title="You have not built a division yet" hint="Group bots into a team with shared rules and it shows up here.">
          <a href="/build/division" className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-md border px-4 text-sm font-medium"><Icons.build aria-hidden className="size-4" />Build a division</a>
        </EmptyState>
      )}
      {loaded && all.length > 0 && shown.length === 0 && (
        <EmptyState icon={Icons.search} title={q.trim() ? `No divisions match "${q.trim()}"` : `No ${filter.toLowerCase()} divisions`} hint="Try another name, or pick All." />
      )}
      {shown.length > 0 && (
        <>
          <table className="hidden w-full rounded-xl border bg-card text-sm md:table">
            <thead className="border-b text-left text-xs text-muted-foreground">
              <tr><th className="p-3 font-medium">Division</th><th className="p-3 font-medium">Status</th><th className="p-3 font-medium">Version</th><th className="p-3 font-medium">Bots</th><th className="p-3 text-right font-medium">Downloads</th><th className="p-3 font-medium">Updated</th><th className="p-3"><span className="sr-only">Actions</span></th></tr>
            </thead>
            <tbody className="divide-y">
              {shown.map((p) => (
                <tr key={p.id} className="align-top hover:bg-surface-hover">
                  <td className="max-w-60 p-3"><PackName pack={p} /></td>
                  <td className="p-3"><PackStatusChip pack={p} /></td>
                  <td className="p-3 font-mono">v{p.latestVersion}</td>
                  <td className="p-3 tabular-nums">{p.members}</td>
                  <td className="p-3 text-right tabular-nums">{compactCount(p.downloads)}</td>
                  <td className="p-3 whitespace-nowrap"><time dateTime={p.updatedAt} title={new Date(p.updatedAt).toLocaleString()}>{relativeTime(p.updatedAt)}</time></td>
                  <td className="p-3"><PackActions pack={p} onList={onList} onDelete={onDelete} />{listBlocked(p) && <p className="mt-2 max-w-64 text-xs text-muted-foreground">{listBlocked(p)}</p>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <ul className="space-y-3 md:hidden">{shown.map((p) => <PackRow key={p.id} pack={p} onList={onList} onDelete={onDelete} />)}</ul>
        </>
      )}
      <ConfirmDialog spec={confirm} onClose={() => setConfirm(null)} />
      <Toaster />
    </div>
  );
}
