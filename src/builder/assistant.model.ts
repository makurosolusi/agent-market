/** One model call for the assistant: streams text deltas to `onText`, falls back to a plain JSON answer when the proxy does not stream. */
import type { BuilderConfig } from "./builder.limits.ts";
import { modelHeaders, ModelError, providerReason, type FetchLike } from "./builder.service.ts";
import type { Block, Msg } from "./assistant.history.ts";
import { describeFixes, noFixes, normaliseMessages } from "./assistant.normalise.ts";

export interface ModelAnswer {
  content: Block[];
  stopReason: string;
  inputTokens: number;
  outputTokens: number;
}
export interface ModelRequest { system: string; tools: readonly unknown[]; messages: Msg[] }

type Json = Record<string, any>;
const scrub = (c: Pick<BuilderConfig, "apiKey">, s: string): string => (c.apiKey ? s.split(c.apiKey).join("***") : s);

/** The provider refused our request itself (400, 413, 422): sending it again unchanged can never work. */
export class RequestRejectedError extends ModelError {}
/** The provider refused our credentials, quota or model (401/402/403/404): an admin problem, not something the author can fix. */
export class ModelConfigError extends ModelError {}
export const CONFIG_REASON = "The assistant isn't set up correctly. An admin needs to check the AI settings.";
const REJECTED_STATUS = [400, 413, 422];
const CONFIG_STATUS = [401, 402, 403, 404];
export const REJECTED_REASON = "The AI provider could not accept this conversation, and trying again will not help. Start a new chat to continue";

/** Empty text blocks (a streamed text that never got a delta) would make the next request a 400, so they never enter the answer. */
const nonEmpty = (b: Block): boolean => b.type !== "text" || b.text.trim() !== "";

function fromJson(j: Json): ModelAnswer {
  const content = (Array.isArray(j.content) ? j.content : []) as Json[];
  const blocks = content.flatMap((b): Block[] =>
    b.type === "text" && typeof b.text === "string" ? [{ type: "text", text: b.text }]
    : b.type === "tool_use" ? [{ type: "tool_use", id: String(b.id), name: String(b.name), input: b.input && typeof b.input === "object" ? b.input : {} }] : []);
  return { content: blocks.filter(nonEmpty), stopReason: String(j.stop_reason ?? ""), inputTokens: j.usage?.input_tokens ?? 0, outputTokens: j.usage?.output_tokens ?? 0 };
}

/** Assembles Anthropic SSE events (`data: {...}` lines) into one answer. */
async function fromStream(body: ReadableStream<Uint8Array>, onText: (d: string) => void): Promise<ModelAnswer> {
  const blocks: (Block | undefined)[] = [];
  const partial: string[] = [];
  const ans: ModelAnswer = { content: [], stopReason: "", inputTokens: 0, outputTokens: 0 };
  const handle = (e: Json) => {
    if (e.type === "message_start") ans.inputTokens = e.message?.usage?.input_tokens ?? 0;
    else if (e.type === "content_block_start") {
      const b = e.content_block ?? {};
      blocks[e.index] = b.type === "tool_use" ? { type: "tool_use", id: String(b.id), name: String(b.name), input: {} } : { type: "text", text: "" };
      partial[e.index] = "";
    } else if (e.type === "content_block_delta") {
      const blk = blocks[e.index];
      if (e.delta?.type === "text_delta" && blk?.type === "text") { blk.text += e.delta.text; onText(e.delta.text); }
      else if (e.delta?.type === "input_json_delta") partial[e.index] += e.delta.partial_json ?? "";
    } else if (e.type === "content_block_stop") {
      const blk = blocks[e.index];
      if (blk?.type === "tool_use" && partial[e.index]) {
        try { blk.input = JSON.parse(partial[e.index]!); } catch { blk.input = {}; } // cut-off JSON: the tool sees no fields and reports nothing changed
      }
    } else if (e.type === "message_delta") {
      ans.stopReason = e.delta?.stop_reason ?? ans.stopReason;
      ans.outputTokens = e.usage?.output_tokens ?? ans.outputTokens;
    } else if (e.type === "error") throw new ModelError(`model stream error: ${e.error?.type ?? "unknown"}`, "The AI provider stopped the answer; try again");
  };
  const reader = body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      for (let i = buf.indexOf("\n\n"); i >= 0; i = buf.indexOf("\n\n")) {
        const data = buf.slice(0, i).split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).join("");
        buf = buf.slice(i + 2);
        if (!data || data === "[DONE]") continue;
        let ev: Json;
        try { ev = JSON.parse(data); } catch { throw new ModelError("model stream sent invalid JSON", "The AI provider sent a broken answer; try again", { inputTokens: ans.inputTokens, outputTokens: ans.outputTokens }); }
        handle(ev);
      }
    }
  } catch (e) {
    if (e instanceof ModelError) e.usage ??= { inputTokens: ans.inputTokens, outputTokens: ans.outputTokens };
    throw e;
  }
  ans.content = blocks.filter((b): b is Block => !!b && nonEmpty(b));
  return ans;
}

