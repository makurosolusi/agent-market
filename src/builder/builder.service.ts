/** Draft generation: Claude Messages API call (fetch injected for tests), normalisation, agent.md assembly, lint + scan. */
import { DEFAULT_BOT, botRef } from "../icons/icon.curated.ts";
import { KNOWN_TOOLS, NAME_MAX, lintAgent, type LintResult } from "../publish/agent.lint.ts";
import { scanAgent, type ScanResult } from "../publish/agent.scan.ts";
import { refusal } from "../publish/publish.service.ts";
import { CATEGORIES } from "../web/lib/categories.ts";
import { costUsd, type BuilderConfig } from "./builder.limits.ts";
import { DRAFT_SCHEMA, DRAFT_TOOL, SYSTEM_PROMPT, userTurn } from "./builder.prompt.ts";

// Latest Messages API version per https://platform.claude.com/docs/en/api/versioning (2026-10-21 drops temperature/top_p/top_k, which we never send).
const API_VERSION = "2026-10-21";
const STATUS_SECTION = "\n\n## Report\nFinish with a report. First line: `STATUS: DONE | PARTIAL | BLOCKED | FAILED: <one-sentence result>`, then what you changed or found, evidence, and risks.\n";
const DEFAULT_LICENSE = "MIT";

/** Anthropic Messages API headers; the key goes in `x-api-key` or, for proxies that want it, `Authorization: Bearer`. */
export const modelHeaders = (c: Pick<BuilderConfig, "apiKey" | "authHeader">): Record<string, string> => ({
  ...(c.authHeader === "bearer" ? { authorization: `Bearer ${c.apiKey}` } : { "x-api-key": c.apiKey }),
  "anthropic-version": API_VERSION, "content-type": "application/json",
});

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export interface Draft {
  name: string;
  description: string;
  prompt: string;
  tools: { name: string; reason: string }[];
  category: string;
  tags: string[];
  icon: { name: string; color: string };
  iconRef: string;
  agentMd: string;
}
export interface DraftResult { draft: Draft; lint: LintResult; scan: ScanResult; inputTokens: number; outputTokens: number; usd: number }

/** `reason` is safe to show the author (provider's own words, key redacted); `message` is for the server log. */
export class ModelError extends Error {
  /** Tokens the provider already billed when the call failed midway (max_tokens, broken stream); the caller still counts their cost. */
  usage?: { inputTokens: number; outputTokens: number };
  constructor(message: string, readonly reason = "", usage?: { inputTokens: number; outputTokens: number }) { super(message); this.usage = usage; }
}

const REASON_MAX = 200;

/** The provider's error text from a failed response ("error.message"), with the API key scrubbed and length capped. */
export async function providerReason(res: Response, key: string): Promise<string> {
  const j = (await res.json().catch(() => null)) as { error?: { message?: unknown } } | null;
  const m = typeof j?.error?.message === "string" ? j.error.message : "";
  return (key ? m.split(key).join("***") : m).slice(0, REASON_MAX).replace(/[.\s]+$/, "");
}

const s = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

/** Turns the model's tool input into a safe draft: unknown tools, categories and icons are dropped or defaulted, STATUS contract enforced. */
export function normaliseDraft(raw: Record<string, unknown>): Draft {
  const names = new Set<string>();
  const tools = (Array.isArray(raw.tools) ? raw.tools : []).flatMap((t: { name?: unknown; reason?: unknown }) => {
    const name = s(t?.name);
    if (!(KNOWN_TOOLS as readonly string[]).includes(name) || names.has(name)) return [];
    names.add(name);
    return [{ name, reason: s(t?.reason) }];
  });
  const name = s(raw.name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, NAME_MAX);
  const description = s(raw.description).replace(/\s+/g, " ");
  let prompt = s(raw.prompt);
  if (!/STATUS:/.test(prompt)) prompt += STATUS_SECTION;
  const ic = (raw.icon ?? {}) as { name?: unknown; color?: unknown };
  const ref = botRef(ic.name, ic.color) ?? botRef(DEFAULT_BOT.name, DEFAULT_BOT.color)!;
  const [iconName, iconColor] = ref.split(":") as [string, string];
  const category = (CATEGORIES as readonly string[]).includes(s(raw.category)) ? s(raw.category) : CATEGORIES[0];
  const tags = (Array.isArray(raw.tags) ? raw.tags : []).map(s).filter(Boolean).slice(0, 5);
  return { name, description, prompt, tools, category, tags, icon: { name: iconName, color: iconColor }, iconRef: ref, agentMd: buildAgentMd(name, description, tools.map((t) => t.name), prompt) };
}

