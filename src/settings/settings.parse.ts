/** Validates a settings patch from the wizard or the admin page. Empty strings mean "keep the stored value". */
import { EDITABLE_KEYS, type SettingKey } from "./settings.store.ts";

const httpUrl = (v: string): URL | null => {
  try {
    const u = new URL(v);
    return u.protocol === "http:" || u.protocol === "https:" ? u : null;
  } catch {
    return null;
  }
};
const num = (v: string) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? v : null);
const token = (v: string) => (/^\S{1,500}$/.test(v) ? v : null);

/** Per key: the normalised value, or null when invalid. */
const RULES: Record<SettingKey, (v: string) => string | null> = {
  MARKET_NAME: (v) => (v.trim().length <= 80 ? v.trim() : null),
  PUBLIC_ORIGIN: (v) => httpUrl(v)?.origin ?? null,
  GITHUB_CLIENT_ID: (v) => (/^[\w.-]{1,100}$/.test(v) ? v : null),
  GITHUB_CLIENT_SECRET: token,
  GITHUB_LOGIN: (v) => (v === "on" ? v : null),
  GOOGLE_CLIENT_ID: (v) => (/^[\w.-]{1,200}$/.test(v) ? v : null),
  GOOGLE_CLIENT_SECRET: token,
  LOCAL_LOGIN: (v) => (v === "on" || v === "off" ? v : null),
  ANTHROPIC_API_KEY: token,
  BUILDER_BASE_URL: (v) => (httpUrl(v) ? v.replace(/\/+$/, "") : null),
  BUILDER_AUTH_HEADER: (v) => (v === "x-api-key" || v === "bearer" ? v : null),
  BUILDER_MODEL: (v) => (/^[\w.:/@-]{1,100}$/.test(v) ? v : null),
  BUILDER_USER_DAILY_DRAFTS: num,
  BUILDER_DAILY_USD_CAP: num,
  BUILDER_MAX_OUTPUT_TOKENS: num,
  BUILDER_PRICE_IN_PER_MTOK: num,
  BUILDER_PRICE_OUT_PER_MTOK: num,
};

export type ParsedSettings = { ok: true; values: Record<string, string> } | { ok: false; field: string; message: string };

/** `raw` is `{ ENV_NAME: string }`; unknown keys and invalid values are rejected naming the field. */
export function parseSettings(raw: unknown): ParsedSettings {
  if (raw === undefined) return { ok: true, values: {} };
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return { ok: false, field: "settings", message: "settings must be an object" };
  const values: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (!(EDITABLE_KEYS as readonly string[]).includes(k)) return { ok: false, field: k, message: `unknown setting ${k}` };
    if (typeof v !== "string") return { ok: false, field: k, message: `${k} must be a string` };
    if (v.trim() === "") continue;
    const norm = RULES[k as SettingKey](v.trim());
    if (norm === null || norm === "") return { ok: false, field: k, message: `${k} has an invalid value` };
    values[k] = norm;
  }
  return { ok: true, values };
}
