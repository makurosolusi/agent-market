import { useEffect, useRef, useState } from "react";
import { Icons, STATUS_ICON } from "@/lib/icons.ts";
import type { MyAgent } from "@/lib/account.client.ts";
import type { Async } from "@/lib/use.async.ts";
import { compactCount, relativeTime } from "@/lib/format.ts";
import { cn } from "@/lib/cn.ts";
import { AgentIcon } from "@/components/agent.icon.tsx";
import { Rating } from "@/components/rating.tsx";
import { hireCommand } from "@/components/hire.panel.tsx";
import { EmptyState, ErrorState } from "@/components/state.views.tsx";
import { clearFlash, DELETED_TEXT, peekFlash } from "./profile.client.ts";
import { ConfirmDialog, Notice, type ConfirmSpec } from "@/pages/admin/staff.layout.tsx";
import { BotRowMenu } from "./bot.row.menu.tsx";
import { VersionsPanel } from "./bot.versions.panel.tsx";
import { BOT_FILTERS, BOT_SORTS, botIcon, botStatus, botWrites, filterCounts, shownBots, STATUS_TONE, type BotAction, type BotFilter, type BotSort } from "./my.bots.ts";

const EMPTY_HINT: Record<BotFilter, string> = {
  All: "", Draft: "Drafts you save in the builder show up here.", "In review": "Versions waiting for a moderator show up here.",
  Published: "Bots listed in the market show up here.", Archived: "Archived bots are hidden from the market until you unarchive them.",
};

function StatusChip({ bot }: { bot: MyAgent }) {
  const s = botStatus(bot);
  const Icon = STATUS_ICON[s] ?? Icons.info;
  return <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap", STATUS_TONE[s] ?? "bg-muted")}><Icon aria-hidden className="size-3" />{s}</span>;
}
function Updated({ at }: { at?: string }) {
  if (!at) return <span className="text-muted-foreground">-</span>;
  return <time dateTime={at} title={new Date(at).toLocaleString()}>{relativeTime(at)}</time>;
}
function BotName({ bot }: { bot: MyAgent }) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <AgentIcon icon={botIcon(bot)} size={40} title={bot.title} />
      <div className="min-w-0">
        <a href={`/build/${bot.id}`} className="flex min-h-11 items-center font-medium hover:underline md:min-h-0"><span className="truncate">{bot.title}</span></a>
        <p className="truncate font-mono text-xs text-muted-foreground">@{bot.id}</p>
      </div>
    </div>
  );
}

/** Skeleton rows while the list loads. */
function Skeleton() {
  return (
    <ul role="status" aria-label="Loading bots" className="divide-y rounded-xl border bg-card">
      {[0, 1, 2].map((i) => (
        <li key={i} className="flex items-center gap-3 p-4"><span className="size-10 animate-pulse rounded-lg bg-muted" /><span className="h-4 w-40 animate-pulse rounded bg-muted" /><span className="ml-auto h-4 w-16 animate-pulse rounded bg-muted" /></li>
      ))}
    </ul>
  );
}

