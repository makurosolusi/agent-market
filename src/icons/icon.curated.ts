import { ICON_COLORS, type IconColor } from "../contract/contract.types.ts";

/** Lucide ids offered by the picker; the web bundles exactly these glyphs (agent.icon.tsx). */
export const CURATED_ICONS = ["search-check", "flask-conical", "file-text", "bug", "shield", "code", "terminal", "wrench"] as const;
export type CuratedIconId = (typeof CURATED_ICONS)[number];

export const DEFAULT_ICON = { name: "wrench" as CuratedIconId, color: "slate" as IconColor };

/** "<lucide-id>:<color>" (the icon_ref format of curated icons), or null when either part is not in the curated set. */
export function curatedRef(name: unknown, color: unknown): string | null {
  return (CURATED_ICONS as readonly unknown[]).includes(name) && (ICON_COLORS as readonly unknown[]).includes(color) ? `${name}:${color}` : null;
}
