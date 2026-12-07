import { Download } from "lucide-react";
import type { AgentSummary } from "../../contract/contract.types.ts";
import { agentHref } from "@/lib/path.route.ts";
import { compactCount } from "@/lib/format.ts";
import { AgentIcon } from "@/components/agent.icon.tsx";
import { Rating } from "@/components/rating.tsx";
import { overallRisk, type RiskLevel } from "@/lib/tool.risk.ts";
import { CodeChip } from "@/components/bundle.files.tsx";
import { cn } from "@/lib/cn.ts";

const RISK: Record<RiskLevel, [string, string]> = { low: ["Low risk", "bg-ok-bg text-ok"], medium: ["Medium risk", "bg-warn-bg text-warn"], high: ["High risk", "bg-danger-bg text-danger"] };

/** Market card: bot face, name, author, one-line purpose, category, risk of its tools, downloads, rating. The whole card is one link. */
export function AgentCard({ agent }: { agent: AgentSummary }) {
  const [risk, tone] = RISK[overallRisk(agent.tools)];
  return (
    <li className="relative flex flex-col gap-3 rounded-xl border bg-card p-4 hover:bg-surface-hover">
      <div className="flex items-center gap-3">
        <AgentIcon icon={agent.icon} size={56} title={agent.title} />
        <div className="min-w-0">
          <h3 className="font-semibold">
            <a href={agentHref(agent.id)} className="flex min-h-11 items-center after:absolute after:inset-0 after:content-[''] hover:underline"><span className="truncate">{agent.title}</span></a>
          </h3>
          <p className="truncate text-sm text-muted-foreground">
            by {agent.author.handle}{agent.author.verified && <span className="ml-1 text-ok">· verified</span>}
          </p>
        </div>
      </div>
      <p className="line-clamp-2 text-sm">{agent.summary}</p>
      <div className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        <span className="rounded-sm bg-muted px-2 py-0.5">{agent.category}</span>
        <span className={cn("rounded-sm px-2 py-0.5 font-medium", tone)}>{risk}</span>
        {agent.hasCode && <CodeChip />}
        <span className="inline-flex items-center gap-1" title="Downloads">
          <Download aria-hidden className="size-3.5" />{compactCount(agent.downloads)}<span className="sr-only"> downloads</span>
        </span>
        <Rating average={agent.rating.average} count={agent.rating.count} />
      </div>
    </li>
  );
}
