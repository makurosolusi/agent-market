import { useState } from "react";
import { LogIn } from "lucide-react";
import { ErrorState } from "@/components/state.views.tsx";
import { getSetupStatus, localLogin } from "@/lib/setup.client.ts";
import { useAsync } from "@/lib/use.async.ts";

/** GitHub sign-in entry served by the market's auth routes (outside the SPA). */
const GITHUB_LOGIN_PATH = "/auth/github/login";
const input = "mt-1 block min-h-11 w-full rounded-md border border-input bg-background px-3 text-sm font-normal";

/** Sign-in: GitHub when configured, and the local admin's password form when one exists. */
export function LoginPage() {
  const status = useAsync(() => getSetupStatus(null), "login-status");
  const [err, setErr] = useState<Error | null>(null);
  if (status.state === "loading") return <div role="status" aria-label="Loading" className="h-32 animate-pulse rounded-xl border bg-muted" />;
  if (status.state === "error") return <ErrorState message={status.error.message} />;
  const s = status.data;
  return (
    <div className="max-w-sm space-y-6">
      <h1 className="text-2xl font-semibold">Sign in</h1>
      {s.githubSignIn
        ? <a href={GITHUB_LOGIN_PATH} className="inline-flex min-h-11 items-center gap-2 rounded-md border px-4 text-sm font-medium hover:bg-surface-hover"><LogIn aria-hidden className="size-4" />Sign in with GitHub</a>
        : <p className="text-sm text-muted-foreground">GitHub sign-in is not configured on this market. An admin can turn it on under Settings.</p>}
      {s.localSignIn && (
        <form className="space-y-3" aria-label="Admin sign-in" onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          setErr(null);
          localLogin(String(f.get("handle")), String(f.get("password"))).then(() => { location.href = "/#/"; location.reload(); }, (x: Error) => setErr(x));
        }}>
          <h2 className="font-semibold">Admin</h2>
          <label className="block text-sm font-medium">Handle<input name="handle" required autoComplete="username" className={input} /></label>
          <label className="block text-sm font-medium">Password<input name="password" type="password" required autoComplete="current-password" className={input} /></label>
          {err && <p role="alert" className="text-sm text-danger">{err.message}</p>}
          <button className="min-h-11 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground">Sign in</button>
        </form>
      )}
    </div>
  );
}
