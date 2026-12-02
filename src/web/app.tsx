import { useRoute } from "@/lib/hash.route.ts";
import { AppHeader } from "@/components/app.header.tsx";
import { BrowsePage } from "@/pages/browse.page.tsx";
import { DetailPage } from "@/pages/detail.page.tsx";
import { AboutPage } from "@/pages/about.page.tsx";
import { BuilderPage } from "@/pages/builder.page.tsx";
import "./index.css";

const DETAIL = /^\/agents\/([^/]+\/[^/]+)$/;

/** App shell and hash router: "/" Browse, "/agents/author/slug" Detail, "/about". */
export function App() {
  const route = useRoute();
  const id = DETAIL.exec(route.path)?.[1];
  return (
    <>
      <AppHeader q={route.path === "/" ? (route.params.get("q") ?? "") : ""} />
      <main className="mx-auto max-w-6xl px-4 py-6">
        {id ? <DetailPage id={id} /> : route.path === "/about" ? <AboutPage /> : route.path === "/builder" ? <BuilderPage /> : <BrowsePage route={route} />}
      </main>
    </>
  );
}
