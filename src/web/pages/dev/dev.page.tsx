import type { Me } from "@/lib/account.client.ts";
import type { Route } from "@/lib/path.route.ts";
import { StatusPage } from "@/components/state.views.tsx";
import { DEV_NAV } from "@/pages/admin/console.shell.tsx";
import { UsersPage } from "./users.page.tsx";
import { TeamPage } from "./team.page.tsx";
import { LogsPage } from "./logs.page.tsx";
import { SystemPage } from "./system.page.tsx";
import { FlagsPage } from "./flags.page.tsx";

export { DEV_NAV };
export { FlagsView } from "./flags.page.tsx";

/** /dev/* for super admins (RequireRole guards it; every /v1/dev call checks the role). /dev opens Users. */
export function DevPage({ route, me }: { route: Route; me: Me | null }) {
  switch (route.path === "/dev" ? "/dev/users" : route.path) {
    case "/dev/users": return <UsersPage route={route} me={me} />;
    case "/dev/team": return <TeamPage me={me} />;
    case "/dev/logs": return <LogsPage me={me} />;
    case "/dev/system": return <SystemPage me={me} />;
    case "/dev/flags": return <FlagsPage me={me} />;
  }
  return <StatusPage code={404} title="Page not found" hint={`Nothing lives at ${route.path}.`} />;
}
