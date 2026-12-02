import { toolRisk, type RiskLevel } from "@/lib/tool.risk.ts";
import { RISK_ICON } from "@/lib/icons.ts";
import { cn } from "@/lib/cn.ts";

const TONE: Record<RiskLevel, string> = { low: "bg-ok-bg text-ok", medium: "bg-warn-bg text-warn", high: "bg-danger-bg text-danger" };
const WORD: Record<RiskLevel, string> = { low: "Low risk", medium: "Medium risk", high: "High risk" };

/** A tool with its plain-word meaning; the risk level is written out, never colour alone. */
export function RiskBadge({ tool }: { tool: string }) {
  const r = toolRisk(tool);
  const Icon = RISK_ICON[r.level];
  return (
    <li className={cn("inline-flex min-h-8 items-center gap-1.5 rounded-md px-2 py-1 text-xs", TONE[r.level])}>
      <Icon aria-hidden className="size-3.5 shrink-0" />
      <span className="font-mono font-medium">{tool}</span>
      <span>{r.label}</span>
      <span className="font-medium">· {WORD[r.level]}</span>
    </li>
  );
}
