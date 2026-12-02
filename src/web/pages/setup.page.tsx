import { useState } from "react";
import { AiFields, Field, SiteFields } from "@/components/settings.fields.tsx";
import { GoogleStep } from "@/components/google.step.tsx";
import { ErrorState } from "@/components/state.views.tsx";
import { getMe } from "@/lib/account.client.ts";
import { getSettings, getSetupStatus, runSetup, saveSettings, type Settings, type SettingsView, type SetupStatus } from "@/lib/setup.client.ts";
import { useAsync } from "@/lib/use.async.ts";

const STEPS = ["Google sign-in", "Site", "Signing key", "AI builder"] as const;
const GOOGLE_KEYS = ["PUBLIC_ORIGIN", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"];
const SITE_KEYS = ["MARKET_NAME", "PUBLIC_ORIGIN"];
const AI_KEYS = ["ANTHROPIC_API_KEY", "BUILDER_BASE_URL", "BUILDER_AUTH_HEADER", "BUILDER_MODEL", "BUILDER_USER_DAILY_DRAFTS", "BUILDER_DAILY_USD_CAP", "BUILDER_MAX_OUTPUT_TOKENS", "BUILDER_PRICE_IN_PER_MTOK", "BUILDER_PRICE_OUT_PER_MTOK"];
/** After the claim sign-in the server sends a super admin back here to finish the wizard (src/auth/auth.signin.ts landing). */
export const SIGN_IN_HREF = `/auth/google/login?next=${encodeURIComponent("/setup")}`;
const btn = "min-h-11 rounded-md px-4 text-sm font-medium disabled:opacity-50";
const pick = (v: Settings, keys: string[]) => Object.fromEntries(Object.entries(v).filter(([k]) => keys.includes(k)));

/**
 * First-run wizard at /setup (outside the site shell). Step 1 is Google sign-in (localhost or the console token only);
 * the Google account that signs in becomes super admin, and the remaining steps run signed in as that super admin.
 */
export function SetupPage() {
  const token = new URLSearchParams(location.search).get("token");
  const status = useAsync(() => getSetupStatus(token), "setup-status");
  return (
    <main className="mx-auto max-w-2xl px-4 py-8">
      <h1 className="text-2xl font-semibold">Set up agent-market</h1>
      {status.state === "loading" && <Loading />}
      {status.state === "error" && <div className="mt-6"><ErrorState message={status.error.message} /></div>}
      {status.state === "ready" && (status.data.setUp
        ? <Continue status={status.data} />
        : status.data.canSetUp
          ? <GoogleFirst token={token} />
          : <p role="alert" className="mt-6">Setup only runs from the server itself (open <code>http://localhost:PORT/setup</code> there) or from the setup link printed in the server console, which carries a one-time token.</p>)}
    </main>
  );
}

const Loading = () => <div role="status" aria-label="Loading" className="mt-6 h-32 animate-pulse rounded-xl border bg-muted" />;

function Steps({ step }: { step: number }) {
  return (
    <ol className="flex flex-wrap gap-2 text-sm" aria-label="Steps">
      {STEPS.map((s, i) => <li key={s} aria-current={i === step ? "step" : undefined} className={`rounded-md border px-3 py-1 ${i === step ? "bg-muted font-medium" : "text-muted-foreground"}`}>{i + 1}. {s}{i < step ? " ✓" : ""}</li>)}
    </ol>
  );
}

/** Step 1: register the Google client, save it (sets the one-time claim cookie), then sign in with Google. */
export function GoogleFirst({ token }: { token: string | null }) {
  const [v, setV] = useState<Settings>({ PUBLIC_ORIGIN: typeof location === "undefined" ? "" : location.origin });
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const set = (k: string, value: string) => { setV((o) => ({ ...o, [k]: value })); setSaved(false); };
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      await runSetup(pick(v, GOOGLE_KEYS), token);
      setSaved(true);
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="mt-6 space-y-5" onSubmit={(e) => { e.preventDefault(); save(); }}>
      <Steps step={0} />
      <section className="space-y-4" aria-label={STEPS[0]}>
        <p className="text-sm">This market signs people in with Google. The Google account that signs in at the end of this step becomes the <b>super admin</b>; the rest of setup continues signed in as that account.</p>
        <Field k="PUBLIC_ORIGIN" label="This market's URL" type="url" v={v} set={set} placeholder="https://market.example.com" hint="Where people reach this market; the redirect URI below is built from it." />
        <GoogleStep origin={v.PUBLIC_ORIGIN ?? ""} v={v} set={set} />
      </section>
      {err && <ErrorState message={err.message} />}
      <button disabled={busy} className={`${btn} border`}>{busy ? "Saving…" : saved ? "Saved" : "Save"}</button>
      {saved && (
        <div className="space-y-2 rounded-xl border p-4">
          <a href={SIGN_IN_HREF} className="flex min-h-14 w-full items-center justify-center rounded-md bg-primary px-6 text-base font-semibold text-primary-foreground">Sign in with Google</a>
          <p className="text-sm text-muted-foreground">Use the Google account that should run this market. Sign-in fails? Check the redirect URI and client in Google Cloud, change the fields above, Save again and retry.</p>
        </div>
      )}
    </form>
  );
}

/** Set up: a signed-in super admin finishes the wizard; anyone else is pointed to Settings. */
function Continue({ status }: { status: SetupStatus }) {
  const loaded = useAsync(async () => ((await getMe())?.role === "super_admin" ? getSettings() : null), "setup-continue");
  if (loaded.state === "loading") return <Loading />;
  if (loaded.state === "ready" && loaded.data) return <FinishWizard status={status} initial={loaded.data} />;
  return <p className="mt-6">This market is already set up. Admins change settings on the <a className="underline" href="/admin/settings">Settings</a> page.</p>;
}

/** Steps 2-4, saved as the signed-in super admin through the admin settings API. */
export function FinishWizard({ status, initial }: { status: SetupStatus; initial: SettingsView }) {
  const [step, setStep] = useState(1);
  const [v, setV] = useState<Settings>({ MARKET_NAME: "Agent Market", BUILDER_AUTH_HEADER: "x-api-key", ...initial.values });
  const [skipAi, setSkipAi] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const set = (k: string, value: string) => setV((o) => ({ ...o, [k]: value }));
  const last = STEPS.length - 1;

  const finish = async () => {
    setBusy(true);
    setErr(null);
    try {
      const keys = [...SITE_KEYS, ...(skipAi ? [] : AI_KEYS)].filter((k) => !initial.fromEnv.includes(k));
      await saveSettings(pick(v, keys));
      location.href = "/admin";
    } catch (e) {
      setErr(e as Error);
      setBusy(false);
    }
  };

  return (
    <form className="mt-6 space-y-5" onSubmit={(e) => { e.preventDefault(); if (step < last) setStep(step + 1); else finish(); }}>
      <Steps step={step} />
      <p className="text-sm text-muted-foreground">Signed in as super admin. Finish the remaining steps; you can change all of this later under Settings.</p>

      {step === 1 && <section className="space-y-4" aria-label={STEPS[1]}><SiteFields v={v} set={set} view={initial} /></section>}

      {step === 2 && (
        <section className="space-y-2" aria-label={STEPS[2]}>
          <p className="text-sm">A signing key was generated for this market and stored next to its database (owner-only file). Every published version is signed with it; clients pin this key.</p>
          <dl className="grid gap-1 text-sm">
            <dt className="font-medium">Key id</dt><dd className="font-mono">{status.signingKey.keyId}</dd>
            <dt className="font-medium">Fingerprint</dt><dd className="font-mono">{status.signingKey.fingerprint}</dd>
            <dt className="font-medium">Public key</dt><dd className="font-mono break-all">{status.signingKey.publicKey}</dd>
          </dl>
        </section>
      )}

      {step === 3 && (
        <section className="space-y-3" aria-label={STEPS[3]}>
          <label className="inline-flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={skipAi} onChange={(e) => setSkipAi(e.target.checked)} />Skip; the AI builder stays off (the manual editor still works)</label>
          {!skipAi && <AiFields v={v} set={set} view={initial} token={null} />}
        </section>
      )}

      {err && <ErrorState message={err.message} />}
      <div className="flex flex-wrap gap-2">
        {step > 1 && <button type="button" className={`${btn} border`} onClick={() => setStep(step - 1)}>Back</button>}
        <button disabled={busy} className={`${btn} bg-primary text-primary-foreground`}>{step < last ? "Next" : busy ? "Saving…" : "Finish setup"}</button>
      </div>
    </form>
  );
}
