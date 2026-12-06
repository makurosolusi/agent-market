import type { PackDetail, PackMemberView, RosterEntry } from "../../contract/contract.pack.ts";
import type { DraftMember } from "./packs.form.ts";

/** A seat on the division page: a packaged bot card, or a bundled / Claude Code entry. */
export type TeamSeat = { kind: "bot"; member: PackMemberView } | { kind: "other"; entry: RosterEntry };

/** The whole team in order. Without a roster it is the packaged members; a packaged member the roster leaves out is appended so none is hidden. */
export function teamSeats(pack: Pick<PackDetail, "roster" | "memberList">): TeamSeat[] {
  const bots = new Map(pack.memberList.map((m) => [m.id.toLowerCase(), m]));
  if (!pack.roster) return pack.memberList.map((member) => ({ kind: "bot", member }));
  const seats: TeamSeat[] = [];
  for (const entry of pack.roster) {
    const member = entry.source === "packaged" ? bots.get(entry.listingId ?? "") : undefined;
    if (member) { seats.push({ kind: "bot", member }); bots.delete(member.id.toLowerCase()); } else if (entry.source !== "packaged") seats.push({ kind: "other", entry });
  }
  return [...seats, ...[...bots.values()].map((member): TeamSeat => ({ kind: "bot", member }))];
}

/** The roster to publish with an edited member list: bundled and Claude Code seats stay where they were, packaged seats follow `members`, new members go last. Undefined when the division has no roster. */
export function rosterForSave(roster: RosterEntry[] | undefined, members: DraftMember[]): RosterEntry[] | undefined {
  if (!roster) return undefined;
  const byId = new Map(members.map((m) => [m.id.toLowerCase(), m]));
  const out: RosterEntry[] = [];
  for (const e of roster) {
    if (e.source !== "packaged") { out.push(e); continue; }
    const m = byId.get(e.listingId ?? "");
    if (m) { out.push({ ...e, version: m.version }); byId.delete(e.listingId!); }
  }
  for (const m of byId.values()) out.push({ name: m.id.split("/")[1]!, source: "packaged", listingId: m.id.toLowerCase(), version: m.version });
  return out;
}
