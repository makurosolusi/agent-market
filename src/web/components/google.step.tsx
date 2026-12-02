import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { Field, input, type FieldsProps } from "@/components/settings.fields.tsx";
import { createClaimLink } from "@/lib/setup.client.ts";

const CONSOLE_URL = "https://console.cloud.google.com/";
/** Same as GOOGLE_CALLBACK_PATH in src/auth/google.oidc.ts (server module, not bundled here; a test keeps them equal). */
export const GOOGLE_CALLBACK_PATH = "/api/auth/callback/google";
const link = "underline underline-offset-2";

/** The redirect URI to register (with Copy) and the Google Cloud Console click path (plan accounts-roles §2). Wizard step 1 and Settings › Sign-in. */
export function GoogleGuide({ origin }: { origin: string }) {
  const uri = `${origin.replace(/\/+$/, "")}${GOOGLE_CALLBACK_PATH}`;
  const [copied, setCopied] = useState<"idle" | "ok" | "failed">("idle");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(uri);
      setCopied("ok");
    } catch {
      setCopied("failed"); // clipboard blocked: the URI stays selectable on screen
    }
  };
  return (
    <div className="space-y-4">
      <p className="text-sm">People sign in with their Google account. Create a Google OAuth client once; this is the only manual step.</p>
      <div>
        <p className="text-sm font-medium" id="redirect-uri-label">Authorized redirect URI</p>
        <div className="mt-1 flex min-w-0 items-stretch gap-2">
          <code aria-labelledby="redirect-uri-label" className="min-w-0 flex-1 overflow-x-auto rounded-md bg-muted px-3 py-3 font-mono text-sm whitespace-nowrap select-all">{uri}</code>
          <button type="button" onClick={copy} className="inline-flex min-h-11 min-w-11 items-center justify-center gap-1 rounded-md border px-3 text-sm" aria-label="Copy redirect URI">
            {copied === "ok" ? <Check aria-hidden className="size-4" /> : <Copy aria-hidden className="size-4" />}{copied === "ok" ? "Copied" : "Copy"}
          </button>
        </div>
        <p aria-live="polite" className="mt-1 text-xs text-muted-foreground">{copied === "failed" ? "Copy was blocked by the browser; select the URI and copy it by hand." : ""}</p>
      </div>
      <ol className="list-decimal space-y-2 pl-5 text-sm">
        <li>Open <a className={link} href={CONSOLE_URL} target="_blank" rel="noreferrer">console.cloud.google.com</a> and create or select a project.</li>
        <li>Go to <b>Google Auth Platform</b>. On the first visit register the app: <b>Branding</b> (app name, support email, developer email), <b>Audience</b> = External, then <b>Create</b>.</li>
        <li><b>Audience</b> → <b>Publish app</b> (status “In production”). While it is in “Testing”, only listed test users can sign in. The scopes used (openid, email, profile) need no verification review.</li>
        <li><b>Clients</b> → <b>Create client</b> → Application type <b>Web application</b> → name it → <b>Authorized redirect URIs</b> → <b>Add URI</b>, paste the URI above → <b>Create</b>. Changes can take 5 minutes to a few hours to apply.</li>
        <li>Copy the <b>Client ID</b> and <b>Client secret</b> below. The secret is shown in full only once; download the JSON if you want a copy.</li>
      </ol>
    </div>
  );
}

/** Wizard step 1: the guide plus the client id and secret fields. */
export function GoogleStep({ origin, ...p }: FieldsProps & { origin: string }) {
  return (
    <div className="space-y-4">
      <GoogleGuide origin={origin} />
      <Field {...p} k="GOOGLE_CLIENT_ID" label="Client ID" placeholder="1234567890-abc.apps.googleusercontent.com" />
      <Field {...p} k="GOOGLE_CLIENT_SECRET" label="Client secret" type="password" />
    </div>
  );
}

/** Admin Settings › Sign-in: the Google guide and client fields, a test link, password sign-in on/off and (super admin) a one-time super-admin link. */
export function SignInFields({ origin, canEdit, ...p }: FieldsProps & { origin: string; canEdit: boolean }) {
  const ro = !canEdit;
  return (
    <div className="space-y-3">
      {ro && <p className="text-sm text-muted-foreground">Only super admins can change sign-in settings.</p>}
      <GoogleGuide origin={origin} />
      <Field {...p} k="GOOGLE_CLIENT_ID" label="Google client ID" readOnly={ro} />
      <Field {...p} k="GOOGLE_CLIENT_SECRET" label="Google client secret" type="password" readOnly={ro} />
      <label className="block text-sm font-medium">Password sign-in (break-glass)
        <select name="LOCAL_LOGIN" value={p.v.LOCAL_LOGIN ?? ""} disabled={ro || p.view?.fromEnv.includes("LOCAL_LOGIN")} onChange={(e) => p.set("LOCAL_LOGIN", e.target.value)} className={input}>
          <option value="">Default (on while local accounts exist)</option>
          <option value="on">On</option>
          <option value="off">Off</option>
        </select>
      </label>
      <a href="/auth/google/login?next=%2Fadmin%2Fsettings" className="inline-flex min-h-11 items-center rounded-md border px-4 text-sm font-medium">Test Google sign-in</a>
      <p className="text-xs text-muted-foreground">Save first. The test signs this browser in again with the Google account you pick and returns here.</p>
      {canEdit && <ClaimLink />}
    </div>
  );
}

/** Super admin: a one-time link that makes another Google account super admin (24 h, works once, replaces an older link). */
function ClaimLink() {
  const [link, setLink] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const make = async () => {
    setErr(null);
    try { setLink((await createClaimLink()).url); } catch (e) { setErr((e as Error).message); }
  };
  return (
    <div className="space-y-2 rounded-md border p-3">
      <p className="text-sm font-medium">Add another super admin</p>
      <p className="text-xs text-muted-foreground">Send this link to the person; the Google account that signs in with it becomes super admin. It works once and expires in 24 hours.</p>
      <button type="button" onClick={make} className="min-h-11 rounded-md border px-4 text-sm font-medium">Create one-time super admin link</button>
      {link && <code aria-label="Super admin link" className="block overflow-x-auto rounded-md bg-muted px-3 py-2 font-mono text-xs whitespace-nowrap select-all">{link}</code>}
      {err && <p role="alert" className="text-sm text-danger">{err}</p>}
    </div>
  );
}
