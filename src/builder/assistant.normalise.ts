/** Last line of defence before every model call: the messages array is made acceptable to the Messages API whatever the browser stored. */
import type { Block, Msg } from "./assistant.history.ts";
import { ASK_MARK } from "./assistant.prompt.ts";

const blocksOf = (m: Msg): Block[] => (typeof m.content === "string" ? [{ type: "text", text: m.content }] : m.content);
const live = (b: Block): boolean => b.type !== "text" || b.text.trim() !== "";

/**
 * Drops empty or whitespace-only text (the API answers 400 "text content blocks must be non-empty"), drops messages left empty,
 * merges neighbours with the same role, starts at a user message, drops tool_results without a tool_use right before them
 * and answers every tool_use with a stub result. Pure; the input is not changed.
 */
export function normaliseMessages(msgs: Msg[]): Msg[] {
  const out: { role: Msg["role"]; blocks: Block[] }[] = [];
  for (const m of msgs) {
    let blocks = blocksOf(m).filter(live);
    const prev = out.at(-1);
    if (m.role === "user") {
      const uses = prev?.role === "assistant" ? prev.blocks.filter((b) => b.type === "tool_use") : [];
      const ids = new Set(uses.map((u) => u.id));
      const answered = new Set(blocks.flatMap((b) => (b.type === "tool_result" && ids.has(b.tool_use_id) ? [b.tool_use_id] : [])));
      const stubs: Block[] = uses.filter((u) => !answered.has(u.id)).map((u) => ({ type: "tool_result", tool_use_id: u.id, content: ASK_MARK }));
      blocks = blocks.filter((b) => b.type !== "tool_result" || ids.has(b.tool_use_id));
      blocks = [...blocks.filter((b) => b.type === "tool_result"), ...stubs, ...blocks.filter((b) => b.type !== "tool_result")];
    }
    if (!blocks.length || (!out.length && m.role !== "user")) continue;
    if (prev?.role === m.role) {
      prev.blocks.push(...blocks);
      if (m.role === "user") prev.blocks.sort((a, b) => Number(b.type === "tool_result") - Number(a.type === "tool_result")); // results first, order kept otherwise
    } else out.push({ role: m.role, blocks });
  }
  // A lone user text stays a string like the browser sends it; anything else is blocks.
  return out.map(({ role, blocks }) => ({ role, content: blocks.length === 1 && blocks[0]!.type === "text" ? (blocks[0] as { text: string }).text : blocks }));
}