/** A whole model call (connect, stream, read) may take this long before it is given up. */
export const MODEL_TIMEOUT_MS = 120_000;

/** One model call that gives up after `timeoutMs`; `signal` (the client leaving) still wins and rethrows as is. */
export async function callModel(c: BuilderConfig, doFetch: FetchLike, req: ModelRequest, signal: AbortSignal, onText: (d: string) => void, timeoutMs = MODEL_TIMEOUT_MS): Promise<ModelAnswer> {
  const limit = AbortSignal.timeout(timeoutMs);
  try {
    return await callOnce(c, doFetch, req, AbortSignal.any([signal, limit]), onText);
  } catch (e) {
    if (limit.aborted && !signal.aborted) throw new ModelError(`model call timed out after ${timeoutMs} ms`, "The AI provider took too long to answer; try again");
    throw e;
  }
}

/** tool_choice stays "auto": the owner's proxy rejects forced tools for these models (see builder.service.ts generateDraft). */
async function callOnce(c: BuilderConfig, doFetch: FetchLike, req: ModelRequest, signal: AbortSignal, onText: (d: string) => void): Promise<ModelAnswer> {
  const fixes = noFixes();
  const messages = normaliseMessages(req.messages, fixes);
  if (!messages.length) throw new RequestRejectedError("model request has no message left to send after normalising", REJECTED_REASON);
  const fixed = describeFixes(fixes);
  if (fixed) console.warn(`assistant: request normalised: ${fixed}`); // counts only, never message text
  const init: RequestInit = {
    method: "POST", headers: modelHeaders(c), signal,
    body: JSON.stringify({ model: c.model, max_tokens: c.maxOutputTokens, system: req.system, tools: req.tools, tool_choice: { type: "auto" }, messages, stream: true }),
  };
  let res: Response;
  try {
    // One retry: proxies sometimes drop an idle keep-alive socket.
    res = await doFetch(c.apiUrl, init).catch((e) => { if (signal.aborted) throw e; return doFetch(c.apiUrl, init); });
  } catch (cause) {
    if (signal.aborted) throw cause;
    throw new ModelError(scrub(c, `model request failed: ${(cause as Error).message}`), "The AI provider could not be reached; try again in a moment");
  }
  if (!res.ok) {
    const why = await providerReason(res, c.apiKey);
    const log = `model API answered ${res.status}${why ? `: ${why}` : ""}`;
    if (REJECTED_STATUS.includes(res.status)) throw new RequestRejectedError(log, REJECTED_REASON);
    if (CONFIG_STATUS.includes(res.status)) throw new ModelConfigError(log, CONFIG_REASON);
    throw new ModelError(`model API answered ${res.status}${why ? `: ${why}` : ""}`, `The AI provider rejected the request (${res.status})${why ? `: ${why}` : ""}`);
  }
  let ans: ModelAnswer;
  if (res.headers.get("content-type")?.includes("text/event-stream") && res.body) ans = await fromStream(res.body, onText);
  else {
    ans = fromJson((await res.json()) as Json);
    for (const b of ans.content) if (b.type === "text") onText(b.text);
  }
  if (ans.stopReason === "max_tokens") throw new ModelError("model output hit max_tokens", `The answer was cut off at ${c.maxOutputTokens} output tokens`, { inputTokens: ans.inputTokens, outputTokens: ans.outputTokens });
  return ans;
}
