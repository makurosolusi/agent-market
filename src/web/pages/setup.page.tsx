import { useState } from "react";
import { AiFields, Field, SiteFields } from "@/components/settings.fields.tsx";
import { GoogleStep } from "@/components/google.step.tsx";
import { ErrorState } from "@/components/state.views.tsx";
import { getSetupStatus, runSetup, type Settings, type SetupStatus } from "@/lib/setup.client.ts";
import { useAsync } from "@/lib/use.async.ts";

const STEPS = ["Site", "Google sign-in", "Signing key", "AI builder"] as const;
const GOOGLE_KEYS = ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"];
const AI_KEYS = ["ANTHROPIC_API_KEY", "BUILDER_BASE_URL", "BUILDER_AUTH_HEADER", "BUILDER_MODEL", "BUILDER_USER_DAILY_DRAFTS", "BUILDER_DAILY_USD_CAP", "BUILDER_MAX_OUTPUT_TOKENS", "BUILDER_PRICE_IN_PER_MTOK", "BUILDER_PRICE_OUT_PER_MTOK"];
const btn = "min-h-11 rounded-md px-4 text-sm font-medium disabled:opacity-50";

/** First-run wizard at /setup (outside the site shell): site, Google sign-in (or a local password admin), signing key, AI builder. Only works before the market is set up. */
export function SetupPage() {
  const token = new URLSearchParams(location.search).get("token");
  const status = useAsync(() => getSetupStatus(token), "setup-status");
  return (
    <main className="mx-auto max-w-2xl px-4 py-8">
      <h1 className="text-2xl font-semibold">Set up agent-market</h1>
      {status.state === "loading" && <div role="status" aria-label="Loading" className="mt-6 h-32 animate-pulse rounded-xl border bg-muted" />}
      {status.state === "error" && <div className="mt-6"><ErrorState message={status.error.message} /></div>}
      {status.state === "ready" && (status.data.setUp
        ? <p className="mt-6">This market is already set up. Admins change settings on the <a className="underline" href="/admin/settings">Settings</a> page.</p>
        : status.data.canSetUp
          ? <Wizard status={status.data} token={token} />
          : <p role="alert" className="mt-6">Setup only runs from the server itself (open <code>http://localhost:PORT/setup</code> there) or from the setup link printed in the server console, which carries a one-time token.</p>)}
    </main>
  );
}

export function Wizard({ status, token }: { status: SetupStatus; token: string | null }) {
  const [step, setStep] = useState(0);
  const [v, setV] = useState<Settings>({ MARKET_NAME: "Agent Market", PUBLIC_ORIGIN: typeof location === "undefined" ? "" : location.origin, BUILDER_AUTH_HEADER: "x-api-key" });
  const [admin, setAdmin] = useState({ handle: "admin", password: "" });
  const [useLocal, setUseLocal] = useState(false);
  const [skipAi, setSkipAi] = useState(false);
  const [claimed, setClaimed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const set = (k: string, value: string) => setV((o) => ({ ...o, [k]: value }));

  const finish = async () => {
    const drop = [...(skipAi ? AI_KEYS : []), ...(useLocal ? GOOGLE_KEYS : [])];
    setBusy(true);
    setErr(null);
    try {
      await runSetup(Object.fromEntries(Object.entries(v).filter(([k]) => !drop.includes(k))), useLocal ? admin : null, token);
      // Google: the server set the one-time claim cookie; the first Google sign-in from this browser becomes super admin.
      if (useLocal) location.href = "/";
      else setClaimed(true);
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };

  if (claimed) {
    return (
      <section className="mt-6 space-y-3" aria-label="Setup finished">
        <p>Setup is saved. Sign in with Google from this browser to become the super admin of this market.</p>
        <a href="/auth/google/login" className={`${btn} inline-flex items-center bg-primary text-primary-foreground`}>Sign in with Google to become super admin</a>
        <p className="text-sm text-muted-foreground">Lost this page or the browser? Restart the server: while there is no super admin it prints a fresh claim link in the console.</p>
      </section>
    );
  }

  return (
    <form className="mt-6 space-y-5" onSubmit={(e) => { e.preventDefault(); if (step < STEPS.length - 1) setStep(step + 1); else finish(); }}>
      <ol className="flex flex-wrap gap-2 text-sm" aria-label="Steps">
        {STEPS.map((s, i) => <li key={s} aria-current={i === step ? "step" : undefined} className={`rounded-md border px-3 py-1 ${i === step ? "bg-muted font-medium" : "text-muted-foreground"}`}>{i + 1}. {s}</li>)}
      </ol>

      {step === 0 && (
        <section className="space-y-4" aria-label={STEPS[0]}>
          <SiteFields v={v} set={set} />
        </section>
      )}

      {step === 1 && (
        <section className="space-y-4" aria-label={STEPS[1]}>
          <label className="inline-flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={useLocal} onChange={(e) => setUseLocal(e.target.checked)} />Use a local password instead (offline or localhost development)</label>
          {useLocal ? (
            <fieldset className="space-y-3 rounded-md border p-3">
              <legend className="px-1 text-sm font-medium">First admin (super admin)</legend>
              <Field k="handle" label="Admin handle" v={admin} set={(_, h) => setAdmin({ ...admin, handle: h })} />
              <Field k="password" label="Admin password (at least 10 characters)" type="password" v={admin} set={(_, pw) => setAdmin({ ...admin, password: pw })} />
            </fieldset>
          ) : <GoogleStep origin={v.PUBLIC_ORIGIN ?? ""} v={v} set={set} />}
        </section>
      )}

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
          {!skipAi && <AiFields v={v} set={set} token={token} />}
        </section>
      )}

      {err && <ErrorState message={err.message} />}
      <div className="flex flex-wrap gap-2">
        {step > 0 && <button type="button" className={`${btn} border`} onClick={() => setStep(step - 1)}>Back</button>}
        <button disabled={busy} className={`${btn} bg-primary text-primary-foreground`}>{step < STEPS.length - 1 ? "Next" : busy ? "Saving…" : "Finish setup"}</button>
      </div>
    </form>
  );
}
