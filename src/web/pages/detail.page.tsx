import { useAsync } from "@/lib/use.async.ts";
import { MarketError, getAgent, getComments, getHirers, getReviews } from "@/lib/market.client.ts";
import { AgentDetailView } from "@/components/agent.detail.view.tsx";
import { ErrorState, StatusPage } from "@/components/state.views.tsx";
import { getMyAgent } from "@/lib/builder.client.ts";
import { BotActions } from "@/components/bot.actions.tsx";
import { usePageMeta } from "@/lib/page.meta.ts";
import { useMe } from "@/lib/use.me.ts";

const NO_EXTRAS = { reviews: [], comments: [], hirers: [] };

/** Banner text for a bot only its owner and admins can see; null when it is public. */
export const privateNotice = (status: string, review: string | null): string | null =>
  review === "rejected" ? "Rejected by a moderator — only you and admins can see this."
    : status === "review" || review === "pending" ? "In review — only you and admins can see this."
    : status === "listed" ? null
    : `${status === "unlisted" ? "Unlisted" : "Draft"} — only you and admins can see this.`;

/** Public read first; when the market hides the bot (404), the owner and admins get their own view from the owner read. */
async function loadAgent(id: string, signal: AbortSignal) {
  try {
    const agent = await getAgent(id, signal);
    // An archived bot (seen by its owner or an admin) has no public lists: asking would only log 404s.
    if (agent.archivedAt) return { agent, extras: NO_EXTRAS, notice: null as string | null };
    const [reviews, comments, hirers] = await Promise.all([getReviews(id, signal), getComments(id, signal), getHirers(id, signal)]);
    return { agent, extras: { reviews: reviews.items, comments: comments.items, hirers: hirers.items }, notice: null as string | null };
  } catch (e) {
    if (!(e instanceof MarketError) || e.status !== 404) throw e;
    let mine;
    try { mine = await getMyAgent(id, signal); } catch (e2) {
      if (signal.aborted) throw e2;
      throw e; // not signed in, or not yours: show the public 404
    }
    return { agent: mine.agent, extras: NO_EXTRAS, notice: privateNotice(mine.status, mine.review) };
  }
}

/** Agent detail route: loads the agent and its optional reviews, comments and hirers. `id` is "author/slug". */
export function DetailPage({ id }: { id: string }) {
  const me = useMe();
  const r = useAsync((signal) => loadAgent(id, signal), id);
  const loaded = r.state === "ready" ? r.data.agent : null;
  usePageMeta(loaded ? `${loaded.title} by @${loaded.author.handle}` : null, loaded?.summary);

  if (r.state === "loading") return <div role="status" aria-label="Loading agent" className="h-64 animate-pulse rounded-xl border bg-muted" />;
  if (r.state === "error") {
    const status = r.error instanceof MarketError ? r.error.status : 0;
    if (status === 404) return <StatusPage code={404} title="Bot not found" hint={`We could not find "${id}". It may not exist, or it is not public yet.`} />;
    if (status === 410) return <StatusPage code={410} title="Bot gone" hint={r.error instanceof MarketError && r.error.code === "deleted" ? "This bot was deleted by its author." : r.error.message} />;
    return (
      <div>
        <ErrorState message={r.error.message} />
        <a href="/market" className="mt-4 inline-flex min-h-11 items-center underline">Back to the market</a>
      </div>
    );
  }
  const user = me.state === "ready" ? me.data : null;
  const manages = !!user && (user.role !== "user" || user.handle.toLowerCase() === r.data.agent.author.handle);
  return (
    <div className="space-y-4">
      {r.data.notice && <p role="status" className="rounded-xl border bg-warn-bg p-3 text-sm font-medium text-warn">{r.data.notice}</p>}
      {r.data.agent.archivedAt && <p role="status" className="rounded-xl border bg-muted p-3 text-sm font-medium">Archived: hidden from the market and closed to new hires. Existing hires keep working.</p>}
      {manages && <section aria-label="Manage this bot" className="rounded-xl border bg-card p-3"><BotActions id={id} archived={!!r.data.agent.archivedAt} hideView onChanged={() => location.reload()} /></section>}
      <AgentDetailView agent={r.data.agent} extras={r.data.extras} marketUrl={location.origin} me={user} canWrite={!r.data.notice && !r.data.agent.archivedAt} />
    </div>
  );
}