/** My bots: search, status tabs with counts, sort and New bot; a table on desktop and cards on phones, each row with a "⋯" menu. */
export function BotsTab({ bots, reload }: { bots: Async<MyAgent[]>; reload: () => void }) {
  const [filter, setFilter] = useState<BotFilter>("All");
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<BotSort>("updated");
  const [confirm, setConfirm] = useState<ConfirmSpec | null>(null);
  const [panel, setPanel] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(() => { const f = peekFlash(); return f ? { ok: true, text: f } : null; });
  useEffect(clearFlash, []);
  // Keep the last list while a reload runs, so an open panel and the rows do not flash away after an action.
  const last = useRef<MyAgent[] | null>(null);
  if (bots.state === "ready") last.current = bots.data;
  const all = last.current ?? [];
  const loaded = last.current !== null;
  const counts = filterCounts(all);
  const shown = shownBots(all, filter, q, sort);
  const run = (p: Promise<unknown>, done: string) => { setMsg(null); p.then(() => { setMsg({ ok: true, text: done }); reload(); }, (e: Error) => setMsg({ ok: false, text: e.message })); };

  const onAction = (a: BotAction, b: MyAgent) => {
    const slug = b.id.split("/")[1] ?? "";
    if (a === "versions") setPanel(b.id);
    else if (a === "archive") run(botWrites.archive(b), `${b.title} archived`);
    else if (a === "unarchive") run(botWrites.unarchive(b), `${b.title} unarchived`);
    else if (a === "copy") navigator.clipboard.writeText(hireCommand(b.id)).then(() => setMsg({ ok: true, text: "Hire command copied" }), () => setMsg({ ok: false, text: `Could not copy; the command is: ${hireCommand(b.id)}` }));
    else if (a === "delete") setConfirm({
      title: `Delete ${b.title}?`, body: "It leaves the market and every list. People who hired it are told it was deleted. An admin can restore it for 30 days; after that the slug is released.",
      typeToConfirm: slug, danger: true, confirmLabel: "Delete bot", onConfirm: () => run(botWrites.delete(b, slug), DELETED_TEXT),
    });
  };
  const onYank = (b: MyAgent, version: string) => setConfirm({
    title: `Yank v${version} of ${b.title}?`, body: "claude-manager disables this version for everyone who hired it and shows your reason. This cannot be undone.",
    reason: "required", danger: true, confirmLabel: `Yank v${version}`, onConfirm: (reason) => run(botWrites.yank(b, version, reason), `v${version} yanked`),
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-0 flex-1 basis-56">
          <span className="sr-only">Search your bots</span>
          <Icons.search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search your bots" className="min-h-11 w-full rounded-md border border-input bg-background pr-3 pl-9 text-sm" />
        </label>
        <label className="flex items-center gap-2 text-sm text-muted-foreground">Sort
          <select value={sort} onChange={(e) => setSort(e.target.value as BotSort)} className="min-h-11 rounded-md border border-input bg-background px-2 text-sm text-foreground">
            {BOT_SORTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </label>
        <a href="/build" className="inline-flex min-h-11 items-center gap-1.5 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground"><Icons.add aria-hidden className="size-4" />New bot</a>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <div className="-mx-4 max-w-[calc(100%+2rem)] overflow-x-auto px-4 sm:mx-0 sm:px-0">
        <div role="group" aria-label="Filter by status" className="inline-flex gap-1 rounded-lg border bg-muted p-1">
          {BOT_FILTERS.map((f) => (
            <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)}
              className={cn("inline-flex min-h-11 md:min-h-9 items-center gap-1.5 rounded-md px-3 text-sm font-medium whitespace-nowrap text-muted-foreground hover:text-foreground", filter === f && "bg-card text-foreground shadow-sm")}>
              {f}<span className="rounded-full bg-background px-1.5 text-xs tabular-nums">{counts[f]}</span>
            </button>
          ))}
        </div>
      </div>
      <Notice msg={msg} />
      </div>
      {bots.state === "loading" && !loaded && <Skeleton />}
      {bots.state === "error" && <ErrorState message={bots.error.message} onRetry={reload} />}
      {loaded && !all.length && (
        <EmptyState icon={Icons.build} title="You have not built a bot yet" hint="Describe one in the builder and it shows up here.">
          <a href="/build" className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-md border px-4 text-sm font-medium"><Icons.build aria-hidden className="size-4" />Build a bot</a>
        </EmptyState>
      )}
      {loaded && all.length > 0 && !shown.length && (
        <EmptyState icon={Icons.search} title={q.trim() ? `No bots match "${q.trim()}"` : `No ${filter.toLowerCase()} bots`} hint={q.trim() ? "Try another name or clear the search." : EMPTY_HINT[filter]} />
      )}
      {shown.length > 0 && (
        <>
          <table className="hidden w-full rounded-xl border bg-card text-sm md:table">
            <thead className="border-b text-left text-xs text-muted-foreground">
              <tr><th className="p-3 font-medium">Bot</th><th className="p-3 font-medium">Status</th><th className="p-3 font-medium">Version</th><th className="p-3 text-right font-medium">Downloads</th><th className="p-3 font-medium">Rating</th><th className="p-3 font-medium">Updated</th><th className="p-3"><span className="sr-only">Actions</span></th></tr>
            </thead>
            <tbody className="divide-y">
              {shown.map((b) => (
                <tr key={b.id} className="hover:bg-surface-hover">
                  <td className="max-w-72 p-3"><BotName bot={b} /></td>
                  <td className="p-3"><StatusChip bot={b} /></td>
                  <td className="p-3"><button type="button" onClick={() => setPanel(b.id)} className="min-h-11 font-mono hover:underline" aria-label={`Versions of ${b.title}`}>{b.latestVersion ? `v${b.latestVersion}` : "-"}</button></td>
                  <td className="p-3 text-right tabular-nums">{compactCount(b.downloads ?? 0)}</td>
                  <td className="p-3"><Rating average={b.rating?.average ?? null} count={b.rating?.count ?? 0} /></td>
                  <td className="p-3 whitespace-nowrap"><Updated at={b.updatedAt} /></td>
                  <td className="p-3"><BotRowMenu bot={b} onAction={onAction} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          <ul className="space-y-3 md:hidden">
            {shown.map((b) => (
              <li key={b.id} className="rounded-xl border bg-card p-3">
                <div className="flex items-start gap-2"><div className="min-w-0 flex-1"><BotName bot={b} /></div><BotRowMenu bot={b} onAction={onAction} /></div>
                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
                  <StatusChip bot={b} />
                  <button type="button" onClick={() => setPanel(b.id)} className="min-h-11 font-mono text-foreground underline">{b.latestVersion ? `v${b.latestVersion}` : "no version"}</button>
                  <span>{compactCount(b.downloads ?? 0)} downloads</span>
                  <Rating average={b.rating?.average ?? null} count={b.rating?.count ?? 0} />
                  <span>Updated <Updated at={b.updatedAt} /></span>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
      <VersionsPanel bot={all.find((b) => b.id === panel) ?? null} onClose={() => setPanel(null)} onYank={onYank} />
      <ConfirmDialog spec={confirm} onClose={() => setConfirm(null)} />
    </div>
  );
}
