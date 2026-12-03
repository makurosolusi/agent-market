// test-only: a scripted stand-in for the Anthropic Messages API (JSON or SSE), recording every request it gets.
import type { Block } from "../src/builder/assistant.history.ts";
import type { FetchLike } from "../src/builder/builder.service.ts";

export interface Answer { content: Block[]; stop?: string; usage?: { input_tokens: number; output_tokens: number }; status?: number; hang?: boolean }
export interface Seen { body: Record<string, any>; headers: Record<string, string>; signal?: AbortSignal | null }

export const say = (text: string): Answer => ({ content: [{ type: "text", text }], stop: "end_turn" });
export const call = (name: string, input: Record<string, unknown>, id = `toolu_${name}`, text?: string): Answer => ({
  content: [...(text ? [{ type: "text" as const, text }] : []), { type: "tool_use", id, name, input }], stop: "tool_use",
});

const sse = (a: Answer): string => {
  const ev = (o: unknown) => `event: x\ndata: ${JSON.stringify(o)}\n\n`;
  let out = ev({ type: "message_start", message: { usage: { input_tokens: a.usage?.input_tokens ?? 100 } } });
  a.content.forEach((b, i) => {
    if (b.type === "text") {
      out += ev({ type: "content_block_start", index: i, content_block: { type: "text", text: "" } });
      const mid = Math.ceil(b.text.length / 2);
      for (const part of [b.text.slice(0, mid), b.text.slice(mid)]) out += ev({ type: "content_block_delta", index: i, delta: { type: "text_delta", text: part } });
    } else if (b.type === "tool_use") {
      out += ev({ type: "content_block_start", index: i, content_block: { type: "tool_use", id: b.id, name: b.name, input: {} } });
      const json = JSON.stringify(b.input), mid = Math.ceil(json.length / 2);
      for (const part of [json.slice(0, mid), json.slice(mid)]) out += ev({ type: "content_block_delta", index: i, delta: { type: "input_json_delta", partial_json: part } });
    }
    out += ev({ type: "content_block_stop", index: i });
  });
  return out + ev({ type: "message_delta", delta: { stop_reason: a.stop ?? "end_turn" }, usage: { output_tokens: a.usage?.output_tokens ?? 50 } }) + ev({ type: "message_stop" });
};

/** What the Anthropic API rejects with a 400 in the messages array, or null when the request is valid. */
export function strictProblem(messages: { role: string; content: string | Block[] }[]): string | null {
  if (messages[0]?.role !== "user") return "messages: first message must use the \"user\" role";
  if (messages.at(-1)!.role !== "user") return "messages: the last message must be a user message";
  for (const [i, m] of messages.entries()) {
    if (i && messages[i - 1]!.role === m.role) return "messages: roles must alternate between \"user\" and \"assistant\"";
    if (!m.content.length) return "messages: all messages must have non-empty content";
    const blocks = typeof m.content === "string" ? [{ type: "text", text: m.content } as Block] : m.content;
    if (blocks.some((b) => b.type === "text" && !b.text.trim())) return "messages: text content blocks must be non-empty";
    const uses = messages[i - 1]?.role === "assistant" && typeof messages[i - 1]!.content !== "string" ? (messages[i - 1]!.content as Block[]).filter((b) => b.type === "tool_use") : [];
    const results = blocks.filter((b) => b.type === "tool_result");
    if (results.some((r) => r.type === "tool_result" && !uses.some((u) => u.type === "tool_use" && u.id === r.tool_use_id))) return "messages: tool_result without a tool_use in the previous message";
    if (uses.some((u) => u.type === "tool_use" && !results.some((r) => r.type === "tool_result" && r.tool_use_id === u.id))) return "messages: tool_use without a tool_result right after it";
    if (results.length && blocks.findIndex((b) => b.type !== "tool_result") >= 0 && blocks.findLastIndex((b) => b.type === "tool_result") > blocks.findIndex((b) => b.type !== "tool_result")) return "messages: tool_result blocks must come first";
  }
  return null;
}

/** Answers each call with the next script entry (the last one repeats). `stream: false` answers plain JSON like a proxy that cannot stream. */
export function fakeModel(script: Answer[], o: { stream?: boolean } = {}) {
  const seen: Seen[] = [];
  const fetch: FetchLike = async (_url, init) => {
    seen.push({ body: JSON.parse(String(init.body)), headers: init.headers as Record<string, string>, signal: init.signal });
    const bad = strictProblem(seen.at(-1)!.body.messages);
    if (bad) return Response.json({ type: "error", error: { type: "invalid_request_error", message: bad } }, { status: 400 });
    const a = script[Math.min(seen.length - 1, script.length - 1)]!;
    if (a.hang) return new Promise<Response>((_, rej) => init.signal?.addEventListener("abort", () => rej(new DOMException("aborted", "AbortError"))));
    if (a.status) return Response.json({ error: { message: "provider says no" } }, { status: a.status });
    if (o.stream === false) return Response.json({ content: a.content, stop_reason: a.stop ?? "end_turn", usage: a.usage ?? { input_tokens: 100, output_tokens: 50 } });
    return new Response(sse(a), { headers: { "content-type": "text/event-stream" } });
  };
  return { fetch, seen };
}

/** Reads a whole SSE response into `[event, data]` pairs and the number of ping comments. */
export async function readEvents(res: Response): Promise<{ events: [string, any][]; pings: number }> {
  const text = await res.text();
  const events: [string, any][] = [];
  for (const chunk of text.split("\n\n")) {
    const name = /^event: (.+)$/m.exec(chunk)?.[1], data = /^data: (.+)$/m.exec(chunk)?.[1];
    if (name && data) events.push([name, JSON.parse(data)]);
  }
  return { events, pings: text.split(": ping").length - 1 };
}
