/** Builder caps and usage ledger (plan 7). All numbers are env-overridable. */
import type { Database } from "bun:sqlite";

export interface BuilderConfig {
  apiKey: string;
  model: string;
  apiUrl: string;
  /** How the key is sent: Anthropic's `x-api-key` header, or `Authorization: Bearer` (common for proxies). */
  authHeader: AuthHeader;
  userDailyDrafts: number;
  dailyUsdCap: number;
  maxOutputTokens: number;
  /** USD per million tokens. */
  priceInPerMtok: number;
  priceOutPerMtok: number;
}

// Model id and list prices checked 2026-12-02 against https://platform.claude.com/docs/en/about-claude/models/overview
// (Claude Sonnet 5.5: id `claude-sonnet-5-5`, $2 in / $10 out per MTok).
export const DEFAULT_MODEL = "claude-sonnet-5-5";
// Sonnet 5.5 drafts need ~2200 output tokens; 2000 cut the tool input off mid-way (missing prompt and tools).
export const DEFAULT_MAX_OUTPUT_TOKENS = 4000;
export const DEFAULT_BASE_URL = "https://api.anthropic.com";
export type AuthHeader = "x-api-key" | "bearer";

/** Messages endpoint under an Anthropic-compatible base URL (official API or a proxy). */
export const messagesUrl = (baseUrl: string): string => `${baseUrl.replace(/\/+$/, "")}/v1/messages`;
const num = (v: string | undefined, d: number): number => (v !== undefined && v !== "" && Number.isFinite(Number(v)) ? Number(v) : d);

/**
 * Reads builder settings (env or the settings store, see settingsStore.effectiveEnv); null when ANTHROPIC_API_KEY is unset
 * (the builder then answers 503, the manual editor still works). BUILDER_API_URL (full URL) wins over BUILDER_BASE_URL.
 */
export function loadBuilderConfig(env: Record<string, string | undefined>): BuilderConfig | null {
  if (!env.ANTHROPIC_API_KEY) return null;
  return {
    apiKey: env.ANTHROPIC_API_KEY,
    model: env.BUILDER_MODEL || DEFAULT_MODEL,
    apiUrl: env.BUILDER_API_URL || messagesUrl(env.BUILDER_BASE_URL || DEFAULT_BASE_URL),
    authHeader: env.BUILDER_AUTH_HEADER === "bearer" ? "bearer" : "x-api-key",
    userDailyDrafts: num(env.BUILDER_USER_DAILY_DRAFTS, 10),
    dailyUsdCap: num(env.BUILDER_DAILY_USD_CAP, 5),
    maxOutputTokens: num(env.BUILDER_MAX_OUTPUT_TOKENS, DEFAULT_MAX_OUTPUT_TOKENS),
    // ponytail: list prices are config, not fetched; keep them in sync with the model's price sheet.
    priceInPerMtok: num(env.BUILDER_PRICE_IN_PER_MTOK, 2),
    priceOutPerMtok: num(env.BUILDER_PRICE_OUT_PER_MTOK, 10),
  };
}

export const utcDay = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

export const costUsd = (c: BuilderConfig, inTok: number, outTok: number): number => (inTok * c.priceInPerMtok + outTok * c.priceOutPerMtok) / 1e6;

export type Reservation = { ok: true } | { ok: false; reason: "user" | "global" };

/** Atomically checks both caps and counts the draft up front, so concurrent calls cannot overshoot the per-user cap. */
export function reserveDraft(db: Database, c: BuilderConfig, userId: number, day: string): Reservation {
  return db.transaction((): Reservation => {
    const global = db.query("SELECT COALESCE(SUM(usd), 0) AS usd FROM builder_usage WHERE day = ?").get(day) as { usd: number };
    if (global.usd >= c.dailyUsdCap) return { ok: false, reason: "global" };
    const mine = db.query("SELECT drafts FROM builder_usage WHERE user_id = ? AND day = ?").get(userId, day) as { drafts: number } | null;
    if ((mine?.drafts ?? 0) >= c.userDailyDrafts) return { ok: false, reason: "user" };
    db.query(
      "INSERT INTO builder_usage (user_id, day, drafts) VALUES (?, ?, 1) ON CONFLICT (user_id, day) DO UPDATE SET drafts = drafts + 1",
    ).run(userId, day);
    return { ok: true };
  }).immediate();
}

/** Gives back a reservation when the model call failed (the author was not served, so it does not count). */
export function refundDraft(db: Database, userId: number, day: string): void {
  db.query("UPDATE builder_usage SET drafts = MAX(drafts - 1, 0) WHERE user_id = ? AND day = ?").run(userId, day);
}

/** Records tokens and cost of a finished call. */
export function recordUsage(db: Database, userId: number, day: string, inTok: number, outTok: number, usd: number): void {
  db.query("UPDATE builder_usage SET input_tokens = input_tokens + ?, output_tokens = output_tokens + ?, usd = usd + ? WHERE user_id = ? AND day = ?")
    .run(inTok, outTok, usd, userId, day);
}

/** Same as reserveDraft for one assistant message: the user cap is `userCap` (setting) on assistant_usage; the global USD cap is shared. */
export function reserveMessage(db: Database, c: BuilderConfig, userId: number, day: string, userCap: number): Reservation {
  return db.transaction((): Reservation => {
    const global = db.query("SELECT COALESCE(SUM(usd), 0) AS usd FROM builder_usage WHERE day = ?").get(day) as { usd: number };
    if (global.usd >= c.dailyUsdCap) return { ok: false, reason: "global" };
    if (messagesOn(db, userId, day) >= userCap) return { ok: false, reason: "user" };
    db.query("INSERT INTO assistant_usage (user_id, day, messages) VALUES (?, ?, 1) ON CONFLICT (user_id, day) DO UPDATE SET messages = messages + 1").run(userId, day);
    db.query("INSERT OR IGNORE INTO builder_usage (user_id, day) VALUES (?, ?)").run(userId, day); // row for recordUsage
    return { ok: true };
  }).immediate();
}

/** Gives back a message when nothing reached the person. */
export function refundMessage(db: Database, userId: number, day: string): void {
  db.query("UPDATE assistant_usage SET messages = MAX(messages - 1, 0) WHERE user_id = ? AND day = ?").run(userId, day);
}

/** Assistant messages the user has sent on `day`. */
export const messagesOn = (db: Database, userId: number, day: string): number =>
  (db.query("SELECT messages FROM assistant_usage WHERE user_id = ? AND day = ?").get(userId, day) as { messages: number } | null)?.messages ?? 0;
