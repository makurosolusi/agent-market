import { useState } from "react";
import { listMyAgents, yankVersion } from "@/lib/account.client.ts";
import { MarketError } from "@/lib/market.client.ts";
import { useAsync } from "@/lib/use.async.ts";
import { MyAgentsView } from "@/components/my.agents.view.tsx";
import { ErrorState } from "@/components/state.views.tsx";
import { LOGIN_PATH } from "@/components/app.header.tsx";

/** Author's "My agents": own agents in any status, their versions, and yank. */
export function MyAgentsPage() {
  const [n, setN] = useState(0);
  const [err, setErr] = useState<Error | null>(null);
  const r = useAsync(async () => (await listMyAgents())!.items, "mine", n);
  if (r.state === "loading") return <div role="status" aria-label="Loading" className="h-32 animate-pulse rounded-xl border bg-muted" />;
  if (r.state === "error") {
    if (r.error instanceof MarketError && r.error.status === 401) return <p>Sign in to see your agents. <a className="underline" href={LOGIN_PATH}>Sign in with GitHub</a></p>;
    return <ErrorState message={r.error.message} onRetry={() => setN((x) => x + 1)} />;
  }
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">My agents</h1>
      {err && <ErrorState message={err.message} />}
      <MyAgentsView agents={r.data} onYank={(a, v, reason) => { setErr(null); yankVersion(a, v, reason).then(() => setN((x) => x + 1), (e: Error) => setErr(e)); }} />
    </div>
  );
}
