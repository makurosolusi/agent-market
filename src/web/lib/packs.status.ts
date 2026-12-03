import type { PackModeration } from "./packs.client.ts";

export interface StatusView { label: string; tone: "ok" | "muted" | "danger"; explain: string }

/** How a pack's listing reads to its author (`mine`) or to an admin: one label and one plain sentence for each of listed, unlisted by you, unlisted by an admin and removed. */
export function statusView(m: PackModeration, mine: boolean): StatusView {
  const who = m.by === "admin" ? "an admin" : mine ? "you" : "its author";
  if (m.status === "listed") return { label: "Listed", tone: "ok", explain: "Anyone can find this division in the market." };
  if (m.status === "unlisted") {
    return {
      label: `Unlisted by ${who}`, tone: "muted",
      explain: m.by === "admin" && mine
        ? "An admin took this division out of the market. Only an admin can list it again."
        : `Hidden from search and the market list. People with the link can still open and hire it.`,
    };
  }
  return { label: `Removed by ${who}`, tone: "danger", explain: "This division is gone from the market. Only an admin can bring it back." };
}

/** Why the author's List button is off, or null when listing is allowed (an admin's decision stands until an admin lifts it). */
export const listBlockedReason = (m: PackModeration): string | null =>
  m.status !== "listed" && m.by === "admin" ? "An admin unlisted this division, so only an admin can list it again." : null;
