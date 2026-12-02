import { useState } from "react";
import { testAi, type PingResult, type Settings, type SettingsView } from "@/lib/setup.client.ts";

const input = "mt-1 block min-h-11 w-full rounded-md border border-input bg-background px-3 text-sm font-normal disabled:opacity-60";
/** Defaults the server applies when a field is left empty (src/builder/builder.limits.ts). */
const DEFAULT_BASE_URL = "https://api.anthropic.com";
const DEFAULT_MODEL = "claude-sonnet-5-5";

export interface FieldsProps {
  v: Settings;
  set: (k: string, value: string) => void;
  /** Saved state (admin page): secrets show "set", env-pinned keys are read-only. Omitted in the wizard. */
  view?: SettingsView;
}

/** One setting input, keyed by its env var name. Secrets are write-only: the saved value is never shown. */
export function Field({ k, label, hint, type = "text", placeholder, v, set, view, readOnly }: FieldsProps & { k: string; label: string; hint?: string; type?: string; placeholder?: string; readOnly?: boolean }) {
  const pinned = view?.fromEnv.includes(k) || readOnly;
  const secretSet = view?.secrets[k];
  return (
    <label className="block text-sm font-medium">{label}
      <input name={k} type={type} value={v[k] ?? ""} disabled={pinned} onChange={(e) => set(k, e.target.value)} autoComplete={type === "password" ? "new-password" : "off"}
        placeholder={secretSet ? "Saved; leave empty to keep" : placeholder} className={input} />
      {view?.fromEnv.includes(k) && <span className="mt-1 block text-xs text-muted-foreground">Set by the {k} environment variable, which overrides this field.</span>}
      {hint && <span className="mt-1 block text-xs font-normal text-muted-foreground">{hint}</span>}
    </label>
  );
}

export function SiteFields(p: FieldsProps) {
  return (
    <div className="space-y-3">
      <Field {...p} k="MARKET_NAME" label="Site name" placeholder="Agent Market" />
      <Field {...p} k="PUBLIC_ORIGIN" label="Public URL" type="url" placeholder="https://market.example.com" hint="Where people reach this market. Used for sign-in redirects and the CSRF check." />
    </div>
  );
}

/** AI builder: any Anthropic-compatible endpoint (official API or a proxy), key, model, header style, caps, and a Test connection button. */
export function AiFields({ token, ...p }: FieldsProps & { token: string | null }) {
  const [ping, setPing] = useState<PingResult | null>(null);
  const [busy, setBusy] = useState(false);
  const pinned = (k: string) => p.view?.fromEnv.includes(k);
  const run = async () => {
    setBusy(true);
    setPing(null);
    const pick = Object.fromEntries(["ANTHROPIC_API_KEY", "BUILDER_BASE_URL", "BUILDER_AUTH_HEADER", "BUILDER_MODEL"].filter((k) => !pinned(k)).map((k) => [k, p.v[k] ?? ""]));
    try { setPing(await testAi(pick, token)); } catch (e) { setPing({ ok: false, status: 0, message: (e as Error).message }); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-3">
      <Field {...p} k="BUILDER_BASE_URL" label="API base URL" type="url" placeholder={DEFAULT_BASE_URL} hint="Anthropic API or any compatible proxy; requests go to <base URL>/v1/messages." />
      <Field {...p} k="ANTHROPIC_API_KEY" label="API key" type="password" />
      <label className="block text-sm font-medium">Send the key as
        <select name="BUILDER_AUTH_HEADER" value={p.v.BUILDER_AUTH_HEADER ?? "x-api-key"} disabled={pinned("BUILDER_AUTH_HEADER")} onChange={(e) => p.set("BUILDER_AUTH_HEADER", e.target.value)} className={input}>
          <option value="x-api-key">x-api-key header (Anthropic API)</option>
          <option value="bearer">Authorization: Bearer (many proxies)</option>
        </select>
      </label>
      <Field {...p} k="BUILDER_MODEL" label="Model" placeholder={DEFAULT_MODEL} />
      <details className="rounded-md border p-3">
        <summary className="min-h-11 cursor-pointer content-center text-sm font-medium">Limits and prices</summary>
        <div className="mt-2 grid gap-3 sm:grid-cols-2">
          <Field {...p} k="BUILDER_USER_DAILY_DRAFTS" label="Drafts per user per day" type="number" placeholder="10" />
          <Field {...p} k="BUILDER_DAILY_USD_CAP" label="Daily budget (USD)" type="number" placeholder="5" />
          <Field {...p} k="BUILDER_MAX_OUTPUT_TOKENS" label="Max output tokens" type="number" placeholder="2000" />
          <Field {...p} k="BUILDER_PRICE_IN_PER_MTOK" label="Input price (USD / MTok)" type="number" placeholder="2" />
          <Field {...p} k="BUILDER_PRICE_OUT_PER_MTOK" label="Output price (USD / MTok)" type="number" placeholder="10" />
        </div>
      </details>
      <button type="button" onClick={run} disabled={busy} className="min-h-11 rounded-md border px-4 text-sm font-medium disabled:opacity-50">{busy ? "Testing…" : "Test connection"}</button>
      {ping && <p role="status" className={`text-sm ${ping.ok ? "" : "text-danger"}`}>{ping.message}</p>}
    </div>
  );
}

export function GithubFields({ origin, ...p }: FieldsProps & { origin: string }) {
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">Create an OAuth app on GitHub with the callback URL <code className="break-all">{origin.replace(/\/+$/, "")}/auth/github/callback</code>.</p>
      <Field {...p} k="GITHUB_CLIENT_ID" label="Client ID" />
      <Field {...p} k="GITHUB_CLIENT_SECRET" label="Client secret" type="password" />
    </div>
  );
}

/** Settings keys of the sign-in section: only super admins change them (admins see them read-only). */
export const SIGN_IN_KEYS = ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "LOCAL_LOGIN"];

/** Admin Settings › Sign-in: Google client id/secret with the redirect URI to register, and password sign-in on/off. */
export function SignInFields({ origin, canEdit, ...p }: FieldsProps & { origin: string; canEdit: boolean }) {
  const ro = !canEdit;
  return (
    <div className="space-y-3">
      {ro && <p className="text-sm text-muted-foreground">Only super admins can change sign-in settings.</p>}
      <p className="text-sm">Google redirect URI: <code className="break-all">{origin.replace(/\/+$/, "")}/auth/google/callback</code></p>
      <Field {...p} k="GOOGLE_CLIENT_ID" label="Google client ID" readOnly={ro} />
      <Field {...p} k="GOOGLE_CLIENT_SECRET" label="Google client secret" type="password" readOnly={ro} />
      <label className="block text-sm font-medium">Password sign-in (break-glass)
        <select name="LOCAL_LOGIN" value={p.v.LOCAL_LOGIN ?? ""} disabled={ro || p.view?.fromEnv.includes("LOCAL_LOGIN")} onChange={(e) => p.set("LOCAL_LOGIN", e.target.value)} className={input}>
          <option value="">Default (on while local accounts exist)</option>
          <option value="on">On</option>
          <option value="off">Off</option>
        </select>
      </label>
    </div>
  );
}
