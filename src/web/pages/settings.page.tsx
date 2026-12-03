import { useState } from "react";
import { AiFields, SIGN_IN_KEYS, SiteFields } from "@/components/settings.fields.tsx";
import { SignInFields } from "@/components/google.step.tsx";
import { AccountsPanel } from "@/components/accounts.panel.tsx";
import { ErrorState } from "@/components/state.views.tsx";
import { getSettings, originMismatch, saveSettings, type Settings, type SettingsView } from "@/lib/setup.client.ts";
import { useAsync } from "@/lib/use.async.ts";
import { MarketError } from "@/lib/market.client.ts";

/**
 * Admin-only: change the values set in the setup wizard. Secrets are write-only (empty field keeps the saved one).
 * Sign-in settings are read-only unless `canEditSignIn` (super admins).
 */
export function SettingsPage({ canEditSignIn = false }: { canEditSignIn?: boolean }) {
  const [n, setN] = useState(0);
  const loaded = useAsync(() => getSettings(), "settings", n);
  if (loaded.state === "loading") return <div role="status" aria-label="Loading" className="h-32 animate-pulse rounded-xl border bg-muted" />;
  if (loaded.state === "error") {
    const e = loaded.error;
    return e instanceof MarketError && (e.status === 401 || e.status === 403)
      ? <p>Settings are only available to admins. <a className="underline" href="/login">Sign in</a></p>
      : <ErrorState message={e.message} onRetry={() => setN((x) => x + 1)} />;
  }
  return <SettingsForm initial={loaded.data} canEditSignIn={canEditSignIn} />;
}

export function SettingsForm({ initial, canEditSignIn = false, current = globalThis.location?.origin }: { initial: SettingsView; canEditSignIn?: boolean; current?: string }) {
  const [view, setView] = useState(initial);
  const [v, setV] = useState<Settings>(initial.values);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const set = (k: string, value: string) => setV((o) => ({ ...o, [k]: value }));
  const save = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const next = await saveSettings(Object.fromEntries(Object.entries(v).filter(([k]) => !view.fromEnv.includes(k) && (canEditSignIn || !SIGN_IN_KEYS.includes(k)))));
      setView(next);
      setV(next.values);
      setMsg({ ok: true, text: "Saved. New settings apply right away." });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };
  const other = canEditSignIn && !view.fromEnv.includes("PUBLIC_ORIGIN") ? originMismatch(view.values.PUBLIC_ORIGIN, current) : null;
  const useCurrent = async () => {
    if (!other || !confirm(`Change the Public URL to ${other}? Google must have ${other}/api/auth/callback/google as a redirect URI, or sign-in will fail.`)) return;
    setBusy(true);
    setMsg(null);
    try {
      const next = await saveSettings({ PUBLIC_ORIGIN: other });
      setView(next);
      setV(next.values);
      setMsg({ ok: true, text: `Public URL is now ${other}.` });
    } catch (e) {
      setMsg({ ok: false, text: `Could not change the Public URL: ${(e as Error).message}` });
    } finally {
      setBusy(false);
    }
  };
  const section = "space-y-3 rounded-xl border p-4";
  return (
    <div className="space-y-6">
    <form className="max-w-2xl space-y-6" onSubmit={(e) => { e.preventDefault(); save(); }}>
      <h1 className="text-2xl font-semibold">Settings</h1>
      {other && (
        <div role="alert" className="space-y-2 rounded-xl border border-danger p-4 text-sm">
          <p>The Public URL is <b>{view.values.PUBLIC_ORIGIN}</b> but you are browsing from <b>{other}</b>. Google sign-in sends people to the Public URL, so sign-in started here fails with "OAuth state mismatch".</p>
          <button type="button" disabled={busy} onClick={useCurrent} className="min-h-11 rounded-md border px-4 font-medium disabled:opacity-50">Use {other}</button>
        </div>
      )}
      <section className={section} aria-label="Site"><h2 className="font-semibold">Site</h2><SiteFields v={v} set={set} view={view} /></section>
      <section className={section} aria-label="Sign-in"><h2 className="font-semibold">Sign-in</h2><SignInFields v={v} set={set} view={view} origin={view.values.PUBLIC_ORIGIN ?? globalThis.location?.origin ?? ""} canEdit={canEditSignIn} /></section>
      <section className={section} aria-label="AI builder"><h2 className="font-semibold">AI builder</h2><AiFields v={v} set={set} view={view} token={null} /></section>
      {msg && <p role={msg.ok ? "status" : "alert"} className={msg.ok ? "text-sm" : "text-sm text-danger"}>{msg.text}</p>}
      <button disabled={busy} className="min-h-11 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-50">{busy ? "Saving…" : "Save settings"}</button>
    </form>
    <AccountsPanel />
    </div>
  );
}
