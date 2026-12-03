import { useRoute, type Route } from "@/lib/path.route.ts";
import { titleOf, usePageMeta } from "@/lib/page.meta.ts";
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
import { FacesPage } from "@/pages/faces.page.tsx";
import { BuilderPage } from "@/pages/builder.page.tsx";
import { AssistantPage } from "@/pages/assistant.page.tsx";
import { PacksPage } from "@/pages/packs.page.tsx";
import { PackDetailPage } from "@/pages/pack.detail.page.tsx";
import { PackBuildPage } from "@/pages/pack.build.page.tsx";
import { BuilderEditPage } from "@/pages/builder.edit.page.tsx";
import { AdminPage } from "@/pages/admin/admin.page.tsx";
import { DevPage } from "@/pages/dev/dev.page.tsx";
import { ProfilePage } from "@/pages/profile/profile.page.tsx";
import { LoginPage } from "@/pages/login.page.tsx";
import { SetupPage } from "@/pages/setup.page.tsx";
import "./index.css";

const DETAIL = /^\/market\/([^/]+\/[^/]+)$/;
const PACK = /^\/divisions\/([^/]+\/[^/]+)$/;
const EDIT = /^\/build\/([^/]+\/[^/]+)$/;

/** The page for a path. Guarded areas go through RequireRole; the API enforces the same roles on every call. */
export function Page({ route, me }: { route: Route; me: Async<Me | null> }) {
  const { path } = route;
  const id = DETAIL.exec(path)?.[1];
  if (id) return <DetailPage id={id} />;
  const packId = PACK.exec(path)?.[1];
  if (packId) return <PackDetailPage id={packId} me={me.state === "ready" ? me.data : me.state === "loading" ? undefined : null} manage={route.params.get("manage") === "1"} />;
  const editId = EDIT.exec(path)?.[1];
  if (editId) return <RequireRole me={me} need="user">{me.state === "ready" && me.data && (route.params.get("advanced") === "1" ? <BuilderEditPage id={editId} me={me.data} /> : <AssistantPage me={me.data} editId={editId} />)}</RequireRole>;
  switch (path) {
    case "/": return <LandingPage signedIn={me.state === "ready" && me.data !== null} />;
    case "/market": return <MarketPage route={route} />;
    case "/divisions": return <PacksPage route={route} />;
    case "/build/division": return <RequireRole me={me} need="user">{me.state === "ready" && me.data && <PackBuildPage me={me.data} packId={route.params.get("pack")} />}</RequireRole>;
    case "/bots": // renamed; useRoute rewrites the URL to /faces
    case "/faces": return <FacesPage />;
    case "/about": return <AboutPage />;
    case "/login": return <LoginPage me={me} next={route.params.get("next")} />;
    // Anyone may explore the builder; chatting with the assistant and publishing ask for sign-in inside the page.
    case "/build": return me.state === "loading" ? <div role="status" aria-label="Loading" className="h-64 animate-pulse rounded-xl border bg-muted" />
      : <AssistantPage me={me.state === "ready" ? me.data : null} />;
    case "/build/advanced": return me.state === "loading" ? <div role="status" aria-label="Loading" className="h-64 animate-pulse rounded-xl border bg-muted" />
      : <BuilderPage me={me.state === "ready" ? me.data : null} />;
  }
  const who = me.state === "ready" ? me.data : null;
  if (/^\/admin(\/|$)/.test(path)) return <RequireRole me={me} need="admin"><AdminPage path={path} me={who} /></RequireRole>;
  if (/^\/dev(\/|$)/.test(path)) return <RequireRole me={me} need="super_admin"><DevPage route={route} me={who} /></RequireRole>;
  if (/^\/profile(\/|$)/.test(path)) return <RequireRole me={me} need="user"><ProfilePage me={me} path={path} /></RequireRole>;
  // Unknown paths inside a guarded area still ask for sign-in / the role first, so the 404 leaks nothing.
  const need = needFor(path);
  const notFound = <StatusPage code={404} title="Page not found" hint={`Nothing lives at ${path}.`} />;
  return need ? <RequireRole me={me} need={need}>{notFound}</RequireRole> : notFound;
}

/** App root: the first-run wizard at /setup on its own, every other path inside the site shell. */
export function App() {
  const route = useRoute();
  const me = useMe();
  usePageMeta(titleOf(route));
  if (route.path === "/setup") return <SetupPage />;
  return (
    <SiteShell route={route} me={me.state === "ready" ? me.data : me.state === "loading" ? undefined : null}>
      <Page route={route} me={me} />
    </SiteShell>
  );
}
