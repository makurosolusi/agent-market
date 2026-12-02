import { LogIn } from "lucide-react";
import { hashHref } from "@/lib/hash.route.ts";
import { useMe } from "@/lib/use.me.ts";
import { isModerator } from "@/lib/account.client.ts";
import { ThemeToggle } from "@/components/theme.toggle.tsx";

/** Sign-in page: the local password form (GitHub only with GITHUB_LOGIN=on). */
export const LOGIN_PATH = "#/login";

/** Top bar: brand, search (submits to Browse), About, "Sign in", Settings (admins), theme toggle. Wraps to two rows at phone width. */
export function AppHeader({ q }: { q: string }) {
  const me = useMe();
  const user = me.state === "ready" ? me.data : null;
  const link = "inline-flex min-h-11 items-center rounded-md px-3 text-sm hover:bg-surface-hover";
  return (
    <header className="border-b bg-card">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2">
        <a href="#/" className="inline-flex min-h-11 items-center text-lg font-semibold">agent-market</a>
        <form
          role="search"
          key={q}
          className="order-last w-full sm:order-none sm:ml-2 sm:w-auto sm:flex-1 sm:max-w-md"
          onSubmit={(e) => {
            e.preventDefault();
            const v = String(new FormData(e.currentTarget).get("q") ?? "").trim();
            location.hash = hashHref("/", { q: v });
          }}
        >
          <input
            name="q"
            type="search"
            defaultValue={q}
            aria-label="Search agents"
            placeholder="Search agents"
            className="min-h-11 w-full rounded-md border border-input bg-background px-3 text-sm"
          />
        </form>
        <nav aria-label="Main" className="ml-auto flex items-center gap-1">
          <a href="#/builder" className="inline-flex min-h-11 items-center rounded-md px-3 text-sm hover:bg-surface-hover">Build</a>
          <a href="#/bots" className={link}>Bots</a>
          <a href="#/about" className="inline-flex min-h-11 items-center rounded-md px-3 text-sm hover:bg-surface-hover">About</a>
          {user && <a href="#/my-agents" className={link}>My agents</a>}
          {isModerator(user) && <a href="#/moderation" className={link}>Moderation</a>}
          {user?.role === "admin" && <a href="#/settings" className={link}>Settings</a>}
          {!user && <a href={LOGIN_PATH} className="inline-flex min-h-11 items-center gap-2 rounded-md border px-3 text-sm font-medium hover:bg-surface-hover">
            <LogIn aria-hidden className="size-4" /><span>Sign in</span>
          </a>}
          <ThemeToggle />
        </nav>
      </div>
    </header>
  );
}
