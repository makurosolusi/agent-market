import { ICON_COLORS, type IconColor } from "../../contract/contract.types.ts";

/** CSS colour of a curated icon colour; unknown names fall back to slate so a newer market never breaks the page. */
export function iconColorVar(color: string): string {
  return `var(--ic-${(ICON_COLORS as readonly string[]).includes(color) ? (color as IconColor) : "slate"})`;
}