/** agent.md for the given fields; the description is JSON-quoted so ":" or "#" cannot break the frontmatter. */
export function buildAgentMd(name: string, description: string, tools: string[], prompt: string): string {
  return `---\nname: ${name}\ndescription: ${JSON.stringify(description)}\ntools: ${tools.join(", ")}\n---\n${prompt}\n`;
}

/** Lint + scan result in the shape the API and the chat events send (`ok` = nothing blocks a publish). */
export const reportOf = (lint: LintResult, scan: ScanResult) =>
  ({ ok: !refusal(lint, scan), issues: lint.issues, scan, reviewReasons: lint.reviewReasons, quality: lint.quality });

/** Calls the model once and lints + scans the result. Throws ModelError when the API fails or returns no usable draft. */
export async function generateDraft(c: BuilderConfig, doFetch: FetchLike, goal: string, hints?: string): Promise<DraftResult> {
  // No forced tool_choice: Sonnet 5.5 and Opus 5.5 answer 400 "tool_choice: type tool and any are not supported for this model"
  // (verified against the owner's proxy 2026-12-02). With a single tool, "auto" plus the prompt's "Call submit_draft" is enough.
  const init: RequestInit = {
    method: "POST",
    headers: modelHeaders(c),
    body: JSON.stringify({
      model: c.model, max_tokens: c.maxOutputTokens, system: SYSTEM_PROMPT,
      tools: [{ name: DRAFT_TOOL, description: "Submit the drafted agent", input_schema: DRAFT_SCHEMA }],
      tool_choice: { type: "auto" },
      messages: [{ role: "user", content: userTurn(goal, hints) }],
    }),
  };
  let res: Response;
  try {
    // One retry: proxies sometimes drop an idle keep-alive socket ("The socket connection was closed unexpectedly").
    res = await doFetch(c.apiUrl, init).catch(() => doFetch(c.apiUrl, init));
  } catch (cause) {
    throw new ModelError(`model request failed: ${(cause as Error).message}`, "The AI provider could not be reached; try again in a moment");
  }
  if (!res.ok) {
    const why = await providerReason(res, c.apiKey);
    throw new ModelError(`model API answered ${res.status}${why ? `: ${why}` : ""}`, `The AI provider rejected the request (${res.status})${why ? `: ${why}` : ""}. An admin can pick another model in Admin → Settings`);
  }
  const j = (await res.json()) as { stop_reason?: string; content?: { type: string; input?: Record<string, unknown> }[]; usage?: { input_tokens?: number; output_tokens?: number } };
  if (j.stop_reason === "max_tokens") throw new ModelError("model output hit max_tokens", `The AI draft was cut off at ${c.maxOutputTokens} output tokens. An admin can raise "Max output tokens" in Admin → Settings`);
  const input = j.content?.find((b) => b.type === "tool_use")?.input;
  if (!input) throw new ModelError("model returned no draft", "The AI model answered without a draft; try again");
  const inputTokens = j.usage?.input_tokens ?? 0, outputTokens = j.usage?.output_tokens ?? 0;
  const draft = normaliseDraft(input);
  return {
    draft, lint: lintAgent(draft.agentMd, { license: DEFAULT_LICENSE, type: "worker" }), scan: scanAgent(draft.agentMd),
    inputTokens, outputTokens, usd: costUsd(c, inputTokens, outputTokens),
  };
}
