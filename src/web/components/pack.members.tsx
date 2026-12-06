import type { PackMemberView, RosterEntry } from "../../contract/contract.pack.ts";
import { agentHref } from "@/lib/path.route.ts";
import type { TeamSeat } from "@/lib/packs.team.ts";
import { Icons } from "@/lib/icons.ts";
import { Users } from "lucide-react";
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

const OTHER_LABEL: Record<Exclude<RosterEntry["source"], "packaged">, string> = { bundled: "Included with claude-manager", "claude-code": "Built into Claude Code" };

/** A seat that is not a market listing: name, role and where it comes from (and the claude-manager version it needs, when known). No tools: it is not hired from here. */
function OtherCard({ entry }: { entry: RosterEntry }) {
  const label = OTHER_LABEL[entry.source as keyof typeof OTHER_LABEL];
  return (
    <li className="flex min-w-0 gap-3 rounded-xl border border-dashed bg-card p-4">
      <span aria-hidden className="inline-flex size-12 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground"><Users className="size-6" /></span>
      <div className="min-w-0 flex-1 space-y-1">
        <h3 className="font-semibold break-words">{entry.name}</h3>
        {entry.role && <p className="text-sm">{entry.role}</p>}
        <p className="text-xs text-muted-foreground">{label}{entry.source === "bundled" && entry.version && ` · needs claude-manager ≥ ${entry.version}`}</p>
      </div>
    </li>
  );
}

function BotCard({ m }: { m: PackMemberView }) {
  const bad = m.status === "ok" ? null : m.status;
  return (
    <li className={cn("relative flex min-w-0 gap-3 rounded-xl border bg-card p-4 hover:bg-surface-hover", m.status === "withdrawn" && "border-danger/40 bg-danger-bg/30")}>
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
}

/** The team of a division in order: packaged bots as cards (icon, name linking to the bot's page, author, pinned version, status, rating, each tool with its risk), the others as compact cards. */
export function PackMembers({ seats }: { seats: TeamSeat[] }) {
  return (
    <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
      {seats.map((s) => (s.kind === "bot" ? <BotCard key={s.member.id} m={s.member} /> : <OtherCard key={`${s.entry.source}:${s.entry.name}`} entry={s.entry} />))}
    </ul>
  );
}

/** The seats the owner cannot edit here (bundled and Claude Code), read-only under the members editor. */
export function FixedSeats({ entries }: { entries: RosterEntry[] }) {
  if (entries.length === 0) return null;
  return (
    <section aria-labelledby="fixed-seats-h" className="space-y-2">
      <h3 id="fixed-seats-h" className="font-semibold">Also on this team</h3>
      <p className="text-sm text-muted-foreground">These come with claude-manager or Claude Code. They stay as they are when you save.</p>
      <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">{entries.map((e) => <OtherCard key={`${e.source}:${e.name}`} entry={e} />)}</ul>
    </section>
  );
}
