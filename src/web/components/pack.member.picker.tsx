import { useState } from "react";
import { PACK_MEMBERS_MAX } from "../../contract/contract.pack.ts";
import type { AgentIcon as Icon } from "../../contract/contract.types.ts";
import { listMyAgents } from "@/lib/account.client.ts";
import { getAgent, listAgents } from "@/lib/market.client.ts";
import { Icons } from "@/lib/icons.ts";
import { useAsync } from "@/lib/use.async.ts";
import { cn } from "@/lib/cn.ts";
import { AgentIcon } from "@/components/agent.icon.tsx";
import { RiskChip } from "@/components/risk.badge.tsx";
import { ErrorState } from "@/components/state.views.tsx";
import type { DraftMember } from "@/lib/packs.form.ts";

/** A bot that can join a roster at `version` (its latest); `versions` is known for your own bots only. */
export interface Candidate { id: string; title: string; author: string; version: string; versions: string[]; icon: Icon; tools?: string[] }

const SEARCH_LIMIT = 12;
const DEFAULT_ICON: Icon = { kind: "curated", name: "bot", color: "slate" };
export const toMember = (c: Candidate): DraftMember => ({ id: c.id, title: c.title, author: c.author, version: c.version, versions: c.versions, status: "ok", tools: c.tools });

/** Tools a bot asks for, or undefined when its page cannot be read (the row then says "Tools not loaded"). */
const toolsOf = (id: string, signal: AbortSignal) => getAgent(id, signal).then((a) => a.requires.tools, () => undefined);

/** Your own listed bots (matching `q`) that have a published version; yanked versions are left out of the choices. Tools are read for the first few only (the list endpoint has none). */
async function mine(q: string, signal: AbortSignal): Promise<Candidate[]> {
  const needle = q.trim().toLowerCase();
  const items = (await listMyAgents())?.items ?? [];
  const shown = items
    .filter((b) => !b.archivedAt && b.latestVersion && (b.status === "listed" || b.status === "unlisted") && (!needle || `${b.title} ${b.id}`.toLowerCase().includes(needle)))
    .slice(0, SEARCH_LIMIT);
  return Promise.all(shown.map(async (b) => {
    const versions = b.versions.filter((v) => !v.yanked).map((v) => v.version);
    return { id: b.id, title: b.title, author: b.id.split("/")[0] ?? "", version: b.latestVersion!, versions: versions.length ? versions : [b.latestVersion!], icon: b.icon ?? DEFAULT_ICON, tools: await toolsOf(b.id, signal) };
  }));
}
/** Public market bots matching `q`. */
async function pub(q: string): Promise<Candidate[]> {
  const r = await listAgents({ q, sort: "downloads", limit: SEARCH_LIMIT });
  return r.items.map((a) => ({ id: a.id, title: a.title, author: a.author.handle, version: a.latestVersion, versions: [a.latestVersion], icon: a.icon, tools: a.tools }));
}

/** Search results with an Add button each (Use when picking a replacement); a bot already in the roster, or any bot once the roster is full, cannot be added and says why. */
export function CandidateList({ candidates, taken, full, onAdd, verb = "Add" }: { candidates: Candidate[]; taken: string[]; full: boolean; onAdd: (c: Candidate) => void; verb?: "Add" | "Use" }) {
  return (
    <ul className="divide-y rounded-xl border bg-card">
      {candidates.map((c) => {
        const added = taken.includes(c.id);
        return (
          <li key={c.id} className="flex items-start gap-3 p-3">
            <AgentIcon icon={c.icon} size={40} title={c.title} />
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium">{c.title} <span className="font-mono text-xs font-normal text-muted-foreground">v{c.version}</span></p>
              <p className="truncate font-mono text-xs text-muted-foreground">@{c.id}</p>
              <p className="mt-1"><RiskChip tools={c.tools} /></p>
            </div>
            <button type="button" disabled={added || (full && verb === "Add")} onClick={() => onAdd(c)} aria-label={`${verb} ${c.title}`}
              className={cn("inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-md border px-3 text-sm font-medium hover:bg-surface-hover disabled:opacity-60")}>
              {added ? <><Icons.published aria-hidden className="size-4" />In division</> : full && verb === "Add" ? "Roster full" : <><Icons.add aria-hidden className="size-4" />{verb}</>}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** Find bots to add: switch between your own bots and the public market, search by name. With `replacing` it picks a stand-in for that member instead. */
export function MemberPicker({ taken, onAdd, replacing, onCancelReplace }: { taken: string[]; onAdd: (c: Candidate) => void; replacing?: DraftMember | null; onCancelReplace?: () => void }) {
  const [source, setSource] = useState<"mine" | "public">("mine");
  const [q, setQ] = useState("");
  const [attempt, setAttempt] = useState(0);
  const r = useAsync((s) => (source === "mine" ? mine(q, s) : pub(q)), `${source}:${q}`, attempt);
  const full = taken.length >= PACK_MEMBERS_MAX;
  const tab = "inline-flex min-h-11 items-center rounded-md px-3 text-sm font-medium text-muted-foreground hover:text-foreground";
  return (
    <section aria-labelledby="picker-h" className="space-y-3">
      <h3 id="picker-h" className="font-semibold">{replacing ? `Replace ${replacing.title}` : "Add bots"}</h3>
      {replacing && (
        <p role="status" className="flex flex-wrap items-center gap-2 rounded-md bg-muted px-3 py-2 text-sm">
          <span className="min-w-0 flex-1">Pick the bot that takes {replacing.title}&apos;s place. It keeps the same position.</span>
          <button type="button" onClick={onCancelReplace} className="inline-flex min-h-11 items-center px-3 font-medium underline">Cancel</button>
        </p>
      )}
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
      {r.state === "error" && <ErrorState message={r.error.message} onRetry={() => setAttempt((n) => n + 1)} />}
      {r.state === "ready" && r.data.length === 0 && <p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">{source === "mine" ? (q ? "None of your listed bots match." : "You have no published bots yet. Build one, or search the public market.") : "No public bots match."}</p>}
      {r.state === "ready" && r.data.length > 0 && <CandidateList candidates={r.data} taken={taken} full={full} onAdd={onAdd} verb={replacing ? "Use" : "Add"} />}
    </section>
  );
}
