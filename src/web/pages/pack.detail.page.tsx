import { useRef, useState } from "react";
import { Download, Users } from "lucide-react";
import type { PackDetail } from "../../contract/contract.pack.ts";
import type { Me } from "@/lib/account.client.ts";
import { getPackView, type PackModeration, type PackView } from "@/lib/packs.client.ts";
import { MarketError } from "@/lib/market.client.ts";
import { compactCount, shortDate } from "@/lib/format.ts";
import { Icons } from "@/lib/icons.ts";
import { navigate, packHref } from "@/lib/path.route.ts";
import { useAsync } from "@/lib/use.async.ts";
import { ErrorState, StatusPage } from "@/components/state.views.tsx";
import { isAdmin } from "@/components/require.role.tsx";
import { teamSeats } from "@/lib/packs.team.ts";
import { PackMembers } from "@/components/pack.members.tsx";
import { ManageMembers } from "@/components/pack.manage.tsx";
import { ModerationBar, OwnerBar } from "@/components/pack.status.tsx";
import { Toaster } from "@/pages/admin/console.ui.tsx";

const H2 = "mb-2 text-lg font-semibold";

/** How to hire a division: it happens in the claude-manager dashboard, which shows the full rules before anything is written. */
function HireHint({ marketUrl }: { marketUrl: string }) {
  return (
    <section aria-labelledby="hire-h" className="min-w-0 rounded-xl border bg-card p-4">
      <h2 id="hire-h" className="flex items-center gap-2 font-semibold"><Icons.dev aria-hidden className="size-4" />Hire in claude-manager</h2>
      <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
        <li>Add this market in claude-manager: <code className="rounded bg-muted px-1 font-mono text-foreground">claude-manager market add {marketUrl}</code></li>
        <li>Open Market, then Divisions, and choose Hire division.</li>
        <li>Review the rules and every member before you confirm. It is all or nothing.</li>
      </ol>
    </section>
  );
}

/** The page's data while it loads: header, text and member cards as grey blocks. */
function DetailSkeleton() {
  return (
    <div role="status" aria-label="Loading division" className="space-y-6">
      <div className="flex gap-4"><div className="size-20 animate-pulse rounded-xl bg-muted" /><div className="flex-1 space-y-2"><div className="h-7 w-2/3 animate-pulse rounded bg-muted" /><div className="h-4 w-1/3 animate-pulse rounded bg-muted" /></div></div>
      <div className="h-16 animate-pulse rounded-xl bg-muted" />
      <div className="grid gap-3 md:grid-cols-2">{[0, 1, 2, 3].map((i) => <div key={i} className="h-32 animate-pulse rounded-xl border bg-muted" />)}</div>
    </div>
  );
}

interface Viewer { me: Me; moderation: PackModeration; onChanged: () => void }

