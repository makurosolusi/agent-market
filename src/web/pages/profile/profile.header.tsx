import { Pencil } from "lucide-react";
import type { Me, MyAgent } from "@/lib/account.client.ts";
import type { Async } from "@/lib/use.async.ts";
import { compactCount } from "@/lib/format.ts";
import { UserAvatar } from "@/components/account.menu.tsx";
import { botStats } from "./my.bots.ts";

const ROLE: Record<Me["role"], { label: string; tone: string }> = {
  user: { label: "Member", tone: "bg-muted text-muted-foreground" },
  admin: { label: "Admin", tone: "bg-warn-bg text-warn" },
  super_admin: { label: "Super admin", tone: "bg-danger-bg text-danger" },
};
const monthYear = (iso: string) => new Date(iso).toLocaleDateString("en", { month: "long", year: "numeric", timeZone: "UTC" });

/** Profile header: avatar, name, @handle, member since, role badge, Edit profile, and quick stats over the account's bots. */
export function ProfileHeader({ me, bots }: { me: Me; bots: Async<MyAgent[]> }) {
  const role = ROLE[me.role] ?? ROLE.user;
  const s = bots.state === "ready" ? botStats(bots.data) : null;
  const stats: [string, number | undefined][] = [["Bots published", s?.published], ["Total downloads", s?.downloads], ["Times hired", s?.hires]];
  return (
    <section aria-label="Account summary" className="flex flex-wrap items-center gap-4">
      <UserAvatar me={me} size={80} />
      <div className="min-w-0 flex-1 basis-56">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-semibold break-words">{me.displayName}</h1>
          <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${role.tone}`}>{role.label}</span>
        </div>
        <p className="text-sm text-muted-foreground break-all">@{me.handle}{me.createdAt && <> · Member since {monthYear(me.createdAt)}</>}</p>
        <dl className="mt-3 flex flex-wrap gap-x-6 gap-y-2">
          {stats.map(([label, n]) => (
            <div key={label} className="flex flex-col-reverse">
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="text-lg font-semibold tabular-nums">{n === undefined ? <span aria-label="Loading" className="inline-block h-5 w-8 animate-pulse rounded bg-muted align-middle" /> : compactCount(n)}</dd>
            </div>
          ))}
        </dl>
      </div>
      <a href="/profile#edit-profile" className="inline-flex min-h-11 items-center gap-2 rounded-md border px-4 text-sm font-medium hover:bg-surface-hover">
        <Pencil aria-hidden className="size-4" />Edit profile
      </a>
    </section>
  );
}
