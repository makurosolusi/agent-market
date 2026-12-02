import { Download, Users } from "lucide-react";
import type { PackDetail } from "../../contract/contract.pack.ts";
import { getPack } from "@/lib/packs.client.ts";
import { MarketError } from "@/lib/market.client.ts";
import { compactCount, shortDate } from "@/lib/format.ts";
import { Icons } from "@/lib/icons.ts";
import { useAsync } from "@/lib/use.async.ts";
import { ErrorState, StatusPage } from "@/components/state.views.tsx";
import { PackMembers } from "@/components/pack.members.tsx";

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

/** A loaded division: header, purpose, rules, roster with tool risks, versions and the hire hint. */
export function PackDetailView({ pack, marketUrl }: { pack: PackDetail; marketUrl: string }) {
  const withdrawn = pack.memberList.filter((m) => m.status === "withdrawn");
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

        {withdrawn.length > 0 && (
          <p role="alert" className="flex items-start gap-2 rounded-xl bg-danger-bg p-4 text-sm text-danger">
            <Icons.warning aria-hidden className="mt-0.5 size-4 shrink-0" />
            <span>{withdrawn.map((m) => m.title).join(", ")} {withdrawn.length === 1 ? "was" : "were"} withdrawn. This division cannot be hired until its author publishes a new version.</span>
          </p>
        )}

        <section aria-labelledby="purpose-h"><h2 id="purpose-h" className={H2}>Purpose</h2><p>{pack.purpose}</p></section>
        <section aria-labelledby="rules-h">
          <h2 id="rules-h" className={H2}>Rules</h2>
          {pack.rules ? <p className="rounded-xl border bg-card p-4 text-sm whitespace-pre-wrap">{pack.rules}</p> : <p className="text-sm text-muted-foreground">This division sets no shared rules.</p>}
        </section>
        <section aria-labelledby="members-h"><h2 id="members-h" className={H2}>Members ({pack.memberList.length})</h2><PackMembers members={pack.memberList} /></section>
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

/** /divisions/{author}/{slug}. */
export function PackDetailPage({ id }: { id: string }) {
  const r = useAsync(() => getPack(id), `pack:${id}`);
  if (r.state === "loading") return <div role="status" aria-label="Loading division" className="h-64 animate-pulse rounded-xl border bg-muted" />;
  if (r.state === "error") {
    if (r.error instanceof MarketError && r.error.status === 404) return <StatusPage code={404} title="Division not found" hint={`There is no division ${id}.`} />;
    return <ErrorState message={r.error.message} />;
  }
  return <PackDetailView pack={r.data} marketUrl={location.origin} />;
}
