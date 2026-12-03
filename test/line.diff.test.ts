import { describe, expect, test } from "bun:test";
import { DIFF_LINE_CAP, diffStats, foldDiff, lineDiff } from "../src/web/lib/line.diff.ts";

describe("line diff", () => {
  test("identical text is all same lines; empty sides have no lines", () => {
    expect(lineDiff("a\nb", "a\nb")).toEqual([{ kind: "same", text: "a" }, { kind: "same", text: "b" }]);
    expect(lineDiff("", "")).toEqual([]);
    expect(lineDiff("", "x")).toEqual([{ kind: "add", text: "x" }]);
  });

  test("a changed middle line is one del and one add, the rest stays", () => {
    const d = lineDiff("a\nb\nc", "a\nB\nc");
    expect(d.map((l) => `${l.kind}:${l.text}`)).toEqual(["same:a", "del:b", "add:B", "same:c"]);
    expect(diffStats(d)).toEqual({ added: 1, removed: 1 });
  });

  test("inserted and removed lines keep the order of the text", () => {
    const d = lineDiff("one\ntwo\nthree", "zero\none\nthree\nfour");
    expect(d.filter((l) => l.kind !== "del").map((l) => l.text)).toEqual(["zero", "one", "three", "four"]);
    expect(d.filter((l) => l.kind !== "add").map((l) => l.text)).toEqual(["one", "two", "three"]);
  });

  test("past the line cap the whole text shows as replaced instead of building a huge table", () => {
    const big = Array.from({ length: DIFF_LINE_CAP + 1 }, (_, i) => `l${i}`).join("\n");
    const d = lineDiff(big, "x");
    expect(diffStats(d)).toEqual({ added: 1, removed: DIFF_LINE_CAP + 1 });
  });

  test("foldDiff keeps context around changes and counts the hidden unchanged lines", () => {
    const text = Array.from({ length: 12 }, (_, i) => `l${i}`);
    const d = lineDiff(text.join("\n"), text.map((l, i) => (i === 6 ? "CHANGED" : l)).join("\n"));
    const folded = foldDiff(d, 2);
    expect(folded[0]).toEqual({ skipped: 4 });
    expect(folded.at(-1)).toEqual({ skipped: 3 });
    expect(folded.filter((l) => "kind" in l && l.kind !== "same")).toHaveLength(2);
  });
});
