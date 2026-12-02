import { Download, Users } from "lucide-react";
import type { PackSummary } from "../../contract/contract.pack.ts";
import { compactCount } from "@/lib/format.ts";
import { packHref } from "@/lib/path.route.ts";
import { overallRisk, type RiskLevel } from "@/lib/tool.risk.ts";
import { cn } from "@/lib/cn.ts";

const RISK: Record<RiskLevel, [string, string]> = { low: ["Low risk", "bg-ok-bg text-ok"], medium: ["Medium risk", "bg-warn-bg text-warn"], high: ["High risk", "bg-danger-bg text-danger"] };

/** Division card: name, author, purpose, category, member count, highest tool risk, downloads. The whole card is one link. */
export function PackCard({ pack }: { pack: PackSummary }) {
  const [risk, tone] = RISK[overallRisk(pack.tools)];
  return (
    <li className="relative flex flex-col gap-3 rounded-xl border bg-card p-4 hover:bg-surface-hover">
      <div className="flex items-center gap-3">
        <span aria-hidden className="inline-flex size-14 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground"><Users className="size-7" /></span>
        <div className="min-w-0">
          <h3 className="font-semibold">
            <a href={packHref(pack.id)} className="flex min-h-11 items-center after:absolute after:inset-0 after:content-[''] hover:underline"><span className="truncate">{pack.name}</span></a>
          </h3>
          <p className="truncate text-sm text-muted-foreground">
            by {pack.author.handle}{pack.author.verified && <span className="ml-1 text-ok">· verified</span>}
          </p>
        </div>
      </div>
      <p className="line-clamp-2 text-sm">{pack.purpose}</p>
      <div className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        <span className="rounded-sm bg-muted px-2 py-0.5">{pack.category}</span>
        <span className="rounded-sm bg-muted px-2 py-0.5">{pack.members} {pack.members === 1 ? "bot" : "bots"}</span>
        <span className={cn("rounded-sm px-2 py-0.5 font-medium", tone)}>{risk}</span>
        <span className="inline-flex items-center gap-1" title="Downloads">
          <Download aria-hidden className="size-3.5" />{compactCount(pack.downloads)}<span className="sr-only"> downloads</span>
        </span>
      </div>
    </li>
  );
}
