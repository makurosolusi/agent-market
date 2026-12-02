import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { Field, type FieldsProps } from "@/components/settings.fields.tsx";

const CONSOLE_URL = "https://console.cloud.google.com/";
const link = "underline underline-offset-2";

/** Wizard step 2: create a Google OAuth web client and paste its id and secret (plan accounts-roles §2 click path). */
export function GoogleStep({ origin, ...p }: FieldsProps & { origin: string }) {
  const uri = `${origin.replace(/\/+$/, "")}/auth/google/callback`;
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
      <Field {...p} k="GOOGLE_CLIENT_ID" label="Client ID" placeholder="1234567890-abc.apps.googleusercontent.com" />
      <Field {...p} k="GOOGLE_CLIENT_SECRET" label="Client secret" type="password" />
    </div>
  );
}
