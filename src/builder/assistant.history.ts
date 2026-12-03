/** Chat history from the browser: structure check, trim to the last N messages keeping tool pairs, repair of unanswered tool calls. */
import { ASK_MARK, TOOL_ASK, TOOL_DECLINE, TOOL_UPDATE } from "./assistant.prompt.ts";

export type Block =
  | { type: "text"; text: string }
  | { type: "tool_use"; id: string; name: string; input: Record<string, unknown> }
  | { type: "tool_result"; tool_use_id: string; content: string; is_error?: boolean };
export interface Msg { role: "user" | "assistant"; content: string | Block[] }

/** Messages sent to the model per turn (plan decision 8). */
export const HISTORY_MAX = 24;
export const MESSAGE_MAX = 4000;
/** Per request: characters across the history sent to the model, blocks per message, and messages read from the body. */
export const HISTORY_CHARS_MAX = 60_000;
export const BLOCKS_MAX = 20;
const BLOCK_TEXT_MAX = 30_000;
const TOOLS = [TOOL_UPDATE, TOOL_ASK, TOOL_DECLINE];
const ID_RE = /^[\w-]{1,80}$/;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function cleanBlock(b: unknown): Block | null {
  if (!isObj(b)) return null;
  if (b.type === "text" && typeof b.text === "string") return !b.text.trim() ? null : { type: "text", text: b.text.slice(0, BLOCK_TEXT_MAX) };
  if (b.type === "tool_use" && typeof b.id === "string" && ID_RE.test(b.id) && typeof b.name === "string" && TOOLS.includes(b.name))
    return { type: "tool_use", id: b.id, name: b.name, input: isObj(b.input) ? b.input : {} };
  if (b.type === "tool_result" && typeof b.tool_use_id === "string" && ID_RE.test(b.tool_use_id))
    return { type: "tool_result", tool_use_id: b.tool_use_id, content: typeof b.content === "string" ? b.content.slice(0, BLOCK_TEXT_MAX) : "" };
  return null;
}

/** Valid messages only; null when the list is not an array, empty, or does not end with a plain user message of 1..MESSAGE_MAX characters. */
export function cleanHistory(raw: unknown): Msg[] | null {
  if (!Array.isArray(raw) || !raw.length) return null;
  const out: Msg[] = [];
  for (const m of raw.slice(-HISTORY_MAX * 2)) { // the oldest are never sent anyway
    if (!isObj(m) || (m.role !== "user" && m.role !== "assistant")) return null;
    if (typeof m.content === "string") { if (m.content.trim() || m === raw.at(-1)) out.push({ role: m.role, content: m.content.slice(0, BLOCK_TEXT_MAX) }); }
    else if (Array.isArray(m.content)) {
      const blocks = m.content.slice(0, BLOCKS_MAX).map(cleanBlock).filter((b): b is Block => !!b);
      if (blocks.length) out.push({ role: m.role, content: blocks });
    }
  }
  const last = out.at(-1);
  return last?.role === "user" && typeof last.content === "string" && last.content.trim() && last.content.length <= MESSAGE_MAX ? out : null;
}

const blocksOf = (m: Msg): Block[] => (typeof m.content === "string" ? [{ type: "text", text: m.content }] : m.content);
const toolUses = (m: Msg): Extract<Block, { type: "tool_use" }>[] => (m.role === "assistant" ? blocksOf(m).filter((b) => b.type === "tool_use") : []);
const sizeOf = (m: Msg): number => (typeof m.content === "string" ? m.content.length : JSON.stringify(m.content).length);
const isPlainUser = (m: Msg) => m.role === "user" && (typeof m.content === "string" || blocksOf(m).every((b) => b.type === "text"));

/**
 * The last HISTORY_MAX messages starting at a plain user message (so no tool_result lacks its tool_use), alternating roles,
 * every tool_use answered: an unanswered one (ask_user, decline, a stopped turn) gets a stub result placed before the next user text.
 */
export function prepareHistory(msgs: Msg[]): Msg[] {
  let tail = msgs.slice(-HISTORY_MAX);
  // Drop the oldest until the history fits the character budget (the last message is at most MESSAGE_MAX, so it always stays).
  while (tail.length > 1 && tail.reduce((n, m) => n + sizeOf(m), 0) > HISTORY_CHARS_MAX) tail = tail.slice(1);
  const first = tail.findIndex(isPlainUser);
  tail = first < 0 ? msgs.slice(-1) : tail.slice(first);
  const out: Msg[] = [];
  for (const m of tail) {
    const prev = out.at(-1);
    const answered = new Set(blocksOf(m).flatMap((b) => (b.type === "tool_result" ? [b.tool_use_id] : [])));
    const uses = prev ? toolUses(prev) : [];
    if (m.role === "user" && uses.length) {
      const stubs: Block[] = uses.filter((u) => !answered.has(u.id)).map((u) => ({ type: "tool_result", tool_use_id: u.id, content: ASK_MARK }));
      const live = new Set(uses.map((u) => u.id));
      const rest = blocksOf(m).filter((b) => b.type !== "tool_result" || live.has(b.tool_use_id));
      out.push({ role: "user", content: [...rest.filter((b) => b.type === "tool_result"), ...stubs, ...rest.filter((b) => b.type !== "tool_result")] });
    } else if (m.role === "user") {
      out.push(typeof m.content === "string" ? m : { role: "user", content: blocksOf(m).filter((b) => b.type === "text") });
    } else {
      if (prev?.role === "assistant") continue; // two assistant messages in a row: keep the first
      out.push(m);
    }
  }
  return out;
}

/** Puts the draft in front of the last user text, after any tool results, tagged as data. */
export function withDraft(msgs: Msg[], draftJson: string): Msg[] {
  const last = msgs.at(-1)!;
  const blocks = blocksOf(last);
  const results = blocks.filter((b) => b.type === "tool_result");
  const rest = blocks.filter((b) => b.type !== "tool_result");
  return [...msgs.slice(0, -1), { role: "user", content: [...results, { type: "text", text: `<current_draft>\n${draftJson}\n</current_draft>` }, ...rest] }];
}
