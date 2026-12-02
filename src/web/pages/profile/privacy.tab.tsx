import { useState } from "react";
import type { Me } from "@/lib/account.client.ts";
import { deleteAccount, GOOGLE_CONNECT_HREF, patchMe, signOutEverywhere } from "./profile.client.ts";

const BTN = "inline-flex min-h-11 items-center rounded-md border px-4 text-sm font-medium";

/** Privacy switch, Connect Google, sign out everywhere and Delete account (typed-handle confirmation). */
export function PrivacyTab({ me, onChange }: { me: Me; onChange: (m: Me) => void }) {
  const [err, setErr] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [typed, setTyped] = useState("");
  const fail = (e: Error) => setErr(e.message);
  return (
    <div className="max-w-xl space-y-8">
      {err && <p role="alert" className="rounded-md bg-danger-bg p-3 text-sm text-danger">{err}</p>}
      <section aria-labelledby="priv-h" className="space-y-2">
        <h2 id="priv-h" className="font-semibold">Privacy</h2>
        <label className="flex min-h-11 items-start gap-3 text-sm">
          <input type="checkbox" checked={!!me.showHiresPublic} className="mt-1 size-5"
            onChange={(e) => { setErr(null); patchMe({ showHiresPublic: e.target.checked }).then((m) => onChange(m!), fail); }} />
          <span>Show my hires publicly<span className="block text-muted-foreground">Your handle appears in the "hired by" list of the bots you hire. Off by default.</span></span>
        </label>
      </section>
      <section aria-labelledby="sec-h" className="space-y-3">
        <h2 id="sec-h" className="font-semibold">Security</h2>
        <p className="text-sm text-muted-foreground">{me.email ? "Google is connected." : "This account is not linked to Google."}</p>
        {!me.email && <a href={GOOGLE_CONNECT_HREF} className={BTN}>Connect Google</a>}
        <div>
          <button type="button" className={BTN} onClick={() => { setErr(null); signOutEverywhere().then(() => location.assign("/login"), fail); }}>Sign out everywhere</button>
          <p className="mt-1 text-xs text-muted-foreground">Ends every session on every device, including this one. API tokens keep working until you revoke them.</p>
        </div>
      </section>
      <section aria-labelledby="del-h" className="space-y-3 rounded-xl border border-danger p-4">
        <h2 id="del-h" className="font-semibold text-danger">Delete account</h2>
        <p className="text-sm">Your reviews and comments become anonymous, your hires and tokens are removed and your bots are unlisted. This cannot be undone.</p>
        {!deleting ? <button type="button" className={`${BTN} border-danger text-danger`} onClick={() => setDeleting(true)}>Delete my account…</button> : (
          <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); setErr(null); deleteAccount().then(() => location.assign("/"), (x: Error) => { fail(x); setDeleting(false); setTyped(""); }); }}>
            <label className="block text-sm font-medium">Type <code className="font-mono">{me.handle}</code> to confirm
              <input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" className="mt-1 block min-h-11 w-full rounded-md border border-input bg-background px-3" />
            </label>
            <div className="flex gap-2">
              <button type="submit" disabled={typed !== me.handle} className="min-h-11 rounded-md bg-danger px-4 text-sm font-medium text-background disabled:opacity-50">Delete account</button>
              <button type="button" className="min-h-11 px-4 text-sm" onClick={() => { setDeleting(false); setTyped(""); }}>Cancel</button>
            </div>
          </form>
        )}
      </section>
    </div>
  );
}
