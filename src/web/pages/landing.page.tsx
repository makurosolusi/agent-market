import { BadgeCheck, ScanSearch, Undo2 } from "lucide-react";
import { BotFace } from "@/bots/index.ts";
import { listAgents } from "@/lib/market.client.ts";
import { useAsync } from "@/lib/use.async.ts";
import { AgentCard } from "@/components/agent.card.tsx";
import { LoadingGrid } from "@/components/state.views.tsx";
import { CategoryChips, getCategories, getFeatured, FALLBACK_CATEGORIES } from "@/pages/market.page.tsx";

const HERO_BOTS = [
  ["reviewer", "orange"], ["tester", "teal"], ["writer", "amber"],
  ["architect", "blue"], ["manager", "violet"], ["coder", "green"],
  ["knight", "slate"], ["debugger", "indigo"], ["releaser", "red"],
] as const;
const STEPS = [
  { bot: "researcher", title: "Find", text: "Search the market or browse by category for an agent that does the job." },
  { bot: "reviewer", title: "Check", text: "Read its prompt, tools and risk level, versions and reviews before you hire." },
  { bot: "manager", title: "Hire", text: "One command in claude-manager installs it, verified against the market's signature." },
] as const;
const TRUST = [
  { Icon: BadgeCheck, title: "Signed", text: "Every version carries the market's signature and checksum." },
  { Icon: ScanSearch, title: "Scanned", text: "New versions are linted and scanned, and risky ones are reviewed by a person." },
  { Icon: Undo2, title: "Yanks reach clients", text: "A pulled version is flagged in claude-manager on the next update." },
] as const;
const FEATURED_COUNT = 6;
const cta = "inline-flex min-h-11 items-center justify-center rounded-md px-5 text-sm font-medium";

/** Featured bots on the landing page: admin picks, or the most downloaded when there are none yet. */
async function landingBots(signal: AbortSignal) {
  const picked = await getFeatured(signal);
  return picked.length ? picked.slice(0, FEATURED_COUNT) : (await listAgents({ sort: "downloads", limit: FEATURED_COUNT }, signal)).items;
}

/** `/` for everyone: hero, how it works, featured bots, categories, trust strip. `signedIn` swaps "Sign in" for "Open market". */
export function LandingPage({ signedIn }: { signedIn: boolean }) {
  const bots = useAsync(landingBots, "landing-bots");
  const cats = useAsync(getCategories, "categories");
  return (
    <div className="space-y-16 pb-8">
      <section className="grid items-center gap-10 pt-4 md:grid-cols-[1.2fr_1fr] md:pt-10">
        <div>
          <p className="text-sm font-medium text-brand">The agent market for claude-manager</p>
          <h1 className="mt-2 text-4xl font-semibold tracking-tight text-balance sm:text-5xl">Hire ready-made Claude Code agents</h1>
          <p className="mt-4 max-w-xl text-lg text-muted-foreground">Reviewers, testers, writers and more, built by the community. Every version is signed and scanned, and installs with one command.</p>
          <div className="mt-6 flex flex-wrap gap-3">
            <a href="/market" className={`${cta} bg-primary text-primary-foreground`}>{signedIn ? "Open market" : "Browse the market"}</a>
            <a href="/build" className={`${cta} border hover:bg-surface-hover`}>Build your own</a>
          </div>
        </div>
        <div aria-hidden className="mx-auto grid w-fit grid-cols-3 gap-3 sm:gap-4">
          {HERO_BOTS.map(([id, color]) => (
            <div key={id} className="rounded-2xl border bg-card p-2 sm:p-3"><BotFace id={id} color={color} size={72} decorative /></div>
          ))}
        </div>
      </section>

      <section aria-labelledby="how" className="space-y-6">
        <h2 id="how" className="text-2xl font-semibold">How it works</h2>
        <ol className="grid gap-4 md:grid-cols-3">
          {STEPS.map((s, i) => (
            <li key={s.title} className="rounded-xl border bg-card p-5">
              <BotFace id={s.bot} size={48} decorative />
              <h3 className="mt-3 font-semibold">{i + 1}. {s.title}</h3>
              <p className="mt-1 text-sm text-muted-foreground">{s.text}</p>
            </li>
          ))}
        </ol>
        <p className="text-sm text-muted-foreground">In your terminal: <code className="rounded-sm bg-muted px-1.5 py-0.5 font-mono">claude-manager market hire author/slug</code></p>
      </section>

      <section aria-labelledby="featured" className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 id="featured" className="text-2xl font-semibold">Featured bots</h2>
          <a href="/market" className="inline-flex min-h-11 items-center px-2 text-sm font-medium text-brand hover:underline">See the market</a>
        </div>
        {bots.state === "loading" && <LoadingGrid count={3} />}
        {bots.state === "error" && <p role="alert" className="text-sm text-muted-foreground">Featured bots could not be loaded. <a href="/market" className="underline">Open the market</a></p>}
        {bots.state === "ready" && (bots.data.length
          ? <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">{bots.data.map((a) => <AgentCard key={a.id} agent={a} />)}</ul>
          : <p className="rounded-xl border border-dashed p-8 text-center text-muted-foreground">No bots published yet. <a href="/build" className="underline">Build the first one</a></p>)}
      </section>

      <section aria-labelledby="cats" className="space-y-4">
        <h2 id="cats" className="text-2xl font-semibold">Top categories</h2>
        <CategoryChips categories={cats.state === "ready" ? cats.data : FALLBACK_CATEGORIES} active="none" />
      </section>

      <section aria-label="Why trust it" className="grid gap-4 rounded-2xl border bg-card p-6 md:grid-cols-3">
        {TRUST.map(({ Icon, title, text }) => (
          <div key={title} className="flex gap-3">
            <Icon aria-hidden className="mt-0.5 size-5 shrink-0 text-ok" />
            <div><h3 className="font-semibold">{title}</h3><p className="text-sm text-muted-foreground">{text}</p></div>
          </div>
        ))}
      </section>
    </div>
  );
}
