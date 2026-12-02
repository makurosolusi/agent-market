/** Draft generation: Claude Messages API call (fetch injected for tests), normalisation, agent.md assembly, lint + scan. */
import { DEFAULT_ICON, curatedRef } from "../icons/icon.curated.ts";
import { KNOWN_TOOLS, NAME_MAX, lintAgent, type LintResult } from "../publish/agent.lint.ts";
import { scanAgent, type ScanResult } from "../publish/agent.scan.ts";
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

export class ModelError extends Error {}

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
  const ref = curatedRef(ic.name, ic.color) ?? curatedRef(DEFAULT_ICON.name, DEFAULT_ICON.color)!;
  const [iconName, iconColor] = ref.split(":") as [string, string];
  const category = (CATEGORIES as readonly string[]).includes(s(raw.category)) ? s(raw.category) : CATEGORIES[0];
  const tags = (Array.isArray(raw.tags) ? raw.tags : []).map(s).filter(Boolean).slice(0, 5);
  return { name, description, prompt, tools, category, tags, icon: { name: iconName, color: iconColor }, iconRef: ref, agentMd: buildAgentMd(name, description, tools.map((t) => t.name), prompt) };
}

/** agent.md for the given fields; the description is JSON-quoted so ":" or "#" cannot break the frontmatter. */
export function buildAgentMd(name: string, description: string, tools: string[], prompt: string): string {
  return `---\nname: ${name}\ndescription: ${JSON.stringify(description)}\ntools: ${tools.join(", ")}\n---\n${prompt}\n`;
}

/** Calls the model once and lints + scans the result. Throws ModelError when the API fails or returns no usable draft. */
export async function generateDraft(c: BuilderConfig, doFetch: FetchLike, goal: string, hints?: string): Promise<DraftResult> {
  let res: Response;
  try {
    res = await doFetch(c.apiUrl, {
      method: "POST",
      headers: modelHeaders(c),
      body: JSON.stringify({
        model: c.model, max_tokens: c.maxOutputTokens, system: SYSTEM_PROMPT,
        tools: [{ name: DRAFT_TOOL, description: "Submit the drafted agent", input_schema: DRAFT_SCHEMA }],
        tool_choice: { type: "tool", name: DRAFT_TOOL },
        messages: [{ role: "user", content: userTurn(goal, hints) }],
      }),
    });
  } catch (cause) {
    throw new ModelError(`model request failed: ${(cause as Error).message}`);
  }
  if (!res.ok) throw new ModelError(`model API answered ${res.status}`);
  const j = (await res.json()) as { content?: { type: string; input?: Record<string, unknown> }[]; usage?: { input_tokens?: number; output_tokens?: number } };
  const input = j.content?.find((b) => b.type === "tool_use")?.input;
  if (!input) throw new ModelError("model returned no draft");
  const inputTokens = j.usage?.input_tokens ?? 0, outputTokens = j.usage?.output_tokens ?? 0;
  const draft = normaliseDraft(input);
  return {
    draft, lint: lintAgent(draft.agentMd, { license: DEFAULT_LICENSE, type: "worker" }), scan: scanAgent(draft.agentMd),
    inputTokens, outputTokens, usd: costUsd(c, inputTokens, outputTokens),
  };
}
