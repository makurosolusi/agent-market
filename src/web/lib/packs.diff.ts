import { PACK_CHANGELOG_MAX, type DraftMember } from "./packs.form.ts";

/** What changed between the published roster and the one being edited. A replacement shows as one removal plus one addition. */
export interface RosterDiff { added: DraftMember[]; removed: DraftMember[]; repinned: { member: DraftMember; from: string }[]; reordered: boolean }

/** Compares two rosters by bot id: who joined, who left, who moved to another version and whether the order of the others changed. */
export function diffRoster(before: DraftMember[], after: DraftMember[]): RosterDiff {
  const was = new Map(before.map((m) => [m.id, m]));
  const now = new Set(after.map((m) => m.id));
  const kept = (xs: DraftMember[], other: Map<string, DraftMember> | Set<string>) => xs.filter((m) => other.has(m.id)).map((m) => m.id);
  return {
    added: after.filter((m) => !was.has(m.id)),
    removed: before.filter((m) => !now.has(m.id)),
    repinned: after.flatMap((m) => (was.has(m.id) && was.get(m.id)!.version !== m.version ? [{ member: m, from: was.get(m.id)!.version }] : [])),
    reordered: kept(before, now).join() !== kept(after, was).join(),
  };
}

/** One plain sentence per change, in reading order ("Added Bot 3", "Removed Bot 1", ...). Empty when nothing changed. */
export function changeLines(d: RosterDiff): string[] {
  return [
    ...d.added.map((m) => `Added ${m.title}`),
    ...d.removed.map((m) => `Removed ${m.title}`),
    ...d.repinned.map((r) => `${r.member.title}: v${r.from} to v${r.member.version}`),
    ...(d.reordered ? ["Changed the order"] : []),
  ];
}

/** The release note a membership edit publishes with, capped to the changelog limit. */
export const autoChangelog = (d: RosterDiff): string => changeLines(d).join(". ").slice(0, PACK_CHANGELOG_MAX);
