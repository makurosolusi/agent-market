import { useAsync } from "@/lib/use.async.ts";
import { MarketError, getAgent, getComments, getHirers, getReviews } from "@/lib/market.client.ts";
import { AgentDetailView } from "@/components/agent.detail.view.tsx";
import { ErrorState } from "@/components/state.views.tsx";
import { BotActions } from "@/components/bot.actions.tsx";
import { useMe } from "@/lib/use.me.ts";

/** Agent detail route: loads the agent and its optional reviews, comments and hirers. `id` is "author/slug". */
export function DetailPage({ id }: { id: string }) {
  const me = useMe();
  const r = useAsync(async (signal) => {
    const agent = await getAgent(id, signal);
    const [reviews, comments, hirers] = await Promise.all([getReviews(id, signal), getComments(id, signal), getHirers(id, signal)]);
    return { agent, extras: { reviews: reviews.items, comments: comments.items, hirers: hirers.items } };
  }, id);

  if (r.state === "loading") return <div role="status" aria-label="Loading agent" className="h-64 animate-pulse rounded-xl border bg-muted" />;
  if (r.state === "error") {
    const status = r.error instanceof MarketError ? r.error.status : 0;
    return (
      <div>
        <ErrorState message={status === 404 ? `No agent called "${id}" exists.` : r.error.message} />
        <a href="/market" className="mt-4 inline-flex min-h-11 items-center underline">Back to the market</a>
      </div>
    );
  }
  const user = me.state === "ready" ? me.data : null;
  const manages = !!user && (user.role !== "user" || user.handle.toLowerCase() === r.data.agent.author.handle);
  return (
    <div className="space-y-4">
      {r.data.agent.archivedAt && <p role="status" className="rounded-xl border bg-muted p-3 text-sm font-medium">Archived: hidden from the market and closed to new hires. Existing hires keep working.</p>}
      {manages && <section aria-label="Manage this bot" className="rounded-xl border bg-card p-3"><BotActions id={id} archived={!!r.data.agent.archivedAt} hideView onChanged={() => location.reload()} /></section>}
      <AgentDetailView agent={r.data.agent} extras={r.data.extras} marketUrl={location.origin} />
    </div>
  );
}
