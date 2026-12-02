/** "Test connection": one 1-token Messages call against the configured endpoint (official API or a proxy). */
import type { BuilderConfig } from "./builder.limits.ts";
import { modelHeaders, type FetchLike } from "./builder.service.ts";

const PING_TIMEOUT_MS = 15_000;
const ERROR_MAX = 200;

export interface PingResult { ok: boolean; status: number; message: string }

export async function pingModel(c: BuilderConfig, doFetch: FetchLike): Promise<PingResult> {
  try {
    const res = await doFetch(c.apiUrl, {
      method: "POST", headers: modelHeaders(c), signal: AbortSignal.timeout(PING_TIMEOUT_MS),
      body: JSON.stringify({ model: c.model, max_tokens: 1, messages: [{ role: "user", content: "ping" }] }),
    });
    if (res.ok) return { ok: true, status: res.status, message: `Connected: ${c.model} answered` };
    const j = (await res.json().catch(() => null)) as { error?: { message?: unknown } } | null;
    const why = typeof j?.error?.message === "string" ? `: ${j.error.message.slice(0, ERROR_MAX)}` : "";
    return { ok: false, status: res.status, message: `The AI endpoint answered ${res.status}${why}` };
  } catch (e) {
    return { ok: false, status: 0, message: `Could not reach the AI endpoint: ${(e as Error).message}` };
  }
}