/** A loaded division: header, purpose, rules, members (cards, or the editor for the author), versions and the hire hint. `viewer` adds the author's or an admin's controls. */
export function PackDetailView({ pack, marketUrl, viewer, startManaging = false }: { pack: PackDetail; marketUrl: string; viewer?: Viewer; startManaging?: boolean }) {
  const [picked, setManaging] = useState<boolean | null>(null);
  const seats = teamSeats(pack);
  const withdrawn = pack.memberList.filter((m) => m.status === "withdrawn");
  const owner = viewer?.me.handle === pack.author.handle;
  const managing = picked ?? (startManaging && owner);
  // Leaving manage mode also drops ?manage=1, so the page does not reopen the editor after a save.
  const leave = () => { setManaging(false); if (startManaging) navigate(packHref(pack.id), true); };
  const staff = viewer !== undefined && !owner && isAdmin(viewer.me);
  return (
    <article className="grid gap-6 grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="min-w-0 space-y-6">
        <header className="flex items-start gap-4">
          <span aria-hidden className="inline-flex size-20 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground"><Users className="size-10" /></span>
          <div className="min-w-0">
            <h1 className="text-2xl font-semibold break-words">{pack.name}</h1>
            <p className="text-sm text-muted-foreground">by {pack.author.handle}{pack.author.verified && <span className="ml-1 text-ok">· verified</span>}</p>
            <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
              <span className="rounded-sm bg-muted px-2 py-0.5 text-xs">{pack.category}</span>
              <span>{pack.members} {pack.members === 1 ? "bot" : "bots"}</span>
              <span className="inline-flex items-center gap-1"><Download aria-hidden className="size-3.5" />{compactCount(pack.downloads)} downloads</span>
            </p>
            <p className="mt-1 text-xs text-muted-foreground">Created {shortDate(pack.createdAt)} · Updated {shortDate(pack.updatedAt)} · v{pack.latestVersion}</p>
          </div>
        </header>

        {viewer && owner && <OwnerBar id={pack.id} moderation={viewer.moderation} managing={managing} onManage={() => (managing ? leave() : setManaging(true))} onChanged={viewer.onChanged} />}
        {viewer && staff && <ModerationBar id={pack.id} name={pack.name} moderation={viewer.moderation} onChanged={viewer.onChanged} />}

        {withdrawn.length > 0 && (
          <p role="alert" className="flex items-start gap-2 rounded-xl bg-danger-bg p-4 text-sm text-danger">
            <Icons.warning aria-hidden className="mt-0.5 size-4 shrink-0" />
            <span>{withdrawn.map((m) => m.title).join(", ")} {withdrawn.length === 1 ? "was" : "were"} withdrawn. This division cannot be hired until its author publishes a new version.{owner && !managing && " Use Manage members to replace it."}</span>
          </p>
        )}

        <section aria-labelledby="purpose-h"><h2 id="purpose-h" className={H2}>Purpose</h2><p>{pack.purpose}</p></section>
        <section aria-labelledby="rules-h">
          <h2 id="rules-h" className={H2}>Rules</h2>
          {pack.rules ? <p className="rounded-xl border bg-card p-4 text-sm whitespace-pre-wrap">{pack.rules}</p> : <p className="text-sm text-muted-foreground">This division sets no shared rules.</p>}
        </section>
        <section aria-labelledby="members-h">
          <h2 id="members-h" className={H2}>{managing ? "Manage members" : `Members (${seats.length})`}</h2>
          {managing && viewer
            ? <ManageMembers me={viewer.me} pack={pack} onDiscard={leave} onSaved={() => { leave(); viewer.onChanged(); }} />
            : <PackMembers seats={seats} />}
        </section>
        <section aria-labelledby="versions-h">
          <h2 id="versions-h" className={H2}>Versions</h2>
          <ol className="divide-y rounded-xl border bg-card">
            {pack.versions.map((v) => (
              <li key={v.version} className="p-3 text-sm">
                <span className="font-mono font-medium">v{v.version}</span> <span className="text-muted-foreground">{shortDate(v.createdAt)}</span>
                {v.changelog && <p className="mt-1 whitespace-pre-wrap">{v.changelog}</p>}
              </li>
            ))}
          </ol>
        </section>
      </div>
      <aside className="min-w-0 space-y-4 lg:sticky lg:top-20 lg:self-start"><HireHint marketUrl={marketUrl} /></aside>
    </article>
  );
}

/** /divisions/{author}/{slug}; signed-in authors and admins also get their controls. Keeps the last version on screen while a change reloads. */
export function PackDetailPage({ id, me, manage = false }: { id: string; me: Me | null | undefined; manage?: boolean }) {
  const [n, setN] = useState(0);
  // While the session is still loading nothing is fetched, so the page is read once, as the right person (a pending promise keeps the skeleton up).
  const r = useAsync(() => (me === undefined ? new Promise<PackView>(() => {}) : getPackView(id)), `pack:${id}:${me?.id ?? 0}`, n);
  const last = useRef<PackView | null>(null);
  if (r.state === "ready") last.current = r.data;
  const view = last.current?.pack.id === id ? last.current : null;
  const reload = () => setN((x) => x + 1);
  if (!view && r.state === "loading") return <DetailSkeleton />;
  if (!view && r.state === "error") {
    if (r.error instanceof MarketError && r.error.status === 404) return <StatusPage code={404} title="Division not found" hint={`There is no division ${id}.`} />;
    return <ErrorState message={r.error.message} onRetry={reload} />;
  }
  const v = view!;
  return (
    <>
      <PackDetailView key={`${v.pack.id}@${v.pack.latestVersion}`} pack={v.pack} marketUrl={location.origin} viewer={me && v.moderation ? { me, moderation: v.moderation, onChanged: reload } : undefined} startManaging={manage} />
      <Toaster />
    </>
  );
}
