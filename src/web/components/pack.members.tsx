import type { PackMemberView } from "../../contract/contract.pack.ts";
import { agentHref } from "@/lib/path.route.ts";
import { Icons } from "@/lib/icons.ts";
import { cn } from "@/lib/cn.ts";
import { AgentIcon } from "@/components/agent.icon.tsx";
import { Rating } from "@/components/rating.tsx";
import { RiskBadge } from "@/components/risk.badge.tsx";

const CHIP: Record<"archived" | "withdrawn", { label: string; tone: string; hint: string }> = {
  archived: { label: "Archived", tone: "bg-muted text-muted-foreground", hint: "The author archived this bot. It can still be hired." },
  withdrawn: { label: "Withdrawn", tone: "bg-danger-bg text-danger", hint: "This version was withdrawn. The division cannot be hired until a new version replaces it." },
};

/** Roster of a division: every member with icon, author, pinned version, status, rating and each tool with its risk. */
export function PackMembers({ members }: { members: PackMemberView[] }) {
  return (
    <ul className="divide-y rounded-xl border bg-card">
      {members.map((m) => {
        const chip = m.status === "ok" ? null : CHIP[m.status];
        return (
          <li key={m.id} className={cn("flex gap-3 p-4", m.status === "withdrawn" && "bg-danger-bg/30")}>
            <AgentIcon icon={m.icon} size={48} title={m.title} />
            <div className="min-w-0 flex-1 space-y-2">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <h3 className="font-semibold"><a href={agentHref(m.id)} className="inline-flex min-h-8 items-center hover:underline">{m.title}</a></h3>
                <span className="font-mono text-xs text-muted-foreground">v{m.version}</span>
                {chip && <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium", chip.tone)}><Icons.warning aria-hidden className="size-3" />{chip.label}</span>}
              </div>
              <p className="text-sm text-muted-foreground">by {m.author} · <Rating average={m.rating.average} count={m.rating.count} /></p>
              {chip && <p className="text-sm">{chip.hint}</p>}
              {m.tools.length > 0
                ? <ul aria-label={`Tools of ${m.title}`} className="flex flex-wrap gap-1.5">{m.tools.map((t) => <RiskBadge key={t} tool={t} />)}</ul>
                : <p className="text-xs text-muted-foreground">Uses no tools.</p>}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
