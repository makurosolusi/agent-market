/** Client of POST /v1/builder/chat: the request, the event stream (SSE, with a plain-JSON fallback) and a reader that can be aborted. */
import type { LintReport } from "./builder.client.ts";
import type { Bump } from "./builder.edit.ts";
import { emptyForm, findingsOf, type BotForm, type Finding } from "./builder.form.ts";

export const CHAT_PATH = "/v1/builder/chat";

/** One message of the model history the server returns in `done` and expects back (tool calls and their results included, opaque to the UI). */
export interface HistoryMessage { role: "user" | "assistant"; content: string | { type: string; [k: string]: unknown }[] }

export type AssistEvent =
  | { type: "text"; delta: string }
  | { type: "tool"; name: string; label: string }
  | { type: "draft"; form: BotForm; changed: string[]; summary: string; findings: Finding[] }
  | { type: "proposal"; form: BotForm; changed: string[]; summary: string; bump: Bump; changelog: string; findings: Finding[] }
  | { type: "ask"; id: string; question: string; choices: string[]; allowFree: boolean }
  | { type: "error"; code: string; message: string; retry: boolean }
  | { type: "done"; messages: HistoryMessage[]; turnsLeft: number | null }
  | { type: "declined"; message: string };

export interface ChatRequest { mode: "create" | "edit"; id?: string; form: BotForm; messages: HistoryMessage[] }

const str = (v: unknown, d = "") => (typeof v === "string" ? v : d);
const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
/** Findings as a list, or as the lint report the draft endpoint returns ({ issues, scan }). */
const findingList = (v: unknown): Finding[] =>
  !Array.isArray(v) && v && typeof v === "object" ? findingsOf(v as LintReport) : (Array.isArray(v) ? v : []).filter((f) => f && typeof f.message === "string").map((f) => ({ field: f.field ?? "other", blocking: f.blocking === true, message: f.message, ...(typeof f.line === "number" ? { line: f.line } : {}) }));
/** Server forms may omit fields; fill them from an empty form so the UI never meets `undefined`. */
const formOf = (v: unknown): BotForm => ({ ...emptyForm(), ...(v && typeof v === "object" ? v : {}) }) as BotForm;

/** A wire event (`type` + data) as a typed AssistEvent; null for unknown types, so a newer server never breaks an older page. */
export function toEvent(type: string, d: Record<string, unknown>): AssistEvent | null {
  switch (type) {
    case "text": return { type, delta: str(d.delta) };
    case "tool": return { type, name: str(d.name), label: str(d.label, str(d.name)) };
    case "draft": return { type, form: formOf(d.form), changed: strs(d.changed), summary: str(d.summary), findings: findingList(d.findings) };
    case "proposal": {
      const bump = d.bump === "major" || d.bump === "minor" ? d.bump : "patch";
      return { type, form: formOf(d.form), changed: strs(d.changed), summary: str(d.summary), bump, changelog: str(d.changelog), findings: findingList(d.findings) };
    }
    case "ask": return { type, id: str(d.id), question: str(d.question), choices: strs(d.choices).slice(0, 4), allowFree: d.allowFree !== false };
    case "error": return { type, code: str(d.code, "error"), message: str(d.message), retry: d.retry === true };
    case "done": return { type, messages: Array.isArray(d.messages) ? (d.messages as HistoryMessage[]) : [], turnsLeft: typeof d.turnsLeft === "number" ? d.turnsLeft : null };
    case "declined": return { type, message: str(d.message) };
    default: return null;
  }
}

/** Incremental SSE parser: feed text chunks, get one `emit(event, data)` per complete block; `: ping` comments are ignored. */
export function createSseParser(emit: (event: string, data: Record<string, unknown>) => void) {
  let buf = "";
  const block = (raw: string) => {
    let event = "";
    const data: string[] = [];
    for (const line of raw.split("\n")) {
      if (line.startsWith(":")) continue;
      const m = /^(\w+):? ?(.*)$/.exec(line);
      if (m?.[1] === "event") event = m[2]!;
      else if (m?.[1] === "data") data.push(m[2]!);
    }
    if (!data.length) return;
    let json: Record<string, unknown>;
    try { json = JSON.parse(data.join("\n")); } catch { return; } // a torn or foreign block: skip it, the stream goes on
    emit(event || str(json.type), json);
  };
  return {
    push(chunk: string) {
      buf += chunk.replace(/\r\n?/g, "\n");
      for (let i = buf.indexOf("\n\n"); i >= 0; i = buf.indexOf("\n\n")) { block(buf.slice(0, i)); buf = buf.slice(i + 2); }
    },
    end() { if (buf.trim()) block(buf); buf = ""; },
  };
}

/** Event for a failed HTTP answer; `retry` is true for a flaky server (5xx, 429) and false for a refusal. */
async function httpError(res: Response): Promise<AssistEvent> {
  const j = await res.json().catch(() => null);
  const code = str(j?.error?.code, res.status === 401 ? "unauthorized" : "http_error");
  return { type: "error", code, message: str(j?.error?.message, `The market answered ${res.status}.`), retry: res.status >= 500 || res.status === 429 };
}

/**
 * Sends one chat turn and reports every event to `onEvent`. Always ends with `done` or `error` unless `signal` aborted
 * (then nothing more is reported). Never throws: network and HTTP failures become `error` events.
 */
export async function streamChat(req: ChatRequest, onEvent: (e: AssistEvent) => void, signal?: AbortSignal): Promise<void> {
  let finished = false;
  const out = (e: AssistEvent | null) => { if (!e || signal?.aborted) return; if (e.type === "done" || e.type === "error") finished = true; onEvent(e); };
  const wire = (type: string, d: Record<string, unknown>) => out(toEvent(type, d));
  let res: Response;
  try {
    res = await fetch(CHAT_PATH, { method: "POST", headers: { "content-type": "application/json", accept: "text/event-stream, application/json" }, body: JSON.stringify(req), signal });
  } catch (cause) {
    if (signal?.aborted) return;
    return out({ type: "error", code: "network", message: (cause as Error).message, retry: true });
  }
  if (!res.ok) return out(await httpError(res));
  try {
    if ((res.headers.get("content-type") ?? "").includes("application/json")) {
      // The proxy did not stream: the whole turn arrives as one JSON list of events.
      const j = await res.json();
      for (const e of Array.isArray(j) ? j : (j?.events ?? [])) wire(str(e.event, str(e.type)), e.data ?? e);
    } else {
      const parser = createSseParser(wire);
      const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
      for (let r = await reader.read(); !r.done; r = await reader.read()) parser.push(r.value);
      parser.end();
    }
  } catch (cause) {
    if (signal?.aborted) return;
    return out({ type: "error", code: "interrupted", message: (cause as Error).message, retry: true });
  }
  if (!finished && !signal?.aborted) out({ type: "error", code: "interrupted", message: "The reply stopped before it finished.", retry: true });
}
