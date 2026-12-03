import { overallRisk, toolRisk, type RiskLevel } from "@/lib/tool.risk.ts";
import { RISK_ICON } from "@/lib/icons.ts";
import { cn } from "@/lib/cn.ts";

const TONE: Record<RiskLevel, string> = { low: "bg-ok-bg text-ok", medium: "bg-warn-bg text-warn", high: "bg-danger-bg text-danger" };
const WORD: Record<RiskLevel, string> = { low: "Low risk", medium: "Medium risk", high: "High risk" };

/** A tool with its plain-word meaning; the risk level is written out, never colour alone. */
export function RiskBadge({ tool }: { tool: string }) {
  const r = toolRisk(tool);
  const Icon = RISK_ICON[r.level];
  return (
    <li className={cn("inline-flex min-h-8 max-w-full flex-wrap items-center gap-x-1.5 gap-y-0.5 rounded-md px-2 py-1 text-xs *:whitespace-nowrap", TONE[r.level])}>
      <Icon aria-hidden className="size-3.5 shrink-0" />
      <span className="font-mono font-medium">{tool}</span>
      <span>{r.label}</span>
      <span className="font-medium">· {WORD[r.level]}</span>
    </li>
  );
}

/** The highest risk among `tools` as one chip ("Low risk"), with the tool names after it; `tools` undefined means they are not known yet. */
export function RiskChip({ tools }: { tools: string[] | undefined }) {
  if (!tools) return <span className="text-xs text-muted-foreground">Tools not loaded</span>;
  const level = overallRisk(tools);
  const Icon = RISK_ICON[level];
  return (
    <span className="inline-flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs">
      <span className={cn("inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium whitespace-nowrap", TONE[level])}><Icon aria-hidden className="size-3.5" />{WORD[level]}</span>
      <span className="min-w-0 font-mono break-words text-muted-foreground">{tools.length ? tools.join(", ") : "no tools"}</span>
    </span>
  );
}
