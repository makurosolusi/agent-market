import { useState } from "react";
import { PACK_MEMBERS_MAX } from "../../contract/contract.pack.ts";
import type { AgentIcon as Icon } from "../../contract/contract.types.ts";
import { listMyAgents } from "@/lib/account.client.ts";
import { listAgents } from "@/lib/market.client.ts";
import { Icons } from "@/lib/icons.ts";
import { useAsync } from "@/lib/use.async.ts";
import { cn } from "@/lib/cn.ts";
import { AgentIcon } from "@/components/agent.icon.tsx";
import { ErrorState } from "@/components/state.views.tsx";
import type { DraftMember } from "@/lib/packs.form.ts";

/** A bot that can join a roster at `version` (its latest); `versions` is known for your own bots only. */
export interface Candidate { id: string; title: string; author: string; version: string; versions: string[]; icon: Icon }

const SEARCH_LIMIT = 12;
const DEFAULT_ICON: Icon = { kind: "curated", name: "bot", color: "slate" };
export const toMember = (c: Candidate): DraftMember => ({ id: c.id, title: c.title, author: c.author, version: c.version, versions: c.versions });

/** Your own listed bots (matching `q`) that have a published version; yanked versions are left out of the choices. */
async function mine(q: string): Promise<Candidate[]> {
  const needle = q.trim().toLowerCase();
  const items = (await listMyAgents())?.items ?? [];
  return items
    .filter((b) => !b.archivedAt && b.latestVersion && (b.status === "listed" || b.status === "unlisted") && (!needle || `${b.title} ${b.id}`.toLowerCase().includes(needle)))
    .map((b) => {
      const versions = b.versions.filter((v) => !v.yanked).map((v) => v.version);
      return { id: b.id, title: b.title, author: b.id.split("/")[0] ?? "", version: b.latestVersion!, versions: versions.length ? versions : [b.latestVersion!], icon: b.icon ?? DEFAULT_ICON };
    });
}
/** Public market bots matching `q`. */
async function pub(q: string): Promise<Candidate[]> {
  const r = await listAgents({ q, sort: "downloads", limit: SEARCH_LIMIT });
  return r.items.map((a) => ({ id: a.id, title: a.title, author: a.author.handle, version: a.latestVersion, versions: [a.latestVersion], icon: a.icon }));
}

/** Search results with an Add button each; a bot already in the roster, or any bot once the roster is full, cannot be added and says why. */
export function CandidateList({ candidates, taken, full, onAdd }: { candidates: Candidate[]; taken: string[]; full: boolean; onAdd: (c: Candidate) => void }) {
  return (
    <ul className="divide-y rounded-xl border bg-card">
      {candidates.map((c) => {
        const added = taken.includes(c.id);
        return (
          <li key={c.id} className="flex items-center gap-3 p-3">
            <AgentIcon icon={c.icon} size={40} title={c.title} />
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium">{c.title} <span className="font-mono text-xs font-normal text-muted-foreground">v{c.version}</span></p>
              <p className="truncate font-mono text-xs text-muted-foreground">@{c.id}</p>
            </div>
            <button type="button" disabled={added || full} onClick={() => onAdd(c)} aria-label={`Add ${c.title}`}
              className={cn("inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-md border px-3 text-sm font-medium hover:bg-surface-hover disabled:opacity-60")}>
              {added ? <><Icons.published aria-hidden className="size-4" />Added</> : full ? "Roster full" : <><Icons.add aria-hidden className="size-4" />Add</>}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** Find bots to add: switch between your own bots and the public market, search by name. */
export function MemberPicker({ taken, onAdd }: { taken: string[]; onAdd: (c: Candidate) => void }) {
  const [source, setSource] = useState<"mine" | "public">("mine");
  const [q, setQ] = useState("");
  const r = useAsync(() => (source === "mine" ? mine(q) : pub(q)), `${source}:${q}`);
  const full = taken.length >= PACK_MEMBERS_MAX;
  const tab = "inline-flex min-h-11 items-center rounded-md px-3 text-sm font-medium text-muted-foreground hover:text-foreground";
  return (
    <section aria-labelledby="picker-h" className="space-y-3">
      <h3 id="picker-h" className="font-semibold">Add bots</h3>
      <div className="flex flex-wrap items-center gap-2">
        <div role="group" aria-label="Where to look" className="inline-flex gap-1 rounded-lg border bg-muted p-1">
          {([["mine", "My bots"], ["public", "Public market"]] as const).map(([v, label]) => (
            <button key={v} type="button" aria-pressed={source === v} onClick={() => setSource(v)} className={cn(tab, source === v && "bg-card text-foreground shadow-sm")}>{label}</button>
          ))}
        </div>
        <label className="relative min-w-0 flex-1 basis-48">
          <span className="sr-only">Search bots to add</span>
          <Icons.search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name" className="min-h-11 w-full rounded-md border border-input bg-background pr-3 pl-9 text-sm" />
        </label>
      </div>
      {r.state === "loading" && <div role="status" aria-label="Loading bots" className="h-24 animate-pulse rounded-xl border bg-muted" />}
      {r.state === "error" && <ErrorState message={r.error.message} />}
      {r.state === "ready" && r.data.length === 0 && <p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">{source === "mine" ? "None of your listed bots match." : "No public bots match."}</p>}
      {r.state === "ready" && r.data.length > 0 && <CandidateList candidates={r.data} taken={taken} full={full} onAdd={onAdd} />}
    </section>
  );
}
