import type { AgentIcon } from "../../../contract/contract.types.ts";
import { yankVersion, type MyAgent } from "@/lib/account.client.ts";
import { archiveBot, deleteBot, unarchiveBot } from "./profile.client.ts";

/** Status filter tabs of My bots, in order. */
export const BOT_FILTERS = ["All", "Draft", "In review", "Published", "Archived"] as const;
export type BotFilter = (typeof BOT_FILTERS)[number];
export const BOT_SORTS = [["updated", "Recently updated"], ["downloads", "Most downloads"], ["name", "Name"]] as const;
export type BotSort = (typeof BOT_SORTS)[number][0];

const LABEL: Record<string, string> = { draft: "Draft", review: "In review", listed: "Published", unlisted: "Unlisted" };
/** Status chip label: archived wins over the listing status. */
export const botStatus = (a: MyAgent): string => (a.archivedAt ? "Archived" : LABEL[a.status] ?? a.status);
/** Chip colours per label (theme tokens, so light and dark both read). */
export const STATUS_TONE: Record<string, string> = {
  Draft: "bg-muted text-muted-foreground", "In review": "bg-warn-bg text-warn", Published: "bg-ok-bg text-ok",
  Unlisted: "bg-muted text-foreground", Archived: "bg-muted text-muted-foreground",
};
/** The bot's icon; an unknown curated id renders as the default bot face. */
export const botIcon = (b: MyAgent): AgentIcon => b.icon ?? { kind: "curated", name: "bot", color: "slate" };
/** Public in the market: has a version and is listed or unlisted (reachable by link). */
export const isPublic = (a: MyAgent): boolean => !a.archivedAt && !!a.latestVersion && (a.status === "listed" || a.status === "unlisted");

/** How many bots each filter tab would show. */
export function filterCounts(bots: MyAgent[]): Record<BotFilter, number> {
  const n = Object.fromEntries(BOT_FILTERS.map((f) => [f, 0])) as Record<BotFilter, number>;
  n.All = bots.length;
  for (const b of bots) { const s = botStatus(b) as BotFilter; if (s in n && s !== "All") n[s]++; }
  return n;
}

/** Bots matching the filter and the search text (title or id), in the chosen order. */
export function shownBots(bots: MyAgent[], filter: BotFilter, q: string, sort: BotSort): MyAgent[] {
  const needle = q.trim().toLowerCase();
  const out = bots.filter((b) => (filter === "All" || botStatus(b) === filter) && (!needle || `${b.title} ${b.id}`.toLowerCase().includes(needle)));
  const by: Record<BotSort, (a: MyAgent, b: MyAgent) => number> = {
    updated: (a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""),
    downloads: (a, b) => (b.downloads ?? 0) - (a.downloads ?? 0),
    name: (a, b) => a.title.localeCompare(b.title),
  };
  return out.sort(by[sort]);
}

/** Header numbers: bots live in the market, downloads and hires summed over every bot. */
export function botStats(bots: MyAgent[]): { published: number; downloads: number; hires: number } {
  return {
    published: bots.filter((b) => !b.archivedAt && b.status === "listed").length,
    downloads: bots.reduce((n, b) => n + (b.downloads ?? 0), 0),
    hires: bots.reduce((n, b) => n + (b.hires ?? 0), 0),
  };
}

export type BotAction = "edit" | "versions" | "view" | "copy" | "archive" | "unarchive" | "delete";
export interface MenuEntry { action: BotAction; label: string; href?: string; danger?: boolean }

/** The row's "⋯" menu for a bot: View and Copy hire command only when the bot is public in the market. */
export function menuEntries(b: MyAgent): MenuEntry[] {
  return [
    { action: "edit", label: "Edit", href: `/build/${b.id}` },
    { action: "versions", label: "Versions" },
    ...(isPublic(b) ? [{ action: "view", label: "View in market", href: `/market/${b.id}` }, { action: "copy", label: "Copy hire command" }] as MenuEntry[] : []),
    b.archivedAt ? { action: "unarchive", label: "Unarchive" } : { action: "archive", label: "Archive" },
    { action: "delete", label: "Delete…", danger: true },
  ];
}

/** The API call behind each write action (`input`: typed slug for delete; version and reason for yank). */
export const botWrites = {
  archive: (b: MyAgent) => archiveBot(b.id),
  unarchive: (b: MyAgent) => unarchiveBot(b.id),
  delete: (b: MyAgent, typedSlug: string) => deleteBot(b.id, typedSlug),
  yank: (b: MyAgent, version: string, reason: string) => yankVersion(b.id, version, reason),
};
