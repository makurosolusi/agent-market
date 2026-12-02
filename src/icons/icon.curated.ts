import { BOT_ICON_IDS, ICON_COLORS, type AgentIcon, type BotIconId, type IconColor } from "../contract/contract.types.ts";

/** Lucide ids of legacy curated icons (still accepted and rendered, no longer offered by the picker; agent.icon.tsx bundles these glyphs). */
export const CURATED_ICONS = ["search-check", "flask-conical", "file-text", "bug", "shield", "code", "terminal", "wrench"] as const;
export type CuratedIconId = (typeof CURATED_ICONS)[number];

/** Face the builder starts with, and an AI draft gets when it names no known bot. */
export const DEFAULT_BOT = { name: "coder" as BotIconId, color: "green" as IconColor };

/** "<lucide-id>:<color>" (the icon_ref format of curated icons), or null when either part is not in the curated set. */
export function curatedRef(name: unknown, color: unknown): string | null {
  return (CURATED_ICONS as readonly unknown[]).includes(name) && (ICON_COLORS as readonly unknown[]).includes(color) ? `${name}:${color}` : null;
}

/** "<bot-id>:<color>" (the icon_ref format of bot icons), or null when either part is unknown. */
export function botRef(name: unknown, color: unknown): string | null {
  return (BOT_ICON_IDS as readonly unknown[]).includes(name) && (ICON_COLORS as readonly unknown[]).includes(color) ? `${name}:${color}` : null;
}

/**
 * Storage form of an icon. The agents.icon_kind CHECK only allows 'curated' and 'png' (SQLite cannot alter a CHECK
 * without rebuilding the table and its FTS/trigger companions), so a bot icon is stored as kind 'curated' with the ref
 * prefixed "bot:"; iconOf (api/agents.map.ts) reads it back. Drop the prefix once a migration widens the CHECK.
 */
export const BOT_REF_PREFIX = "bot:";
export function storedIcon(icon: AgentIcon): { iconKind: "curated" | "png"; iconRef: string } {
  if (icon.kind === "png") return { iconKind: "png", iconRef: icon.sha256 };
  return { iconKind: "curated", iconRef: `${icon.kind === "bot" ? BOT_REF_PREFIX : ""}${icon.name}:${icon.color}` };
}
