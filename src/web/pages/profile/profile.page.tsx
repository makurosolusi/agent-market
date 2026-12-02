import { useState } from "react";
import type { Me } from "@/lib/account.client.ts";
import type { Async } from "@/lib/use.async.ts";
import { cn } from "@/lib/cn.ts";
import { StatusPage } from "@/components/state.views.tsx";
import { BotsTab } from "./bots.tab.tsx";
import { HiresTab } from "./hires.tab.tsx";
import { OverviewTab } from "./overview.tab.tsx";
import { PrivacyTab } from "./privacy.tab.tsx";
import { TokensTab } from "./tokens.tab.tsx";

/** Tab paths of /profile (path-based so each tab can be linked and reloaded). */
export const PROFILE_TABS = [["/profile", "Overview"], ["/profile/bots", "My bots"], ["/profile/hires", "Hires"], ["/profile/tokens", "API tokens"], ["/profile/privacy", "Privacy & security"]] as const;

/** /profile: tabs for the signed-in account. Rendered inside RequireRole, so `me` is ready and non-null. */
export function ProfilePage({ me, path }: { me: Async<Me | null>; path: string }) {
  const [edited, setEdited] = useState<Me | null>(null);
  const account = edited ?? (me.state === "ready" ? me.data : null);
  if (!account) return null;
  const tab = PROFILE_TABS.find(([p]) => p === path);
  if (!tab) return <StatusPage code={404} title="Page not found" hint={`Nothing lives at ${path}.`} />;
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">Your profile</h1>
      <nav aria-label="Profile sections" className="-mx-4 overflow-x-auto px-4">
        <ul className="flex gap-1 border-b">
          {PROFILE_TABS.map(([p, label]) => (
            <li key={p}><a href={p} aria-current={p === path ? "page" : undefined} className={cn("inline-flex min-h-11 items-center border-b-2 border-transparent px-3 text-sm font-medium whitespace-nowrap hover:bg-surface-hover", p === path && "border-primary")}>{label}</a></li>
          ))}
        </ul>
      </nav>
      {path === "/profile" && <OverviewTab me={account} onChange={setEdited} />}
      {path === "/profile/bots" && <BotsTab />}
      {path === "/profile/hires" && <HiresTab />}
      {path === "/profile/tokens" && <TokensTab />}
      {path === "/profile/privacy" && <PrivacyTab me={account} onChange={setEdited} />}
    </div>
  );
}
