import type { PackMemberView } from "../../contract/contract.pack.ts";
import { agentHref } from "@/lib/path.route.ts";
import { Icons } from "@/lib/icons.ts";
import { cn } from "@/lib/cn.ts";
import { AgentIcon } from "@/components/agent.icon.tsx";
import { Rating } from "@/components/rating.tsx";
import { RiskBadge } from "@/components/risk.badge.tsx";

/** How a member that is not "ok" reads: the chip, and the plain explanation (the owner view adds a Replace action). */
export const MEMBER_CHIP: Record<"archived" | "withdrawn", { label: string; tone: string; hint: string }> = {
  archived: { label: "Archived", tone: "bg-muted text-muted-foreground", hint: "The author archived this bot. It can still be hired." },
  withdrawn: { label: "Withdrawn", tone: "bg-danger-bg text-danger", hint: "This version was withdrawn. The division cannot be hired until a new version replaces it." },
};

/** Status chip of a member (icon and word, never colour alone). */
export function MemberChip({ status }: { status: "archived" | "withdrawn" }) {
  const c = MEMBER_CHIP[status];
  return <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium", c.tone)}><Icons.warning aria-hidden className="size-3" />{c.label}</span>;
}

/** The members of a division as bot cards: icon, name (the whole card links to the bot's page), author, pinned version, status, rating and each tool with its risk. */
export function PackMembers({ members }: { members: PackMemberView[] }) {
  return (
    <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
      {members.map((m) => {
        const bad = m.status === "ok" ? null : m.status;
        return (
          <li key={m.id} className={cn("relative flex min-w-0 gap-3 rounded-xl border bg-card p-4 hover:bg-surface-hover", m.status === "withdrawn" && "border-danger/40 bg-danger-bg/30")}>
            <AgentIcon icon={m.icon} size={48} title={m.title} />
            <div className="min-w-0 flex-1 space-y-2">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <h3 className="min-w-0 font-semibold"><a href={agentHref(m.id)} className="inline-flex min-h-11 items-center break-words after:absolute after:inset-0 after:content-[''] hover:underline">{m.title}</a></h3>
                <span className="font-mono text-xs text-muted-foreground">v{m.version}</span>
                {bad && <MemberChip status={bad} />}
              </div>
              <p className="text-sm text-muted-foreground">by {m.author} · <Rating average={m.rating.average} count={m.rating.count} /></p>
              {bad && <p className="text-sm">{MEMBER_CHIP[bad].hint}</p>}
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
