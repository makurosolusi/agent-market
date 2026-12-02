import { useState } from "react";
import { listMyAgents, yankVersion } from "@/lib/account.client.ts";
import { useAsync } from "@/lib/use.async.ts";
import { MyAgentsView } from "@/components/my.agents.view.tsx";
import { ErrorState } from "@/components/state.views.tsx";

/** Drafts, in-review, published and archived bots with status chips, filters, row actions and per-version Yank, plus a "New bot" link. */
export function BotsTab() {
  const [n, setN] = useState(0);
  const [err, setErr] = useState<Error | null>(null);
  const r = useAsync(async () => (await listMyAgents())!.items, "mine", n);
  return (
    <div className="space-y-4">
      <a href="/build" className="inline-flex min-h-11 items-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground">New bot</a>
      {err && <ErrorState message={err.message} />}
      {r.state === "loading" && <div role="status" aria-label="Loading bots" className="h-32 animate-pulse rounded-xl border bg-muted" />}
      {r.state === "error" && <ErrorState message={r.error.message} onRetry={() => setN((x) => x + 1)} />}
      {r.state === "ready" && <MyAgentsView agents={r.data} onChanged={() => setN((x) => x + 1)} onYank={(a, v, reason) => { setErr(null); yankVersion(a, v, reason).then(() => setN((x) => x + 1), (e: Error) => setErr(e)); }} />}
    </div>
  );
}
