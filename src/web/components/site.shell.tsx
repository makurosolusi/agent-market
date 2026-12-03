import type { ReactNode } from "react";
import { Search } from "lucide-react";
import { Icons, NAV_ICON } from "@/lib/icons.ts";
import { BotFace } from "@/bots/index.ts";
import { loginHref, navigate, pathHref, type Route } from "@/lib/path.route.ts";
import { cn } from "@/lib/cn.ts";
import { ThemeToggle } from "@/components/theme.toggle.tsx";
import { MaintenanceBanner } from "@/components/maintenance.banner.tsx";
import { AccountMenu, type Account } from "@/components/account.menu.tsx";

const NAV = [{ label: "Market", href: "/market" }, { label: "Divisions", href: "/divisions" }, { label: "Build", href: "/build" }] as const;
/** Header nav link: icon + label. */
function NavLink({ n, cls, on }: { n: (typeof NAV)[number]; cls: string; on: boolean }) {
  const Icon = NAV_ICON[n.href]!;
  return <a href={n.href} aria-current={on ? "page" : undefined} className={cls}><Icon aria-hidden className="size-4" />{n.label}</a>;
}
const under = (path: string, base: string) => path === base || path.startsWith(`${base}/`);

/** Footer link: small icon + label. */
function FootLink({ href, children }: { href: string; children: ReactNode }) {
  const Icon = NAV_ICON[href]!;
  return <a href={href} className="inline-flex min-h-11 items-center gap-1.5 px-2 hover:text-foreground"><Icon aria-hidden className="size-4" />{children}</a>;
}

/** Catalog search box (Bots or Divisions, whichever section you are in); submitting keeps the category and goes to /market?q= or /divisions?q=. */
function MarketSearch({ route, base }: { route: Route; base: "/market" | "/divisions" }) {
  const q = route.params.get("q") ?? "";
  const what = base === "/market" ? "bots" : "divisions";
  return (
    <form
      role="search"
      key={`${base}${q}`}
      className="relative order-last w-full md:order-none md:max-w-md md:flex-1"
      onSubmit={(e) => {
        e.preventDefault();
        const v = String(new FormData(e.currentTarget).get("q") ?? "").trim();
        navigate(pathHref(base, { q: v, category: route.params.get("category") ?? undefined }));
      }}
    >
      <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
      <input name="q" type="search" defaultValue={q} aria-label={`Search ${what}`} placeholder={`Search ${what}`} className="min-h-11 w-full rounded-full border border-input bg-background pr-4 pl-9 text-sm" />
    </form>
  );
}

/**
 * Site frame for every page but /setup: top bar (logo, search on /market, Market · Build, theme, Sign in or the
 * account menu) and footer. `me` is null when signed out, undefined while loading.
 */
export function SiteShell({ route, me, children }: { route: Route; me: Account | null | undefined; children: ReactNode }) {
  const link = "inline-flex min-h-11 items-center gap-2 rounded-md px-3 text-sm font-medium hover:bg-surface-hover";
  return (
    <div className="flex min-h-dvh flex-col">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:m-2 focus:rounded-md focus:bg-card focus:p-2">Skip to content</a>
      <MaintenanceBanner />
      <header className="sticky top-0 z-10 border-b bg-card/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-2 gap-y-2 px-4 py-2">
          <a href="/" className="mr-2 inline-flex min-h-11 items-center gap-2 text-lg font-semibold">
            <BotFace id="manager" size={28} decorative />agent-market
          </a>
          {under(route.path, "/market") && <MarketSearch route={route} base="/market" />}
          {under(route.path, "/divisions") && <MarketSearch route={route} base="/divisions" />}
          <nav aria-label="Main" className="hidden items-center gap-1 sm:flex">
            {NAV.map((n) => <NavLink key={n.href} n={n} cls={cn(link, under(route.path, n.href) && "bg-muted")} on={under(route.path, n.href)} />)}
          </nav>
          <div className="ml-auto flex items-center gap-1">
            <ThemeToggle />
            {me === undefined && <span aria-hidden className="size-11 animate-pulse rounded-full bg-muted" />}
            {me === null && (
              <a href={loginHref(route.path === "/login" ? (route.params.get("next") ?? "/") : `${route.path}${route.params.size ? `?${route.params}` : ""}`)} className="inline-flex min-h-11 items-center gap-2 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground">
                <Icons.signIn aria-hidden className="size-4" />Sign in
              </a>
            )}
            {me && <AccountMenu me={me} />}
          </div>
          <nav aria-label="Main (compact)" className="order-last flex w-full gap-1 sm:hidden">
            {NAV.map((n) => <NavLink key={n.href} n={n} cls={cn(link, "flex-1 justify-center", under(route.path, n.href) && "bg-muted")} on={under(route.path, n.href)} />)}
          </nav>
        </div>
      </header>
      <main id="main" className="mx-auto w-full max-w-6xl flex-1 px-4 py-6">{children}</main>
      <footer className="border-t">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-4 gap-y-1 px-4 py-6 text-sm text-muted-foreground">
          <span>agent-market · Claude Code agents for claude-manager</span>
          <nav aria-label="Footer" className="flex flex-wrap gap-x-1 sm:ml-auto">
            <FootLink href="/market">Market</FootLink>
            <FootLink href="/faces">Bot faces</FootLink>
            <FootLink href="/about">About</FootLink>
            <FootLink href="/about#privacy">Privacy</FootLink>
          </nav>
        </div>
      </footer>
    </div>
  );
}
