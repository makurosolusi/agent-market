import { useEffect, useState } from "react";
import { LogIn } from "lucide-react";
import { ErrorState } from "@/components/state.views.tsx";
import { getSetupStatus, localLogin } from "@/lib/setup.client.ts";
import { useAsync, type Async } from "@/lib/use.async.ts";
import { getMe, type Me } from "@/lib/account.client.ts";
import { navigate } from "@/lib/path.route.ts";
import { afterLogin } from "@/components/require.role.tsx";

/** GitHub sign-in entry served by the market's auth routes (outside the SPA). */
const GITHUB_LOGIN_PATH = "/auth/github/login";
const GOOGLE_LOGIN_PATH = "/auth/google/login";
const input = "mt-1 block min-h-11 w-full rounded-md border border-input bg-background px-3 text-sm font-normal";

/**
 * Sign-in: Google (when configured), local accounts (password form). The GitHub button only shows when the server runs with GITHUB_LOGIN=on.
 * Afterwards (and for an already signed-in visitor) goes to `next` when the role may open it, else the role's home.
 */
export function LoginPage({ me, next }: { me: Async<Me | null>; next: string | null }) {
  const status = useAsync(() => getSetupStatus(null), "login-status");
  const [err, setErr] = useState<Error | null>(null);
  const signedIn = me.state === "ready" ? me.data : null;
  useEffect(() => { if (signedIn) navigate(afterLogin(signedIn, next), true); }, [signedIn]);
  if (signedIn) return null;
  if (status.state === "loading") return <div role="status" aria-label="Loading" className="h-32 animate-pulse rounded-xl border bg-muted" />;
  if (status.state === "error") return <ErrorState message={status.error.message} />;
  const s = status.data;
  return (
    <div className="max-w-sm space-y-6">
      <h1 className="text-2xl font-semibold">Sign in</h1>
      {s.googleSignIn && <a href={next ? `${GOOGLE_LOGIN_PATH}?next=${encodeURIComponent(next)}` : GOOGLE_LOGIN_PATH} className="inline-flex min-h-11 items-center gap-2 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground"><LogIn aria-hidden className="size-4" />Sign in with Google</a>}
      {s.githubSignIn && <a href={GITHUB_LOGIN_PATH} className="inline-flex min-h-11 items-center gap-2 rounded-md border px-4 text-sm font-medium hover:bg-surface-hover"><LogIn aria-hidden className="size-4" />Sign in with GitHub</a>}
      {s.localSignIn && (
        <form className="space-y-3" aria-label="Sign in" onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          setErr(null);
          // Full load afterwards so the shell picks up the new session.
          localLogin(String(f.get("handle")), String(f.get("password"))).then(getMe).then((u) => location.assign(afterLogin(u, next)), (x: Error) => setErr(x));
        }}>
          <label className="block text-sm font-medium">Handle<input name="handle" required autoComplete="username" className={input} /></label>
          <label className="block text-sm font-medium">Password<input name="password" type="password" required autoComplete="current-password" className={input} /></label>
          {err && <p role="alert" className="text-sm text-danger">{err.message}</p>}
          <button className="min-h-11 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground">Sign in</button>
        </form>
      )}
    </div>
  );
}
