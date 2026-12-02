import { useRoute } from "@/lib/hash.route.ts";
import { AppHeader } from "@/components/app.header.tsx";
import { BrowsePage } from "@/pages/browse.page.tsx";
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

const DETAIL = /^\/agents\/([^/]+\/[^/]+)$/;

/**
 * App shell and hash router: "/" Browse, "/agents/author/slug" Detail, "/about", "/builder", "/my-agents", "/moderation" (moderators),
 * "/login", "/settings" (admins), "/bots" (the bot face gallery). The first-run wizard lives at the real path /setup (the server redirects every page there until set up).
 */
export function App() {
  if (location.pathname === "/setup") return <SetupPage />;
  return <Shell />;
}

function Shell() {
  const route = useRoute();
  const id = DETAIL.exec(route.path)?.[1];
  return (
    <>
      <AppHeader q={route.path === "/" ? (route.params.get("q") ?? "") : ""} />
      <main className="mx-auto max-w-6xl px-4 py-6">
        {id ? <DetailPage id={id} /> : route.path === "/about" ? <AboutPage /> : route.path === "/bots" ? <BotsPage /> : route.path === "/builder" ? <BuilderPage /> : route.path === "/my-agents" ? <MyAgentsPage /> : route.path === "/moderation" ? <ModerationPage /> : route.path === "/login" ? <LoginPage /> : route.path === "/settings" ? <SettingsPage /> : <BrowsePage route={route} />}
      </main>
    </>
  );
}
