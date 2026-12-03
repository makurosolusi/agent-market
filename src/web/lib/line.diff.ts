/** Line diff for the edit proposal: the instructions before and after, as same / add / del lines. */
export interface DiffLine { kind: "same" | "add" | "del"; text: string }

/** Past this many lines on either side the diff is not computed (O(n·m) table); the whole text shows as replaced. */
export const DIFF_LINE_CAP = 1500;

/** Longest-common-subsequence line diff of `before` against `after`. */
export function lineDiff(before: string, after: string): DiffLine[] {
  const a = before === "" ? [] : before.split("\n");
  const b = after === "" ? [] : after.split("\n");
  if (a.length > DIFF_LINE_CAP || b.length > DIFF_LINE_CAP) {
    return [...a.map((text) => ({ kind: "del" as const, text })), ...b.map((text) => ({ kind: "add" as const, text }))];
  }
  // lcs[i][j]: common lines of a[i..] and b[j..]
  const lcs = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lcs[i]![j] = a[i] === b[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
    }
  }
  const out: DiffLine[] = [];
  let i = 0, j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) out.push({ kind: "same", text: a[i++]! }), j++;
    else if (lcs[i + 1]![j]! >= lcs[i]![j + 1]!) out.push({ kind: "del", text: a[i++]! });
    else out.push({ kind: "add", text: b[j++]! });
  }
  while (i < a.length) out.push({ kind: "del", text: a[i++]! });
  while (j < b.length) out.push({ kind: "add", text: b[j++]! });
  return out;
}

/** Added and removed line counts of a diff. */
export const diffStats = (d: DiffLine[]) => ({ added: d.filter((l) => l.kind === "add").length, removed: d.filter((l) => l.kind === "del").length });

/** Collapses long runs of unchanged lines to `context` lines around each change; a run's hidden count is returned as `{ skipped }`. */
export function foldDiff(d: DiffLine[], context = 2): (DiffLine | { skipped: number })[] {
  const keep = d.map((l, i) => l.kind !== "same" || d.slice(Math.max(0, i - context), i + context + 1).some((x) => x.kind !== "same"));
  const out: (DiffLine | { skipped: number })[] = [];
  let skipped = 0;
  d.forEach((l, i) => {
    if (keep[i]) { if (skipped) out.push({ skipped }); skipped = 0; out.push(l); } else skipped++;
  });
  if (skipped) out.push({ skipped });
  return out;
}
