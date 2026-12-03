import { useState } from "react";
import { Users } from "lucide-react";
import type { PackSummary } from "../../contract/contract.pack.ts";
import { listAgentPacks } from "@/lib/packs.client.ts";
import { packHref } from "@/lib/path.route.ts";
import { Icons } from "@/lib/icons.ts";
import { useAsync } from "@/lib/use.async.ts";

/** Rows of "Part of N divisions": each links to the division page. */
export function AgentPackList({ packs }: { packs: PackSummary[] }) {
  return (
    <ul className="divide-y rounded-xl border bg-card">
      {packs.map((p) => (
        <li key={p.id} className="relative flex items-center gap-3 p-3 hover:bg-surface-hover">
          <span aria-hidden className="inline-flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground"><Users className="size-5" /></span>
          <div className="min-w-0 flex-1">
            <a href={packHref(p.id)} className="flex min-h-11 items-center font-medium after:absolute after:inset-0 after:content-[''] hover:underline"><span className="truncate">{p.name}</span></a>
            <p className="-mt-2 truncate text-sm text-muted-foreground">by {p.author.handle} · {p.members} {p.members === 1 ? "bot" : "bots"}</p>
          </div>
        </li>
      ))}
    </ul>
  );
}

/** "Part of N divisions" on a bot's page: the public, listed divisions that include it, with a cursor "Show more". Renders nothing when there are none. */
export function AgentPacks({ id }: { id: string }) {
  const [attempt, setAttempt] = useState(0);
  const [more, setMore] = useState<{ items: PackSummary[]; next: string | null; busy: boolean } | null>(null);
  const first = useAsync(() => listAgentPacks(id), `agent-packs:${id}`, attempt);
  if (first.state === "loading") return <div role="status" aria-label="Loading divisions" className="h-16 animate-pulse rounded-xl border bg-muted" />;
  if (first.state === "error") {
    return (
      <p role="alert" className="flex flex-wrap items-center gap-2 text-sm text-danger">
        <Icons.error aria-hidden className="size-4" />Could not load the divisions this bot belongs to.
        <button type="button" onClick={() => setAttempt((n) => n + 1)} className="inline-flex min-h-11 items-center gap-1.5 font-medium underline"><Icons.retry aria-hidden className="size-4" />Try again</button>
      </p>
    );
  }
  const items = [...first.data.items, ...(more?.items ?? [])];
  if (items.length === 0) return null;
  const next = more ? more.next : first.data.nextCursor;
  const load = () => {
    if (!next) return;
    setMore({ items: more?.items ?? [], next, busy: true });
    listAgentPacks(id, next).then(
      (r) => setMore((m) => ({ items: [...(m?.items ?? []), ...r.items], next: r.nextCursor, busy: false })),
      () => setMore((m) => ({ items: m?.items ?? [], next, busy: false })),
    );
  };
  return (
    <section aria-labelledby="in-packs-h">
      <h2 id="in-packs-h" className="mb-2 text-base font-semibold">Part of {items.length}{next ? "+" : ""} {items.length === 1 && !next ? "division" : "divisions"}</h2>
      <AgentPackList packs={items} />
      {next && <button type="button" onClick={load} disabled={more?.busy} className="mt-2 inline-flex min-h-11 items-center gap-2 rounded-md border px-4 text-sm font-medium hover:bg-surface-hover disabled:opacity-60"><Icons.down aria-hidden className="size-4" />{more?.busy ? "Loading..." : "Show more"}</button>}
    </section>
  );
}
