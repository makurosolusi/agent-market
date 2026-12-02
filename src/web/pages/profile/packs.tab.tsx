import { useState } from "react";
import { Icons, STATUS_ICON } from "@/lib/icons.ts";
import { compactCount, relativeTime } from "@/lib/format.ts";
import { deletePack, listMyPacks, setPackListed, type MyPack, type PackStatus } from "@/lib/packs.client.ts";
import { packHref, pathHref } from "@/lib/path.route.ts";
import { useAsync } from "@/lib/use.async.ts";
import { cn } from "@/lib/cn.ts";
import { EmptyState, ErrorState } from "@/components/state.views.tsx";
import { ConfirmDialog, Notice, type ConfirmSpec } from "@/pages/admin/staff.layout.tsx";
import { STATUS_TONE } from "./my.bots.ts";

const LABEL: Record<PackStatus, string> = { listed: "Published", unlisted: "Unlisted", withdrawn: "Withdrawn" };
const TONE: Record<string, string> = { ...STATUS_TONE, Withdrawn: "bg-danger-bg text-danger" };
const btn = "inline-flex min-h-11 items-center gap-1.5 rounded-md border px-3 text-sm font-medium hover:bg-surface-hover";

function StatusChip({ status }: { status: PackStatus }) {
  const label = LABEL[status];
  const Icon = STATUS_ICON[label] ?? Icons.banned;
  return <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap", TONE[label])}><Icon aria-hidden className="size-3" />{label}</span>;
}

/** One division of mine: status, size, downloads and its actions (list/unlist, new version, delete). */
export function PackRow({ pack, onList, onDelete }: { pack: MyPack; onList: (p: MyPack) => void; onDelete: (p: MyPack) => void }) {
  return (
    <li className="rounded-xl border bg-card p-4">
      <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-56">
          <a href={packHref(pack.id)} className="flex min-h-11 items-center font-semibold hover:underline"><span className="truncate">{pack.name}</span></a>
          <p className="truncate font-mono text-xs text-muted-foreground">@{pack.id}</p>
        </div>
        <StatusChip status={pack.status} />
      </div>
      <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
        <span className="font-mono text-foreground">v{pack.latestVersion}</span>
        <span>{pack.members} {pack.members === 1 ? "bot" : "bots"}</span>
        <span>{compactCount(pack.downloads)} downloads</span>
        <span>Updated <time dateTime={pack.updatedAt} title={new Date(pack.updatedAt).toLocaleString()}>{relativeTime(pack.updatedAt)}</time></span>
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <a href={pathHref("/build/division", { pack: pack.id })} className={btn}><Icons.edit aria-hidden className="size-4" />New version</a>
        {pack.status !== "withdrawn" && (
          <button type="button" onClick={() => onList(pack)} className={btn}>
            {pack.status === "listed" ? <><Icons.hide aria-hidden className="size-4" />Unlist</> : <><Icons.view aria-hidden className="size-4" />List</>}
          </button>
        )}
        <button type="button" onClick={() => onDelete(pack)} className={cn(btn, "text-danger")}><Icons.delete aria-hidden className="size-4" />Delete</button>
      </div>
    </li>
  );
}

/** Divisions tab of the profile: my packs with status and the actions on each. */
export function PacksTab() {
  const [n, setN] = useState(0);
  const [confirm, setConfirm] = useState<ConfirmSpec | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const packs = useAsync(listMyPacks, "my-packs", n);
  const run = (p: Promise<unknown>, done: string) => { setMsg(null); p.then(() => { setMsg({ ok: true, text: done }); setN((x) => x + 1); }, (e: Error) => setMsg({ ok: false, text: e.message })); };
  const onList = (p: MyPack) => run(setPackListed(p.id, p.status !== "listed"), p.status === "listed" ? `${p.name} unlisted` : `${p.name} listed`);
  const onDelete = (p: MyPack) => setConfirm({
    title: `Delete ${p.name}?`, body: "It leaves the market. Bots already hired from it keep working; the bots themselves are not touched.",
    typeToConfirm: p.id.split("/")[1] ?? p.id, danger: true, confirmLabel: "Delete division", onConfirm: () => run(deletePack(p.id, p.id.split("/")[1] ?? p.id), `${p.name} deleted`),
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Notice msg={msg} />
        <a href="/build/division" className="ml-auto inline-flex min-h-11 items-center gap-1.5 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground"><Icons.add aria-hidden className="size-4" />New division</a>
      </div>
      {packs.state === "loading" && <div role="status" aria-label="Loading divisions" className="h-32 animate-pulse rounded-xl border bg-muted" />}
      {packs.state === "error" && <ErrorState message={packs.error.message} onRetry={() => setN((x) => x + 1)} />}
      {packs.state === "ready" && packs.data.length === 0 && (
        <EmptyState icon={Icons.build} title="You have not built a division yet" hint="Group bots into a team with shared rules and it shows up here.">
          <a href="/build/division" className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-md border px-4 text-sm font-medium"><Icons.build aria-hidden className="size-4" />Build a division</a>
        </EmptyState>
      )}
      {packs.state === "ready" && packs.data.length > 0 && <ul className="space-y-3">{packs.data.map((p) => <PackRow key={p.id} pack={p} onList={onList} onDelete={onDelete} />)}</ul>}
      <ConfirmDialog spec={confirm} onClose={() => setConfirm(null)} />
    </div>
  );
}
