import { useState } from "react";
import type { MyAgent, MyVersion } from "@/lib/account.client.ts";
import { shortDate } from "@/lib/format.ts";
import { agentHref } from "@/lib/path.route.ts";
import { BotActions } from "@/components/bot.actions.tsx";
import { EmptyState } from "@/components/state.views.tsx";

const CHIP: Record<string, string> = { draft: "Draft", review: "In review", listed: "Published", unlisted: "Unlisted" };
/** Status chip label: archived wins over the listing status. */
export const botStatus = (a: MyAgent): string => (a.archivedAt ? "Archived" : CHIP[a.status] ?? a.status);
const FILTERS = ["All", "Draft", "In review", "Published", "Archived"] as const;
const versionState = (v: MyVersion): string =>
  v.yanked ? `Yanked ${shortDate(v.yanked.at)}: ${v.yanked.reason}` : v.review === "pending" ? "Waiting for review" : v.review === "rejected" ? "Rejected" : "Live";

/** The author's own agents with every version and a Yank action (asks for a reason; clients disable yanked versions). */
export function MyAgentsView({ agents, onYank, onChanged = () => {} }: { agents: MyAgent[]; onYank: (agent: string, version: string, reason: string) => void; onChanged?: () => void }) {
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>("All");
  const [yanking, setYanking] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  if (!agents.length) return <EmptyState title="You have not built a bot yet" hint="Describe one in the builder and it shows up here.">
    <a href="/build" className="mt-3 inline-flex min-h-11 items-center rounded-md border px-4 text-sm font-medium">Build a bot</a>
  </EmptyState>;
  const shown = filter === "All" ? agents : agents.filter((a) => botStatus(a) === filter);
  return (
    <div className="space-y-4">
    <div role="group" aria-label="Filter by status" className="flex flex-wrap gap-2">
      {FILTERS.map((f) => <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)} className={`min-h-11 rounded-md border px-3 text-sm ${filter === f ? "bg-primary text-primary-foreground" : ""}`}>{f}</button>)}
    </div>
    {!shown.length && <p className="text-sm text-muted-foreground">No bots with status "{filter}".</p>}
    <ul className="space-y-4">
      {shown.map((a) => (
        <li key={a.id} className="rounded-xl border bg-card p-4">
          <h2 className="flex flex-wrap items-center gap-2 font-semibold break-words"><a className="underline" href={agentHref(a.id)}>{a.title}</a><span className="rounded-sm bg-muted px-2 py-0.5 text-xs font-medium">{botStatus(a)}</span></h2>
          <p className="text-sm text-muted-foreground">{a.id} · {a.latestVersion ? `v${a.latestVersion}` : "no version yet"} · {a.downloads ?? 0} downloads{a.updatedAt ? ` · updated ${shortDate(a.updatedAt)}` : ""}</p>
          <div className="mt-3"><BotActions id={a.id} archived={!!a.archivedAt} onChanged={onChanged} /></div>
          <ol className="mt-3 divide-y text-sm">
            {a.versions.map((v) => {
              const key = `${a.id}@${v.version}`;
              return (
                <li key={key} className="space-y-2 py-2">
                  <p className="flex flex-wrap items-center gap-x-3 gap-y-1"><span className="font-mono font-medium">v{v.version}</span><span className="text-muted-foreground">{shortDate(v.createdAt)} · {versionState(v)}</span></p>
                  {!v.yanked && v.review !== "pending" && v.review !== "rejected" && (yanking === key ? (
                    <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); if (reason.trim()) { onYank(a.id, v.version, reason.trim()); setYanking(null); setReason(""); } }}>
                      <label className="block font-medium">Why are you yanking this version?
                        <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} required className="mt-1 block min-h-11 w-full rounded-md border border-input bg-background px-3" />
                      </label>
                      <div className="flex gap-2"><button type="submit" className="min-h-11 rounded-md border px-4 font-medium">Confirm yank</button><button type="button" className="min-h-11 px-4" onClick={() => setYanking(null)}>Cancel</button></div>
                    </form>
                  ) : <button type="button" className="min-h-11 rounded-md border px-4 font-medium" onClick={() => setYanking(key)}>Yank v{v.version}</button>)}
                </li>
              );
            })}
          </ol>
        </li>
      ))}
    </ul>
    </div>
  );
}
