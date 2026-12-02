/**
 * agent.md frontmatter parser: the YAML subset Claude Code agents use (scalars, quoted strings,
 * inline `[a, b]` / comma lists, block `- x` lists, `>`/`|` block scalars, nested maps).
 * Nested maps are kept as a marker value: lint only needs to know the key exists.
 */
export type FmValue = string | string[] | { nested: true };

export interface ParsedAgent {
  fm: Record<string, FmValue>;
  /** 1-based line of each frontmatter key. */
  keyLines: Record<string, number>;
  body: string;
  /** 1-based line where the body starts. */
  bodyLine: number;
}

export class AgentParseError extends Error {
  constructor(message: string, readonly line: number | undefined = undefined) {
    super(message);
  }
}

const unquote = (s: string): string => {
  const t = s.trim();
  return t.length >= 2 && /^(["']).*\1$/.test(t) ? t.slice(1, -1) : t;
};
const splitList = (s: string): string[] => s.split(",").map(unquote).filter(Boolean);

/** Parses frontmatter + body. Throws AgentParseError (with line) when the block is missing or unterminated. */
export function parseAgentMd(md: string): ParsedAgent {
  const lines = md.replace(/^﻿/, "").split(/\r?\n/);
  if (lines[0]?.trim() !== "---") throw new AgentParseError("agent.md: no frontmatter", 1);
  const end = lines.findIndex((l, i) => i > 0 && l.trim() === "---");
  if (end < 0) throw new AgentParseError("agent.md: frontmatter is not closed with ---", 1);

  const fm: ParsedAgent["fm"] = {};
  const keyLines: Record<string, number> = {};
  for (let i = 1; i < end; i++) {
    const l = lines[i]!;
    if (!l.trim() || l.trim().startsWith("#")) continue;
    const m = /^([A-Za-z_][\w-]*)\s*:\s*(.*)$/.exec(l);
    if (!m) throw new AgentParseError(`agent.md: cannot parse frontmatter line ${i + 1}`, i + 1);
    const key = m[1]!;
    const rest = m[2]!.trim();
    keyLines[key] = i + 1;
    // collect indented continuation lines (block list, block scalar, nested map)
    const cont: string[] = [];
    while (i + 1 < end && (/^\s+\S/.test(lines[i + 1]!) || /^-\s/.test(lines[i + 1]!))) cont.push(lines[++i]!);
    const items = cont.map((c) => /^\s*-\s+(.*)$/.exec(c)?.[1]).filter((x): x is string => x !== undefined);
    if (rest === "" && cont.length) {
      fm[key] = items.length === cont.length ? items.map(unquote) : { nested: true };
    } else if (/^[>|][+-]?$/.test(rest)) {
      fm[key] = cont.map((c) => c.trim()).join(rest.startsWith(">") ? " " : "\n");
    } else if (rest.startsWith("[") && rest.endsWith("]")) {
      fm[key] = splitList(rest.slice(1, -1));
    } else if (rest.startsWith("{")) {
      fm[key] = { nested: true };
    } else {
      fm[key] = unquote(rest);
    }
  }
  return { fm, keyLines, body: lines.slice(end + 1).join("\n"), bodyLine: end + 2 };
}

/** `tools:` as an ordered list (comma string, inline list or block list); throws when absent. */
export function agentTools(md: string): string[] {
  const t = parseAgentMd(md).fm.tools;
  if (t === undefined) throw new AgentParseError("agent.md: frontmatter has no tools");
  if (typeof t === "string") return splitList(t);
  return Array.isArray(t) ? t : [];
}
