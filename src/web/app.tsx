import { useRoute, type Route } from "@/lib/path.route.ts";
import { useMe } from "@/lib/use.me.ts";
import type { Me } from "@/lib/account.client.ts";
import type { Async } from "@/lib/use.async.ts";
import { SiteShell } from "@/components/site.shell.tsx";
import { RequireRole, needFor } from "@/components/require.role.tsx";
import { StatusPage } from "@/components/state.views.tsx";
import { LandingPage } from "@/pages/landing.page.tsx";
import { MarketPage } from "@/pages/market.page.tsx";
import { DetailPage } from "@/pages/detail.page.tsx";
import { AboutPage } from "@/pages/about.page.tsx";
import { BotsPage } from "@/pages/bots.page.tsx";
import { BuilderPage } from "@/pages/builder.page.tsx";
import { ModerationPage } from "@/pages/moderation.page.tsx";
import { MyAgentsPage } from "@/pages/my.agents.page.tsx";
import { LoginPage } from "@/pages/login.page.tsx";
import { SettingsPage } from "@/pages/settings.page.tsx";
import { SetupPage } from "@/pages/setup.page.tsx";
import "./index.css";

const DETAIL = /^\/market\/([^/]+\/[^/]+)$/;

/** The page for a path. Guarded areas go through RequireRole; the API enforces the same roles on every call. */
export function Page({ route, me }: { route: Route; me: Async<Me | null> }) {
  const { path } = route;
  const id = DETAIL.exec(path)?.[1];
  if (id) return <DetailPage id={id} />;
  switch (path) {
    case "/": return <LandingPage signedIn={me.state === "ready" && me.data !== null} />;
    case "/market": return <MarketPage route={route} />;
    case "/bots": return <BotsPage />;
    case "/about": return <AboutPage />;
    case "/login": return <LoginPage me={me} next={route.params.get("next")} />;
    case "/build": return <RequireRole me={me} need="user"><BuilderPage /></RequireRole>;
    // TODO(T4 accounts-roles): /profile tabs (Overview, Hires, API tokens, Privacy); My bots is the existing page until then.
    case "/profile": case "/profile/bots": return <RequireRole me={me} need="user"><MyAgentsPage /></RequireRole>;
    // TODO(T5 accounts-roles): /admin sidebar (Reports, Audit log, Featured, Categories) and /dev pages; the existing panels until then.
    case "/admin": return <RequireRole me={me} need="admin"><ModerationPage /></RequireRole>;
    case "/admin/settings": return <RequireRole me={me} need="admin"><SettingsPage /></RequireRole>;
  }
  // Unknown paths inside a guarded area (/dev until T5) still ask for sign-in / the role first, so the 404 leaks nothing.
  const need = needFor(path);
  const notFound = <StatusPage code={404} title="Page not found" hint={`Nothing lives at ${path}.`} />;
  return need ? <RequireRole me={me} need={need}>{notFound}</RequireRole> : notFound;
}

/** App root: the first-run wizard at /setup on its own, every other path inside the site shell. */
export function App() {
  const route = useRoute();
  const me = useMe();
  if (route.path === "/setup") return <SetupPage />;
  return (
    <SiteShell route={route} me={me.state === "ready" ? me.data : me.state === "loading" ? undefined : null}>
      <Page route={route} me={me} />
    </SiteShell>
  );
}
