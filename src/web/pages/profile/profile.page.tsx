import { useState } from "react";
import { listMyAgents, type Me } from "@/lib/account.client.ts";
import { useAsync, type Async } from "@/lib/use.async.ts";
import { PROFILE_TAB_ICON } from "@/lib/icons.ts";
import { cn } from "@/lib/cn.ts";
import { StatusPage } from "@/components/state.views.tsx";
import { BotsTab } from "./bots.tab.tsx";
import { HiresTab } from "./hires.tab.tsx";
import { OverviewTab } from "./overview.tab.tsx";
import { PacksTab } from "./packs.tab.tsx";
import { PrivacyTab } from "./privacy.tab.tsx";
import { ProfileHeader } from "./profile.header.tsx";
import { TokensTab } from "./tokens.tab.tsx";
import { listMyPacks } from "@/lib/packs.client.ts";
import { listMyHires } from "./profile.client.ts";

/** Tab paths of /profile (path-based so each tab can be linked and reloaded). */
export const PROFILE_TABS = [["/profile", "Overview"], ["/profile/bots", "My bots"], ["/profile/packs", "My divisions"], ["/profile/hires", "Hires"], ["/profile/tokens", "API tokens"], ["/profile/privacy", "Privacy & security"]] as const;

/** Count badge for a tab, once known. */
const countOf = (path: string, bots: Async<{ length: number }>, packs: Async<{ length: number }>, hires: Async<number>): number | null =>
  path === "/profile/bots" && bots.state === "ready" ? bots.data.length : path === "/profile/packs" && packs.state === "ready" ? packs.data.length
    : path === "/profile/hires" && hires.state === "ready" ? hires.data : null;

/** /profile: account header with stats, then tabs (with counts) for the signed-in account. Rendered inside RequireRole, so `me` is ready and non-null. */
export function ProfilePage({ me, path }: { me: Async<Me | null>; path: string }) {
  const [edited, setEdited] = useState<Me | null>(null);
  const [n, setN] = useState(0);
  const [np, setNp] = useState(0);
  const bots = useAsync(async () => (await listMyAgents())!.items, "mine", n);
  const packs = useAsync(listMyPacks, "my-packs", np);
  const hires = useAsync(async () => (await listMyHires())?.total ?? 0, "hires-total");
  const account = edited ?? (me.state === "ready" ? me.data : null);
  if (!account) return null;
  const tab = PROFILE_TABS.find(([p]) => p === path);
  if (!tab) return <StatusPage code={404} title="Page not found" hint={`Nothing lives at ${path}.`} />;
  return (
    <div className="space-y-6">
      <ProfileHeader me={account} bots={bots} />
      <nav aria-label="Profile sections" className="-mx-4 overflow-x-auto px-4">
        <ul className="flex gap-1 border-b">
          {PROFILE_TABS.map(([p, label]) => {
            const count = countOf(p, bots, packs, hires);
            const Icon = PROFILE_TAB_ICON[p]!;
            return (
              <li key={p}>
                <a href={p} aria-current={p === path ? "page" : undefined} className={cn("-mb-px inline-flex min-h-11 items-center gap-2 border-b-2 border-transparent px-3 text-sm font-medium whitespace-nowrap text-muted-foreground hover:text-foreground", p === path && "border-primary text-foreground")}>
                  <Icon aria-hidden className="size-4" />{label}{count !== null && <span className="rounded-full bg-muted px-2 text-xs tabular-nums">{count}</span>}
                </a>
              </li>
            );
          })}
        </ul>
      </nav>
      {path === "/profile" && <OverviewTab me={account} onChange={setEdited} />}
      {path === "/profile/bots" && <BotsTab bots={bots} reload={() => setN((x) => x + 1)} />}
      {path === "/profile/packs" && <PacksTab packs={packs} reload={() => setNp((x) => x + 1)} />}
      {path === "/profile/hires" && <HiresTab />}
      {path === "/profile/tokens" && <TokensTab />}
      {path === "/profile/privacy" && <PrivacyTab me={account} onChange={setEdited} />}
    </div>
  );
}
