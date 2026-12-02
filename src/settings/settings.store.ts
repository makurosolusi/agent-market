/**
 * Runtime settings in the `settings` table, keyed by the env var that overrides them.
 * `effectiveEnv` merges both (a non-empty env var wins), so loadAuthConfig / loadBuilderConfig read one record.
 */
import type { Database } from "bun:sqlite";

/** Settings the wizard and the admin page may write. */
export const EDITABLE_KEYS = [
  "MARKET_NAME", "PUBLIC_ORIGIN", "GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET", "GITHUB_LOGIN",
  "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "LOCAL_LOGIN",
  "ANTHROPIC_API_KEY", "BUILDER_BASE_URL", "BUILDER_AUTH_HEADER", "BUILDER_MODEL",
  "BUILDER_USER_DAILY_DRAFTS", "BUILDER_DAILY_USD_CAP", "BUILDER_MAX_OUTPUT_TOKENS",
  "BUILDER_PRICE_IN_PER_MTOK", "BUILDER_PRICE_OUT_PER_MTOK",
] as const;
export type SettingKey = (typeof EDITABLE_KEYS)[number];

/** Never returned by any API; views only say whether they are set. */
export const SECRET_KEYS: readonly SettingKey[] = ["GITHUB_CLIENT_SECRET", "GOOGLE_CLIENT_SECRET", "ANTHROPIC_API_KEY"];

/** Internal keys (not editable through the settings API). */
export const SETUP_DONE = "SETUP_DONE";
export const LOCAL_ADMIN_USER_ID = "LOCAL_ADMIN_USER_ID";
export const LOCAL_ADMIN_PASSWORD_HASH = "LOCAL_ADMIN_PASSWORD_HASH";
/** "1" while the first GitHub sign-in should become admin (set by older wizard runs; the wizard now always creates a local admin). */
export const ADMIN_FIRST_GITHUB = "ADMIN_FIRST_GITHUB";
/** "<sha256 of the claim token>.<expires ms>" while the first Google sign-in may become super_admin (setup.claim.ts). */
export const SUPER_ADMIN_CLAIM = "SUPER_ADMIN_CLAIM";

type Env = Record<string, string | undefined>;

export const getSetting = (db: Database, key: string): string | null =>
  (db.query("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | null)?.value ?? null;

export function setSettings(db: Database, values: Record<string, string>): void {
  const q = db.query("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value");
  db.transaction(() => { for (const [k, v] of Object.entries(values)) q.run(k, v); })();
}

export const deleteSetting = (db: Database, key: string): void => { db.query("DELETE FROM settings WHERE key = ?").run(key); };

/** Stored settings overlaid by non-empty env vars. */
export function effectiveEnv(db: Database, env: Env): Env {
  const out: Env = { ...env };
  for (const k of EDITABLE_KEYS) if (!env[k]) out[k] = getSetting(db, k) ?? undefined;
  return out;
}

/** Set up = the wizard finished, or the deployment is configured by env (PUBLIC_ORIGIN), as before the wizard existed. */
/**
 * Password sign-in (break-glass fallback, plan accounts-roles §2). LOCAL_LOGIN "on"/"off" decides; unset means on only
 * when local password accounts exist, so fresh Google installs start without it and upgraded installs keep working.
 */
export function localLoginOn(db: Database, env: Env): boolean {
  const v = env.LOCAL_LOGIN || getSetting(db, "LOCAL_LOGIN");
  if (v) return v === "on";
  return getSetting(db, LOCAL_ADMIN_PASSWORD_HASH) !== null || db.query("SELECT 1 FROM local_passwords LIMIT 1").get() !== null;
}

/** Review before listing (flags API REQUIRE_REVIEW). Stored setting only, no env; unset = off, so every publish is listed at once. */
export const REQUIRE_REVIEW = "REQUIRE_REVIEW";
export const reviewRequired = (db: Database): boolean => getSetting(db, REQUIRE_REVIEW) === "on";

export const isSetUp = (db: Database, env: Env): boolean => getSetting(db, SETUP_DONE) === "1" || !!env.PUBLIC_ORIGIN;

export interface SettingsView {
  values: Partial<Record<SettingKey, string>>;
  /** Secret keys: true when a value is set (env or stored). */
  secrets: Partial<Record<SettingKey, boolean>>;
  /** Keys pinned by an env var; the stored value is ignored for these. */
  fromEnv: SettingKey[];
}

/** What the API may show: plain values, and only set/not set for secrets. */
export function settingsView(db: Database, env: Env): SettingsView {
  const eff = effectiveEnv(db, env);
  const view: SettingsView = { values: {}, secrets: {}, fromEnv: EDITABLE_KEYS.filter((k) => !!env[k]) };
  for (const k of EDITABLE_KEYS) {
    if (SECRET_KEYS.includes(k)) view.secrets[k] = !!eff[k];
    else if (eff[k]) view.values[k] = eff[k];
  }
  return view;
}
