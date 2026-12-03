/** Last line of defence before every model call, and the one place that pairs tool_use with tool_result. */
import type { Block, Msg } from "./assistant.history.ts";
import { ASK_MARK } from "./assistant.prompt.ts";

export const blocksOf = (m: Msg): Block[] => (typeof m.content === "string" ? [{ type: "text", text: m.content }] : m.content);
const live = (b: Block): boolean => b.type !== "text" || b.text.trim() !== "";

/** What normalising changed (counts only, never text); all zero for a request that was already valid. */
export interface Fixes { blankBlocks: number; droppedMessages: number; merged: number; stubbed: number; orphanResults: number }
export const noFixes = (): Fixes => ({ blankBlocks: 0, droppedMessages: 0, merged: 0, stubbed: 0, orphanResults: 0 });

/**
 * The blocks of the user message that follows `prev`: real tool_results for `prev`'s tool_uses first (first answer per id wins),
 * a non-empty stub for each unanswered tool_use, orphan results dropped, then the rest in order.
 */
export function pairToolResults(prev: Msg | undefined, user: Block[], fixes = noFixes()): Block[] {
  const uses = prev?.role === "assistant" ? blocksOf(prev).filter((b) => b.type === "tool_use") : [];
  const real = new Map<string, Block>();
  for (const b of user) if (b.type === "tool_result" && uses.some((u) => u.id === b.tool_use_id) && !real.has(b.tool_use_id)) real.set(b.tool_use_id, b);
  fixes.orphanResults += user.filter((b) => b.type === "tool_result").length - real.size;
  const results = uses.map((u): Block => real.get(u.id) ?? (fixes.stubbed++, { type: "tool_result", tool_use_id: u.id, content: ASK_MARK }));
  return [...results, ...user.filter((b) => b.type !== "tool_result")];
}

/** A lone text block is sent as a plain string, like the browser stores it. */
export const compact = (b: Block[]): Msg["content"] => (b.length === 1 && b[0]!.type === "text" ? (b[0] as { text: string }).text : b);

/**
 * Makes messages acceptable to the Messages API whatever the browser stored: drops empty or whitespace text (a 400 otherwise) and
 * messages left empty, merges same-role neighbours, starts at a user message, ends on one, and pairs tool calls. Pure.
 */
export function normaliseMessages(msgs: Msg[], fixes = noFixes()): Msg[] {
  const merged: { role: Msg["role"]; blocks: Block[] }[] = [];
  for (const m of msgs) {
    const all = blocksOf(m);
    const blocks = all.filter(live);
    fixes.blankBlocks += all.length - blocks.length;
    if (!blocks.length || (!merged.length && m.role !== "user")) { fixes.droppedMessages++; continue; }
    const prev = merged.at(-1);
    if (prev?.role === m.role) { prev.blocks.push(...blocks); fixes.merged++; } else merged.push({ role: m.role, blocks });
  }
  if (merged.at(-1)?.role === "assistant") { merged.pop(); fixes.droppedMessages++; }
  const out: Msg[] = [];
  for (const { role, blocks } of merged) {
    const b = role === "user" ? pairToolResults(out.at(-1), blocks, fixes) : blocks;
    out.push({ role, content: compact(b) });
  }
  return out;
}

/** One log line for a request the normaliser had to change, or null. */
export const describeFixes = (f: Fixes): string | null =>
  Object.values(f).some((n) => n > 0)
    ? `blank blocks dropped=${f.blankBlocks} messages dropped=${f.droppedMessages} merged=${f.merged} stubbed results=${f.stubbed} orphan results dropped=${f.orphanResults}` : null;
