export type RiskLevel = "low" | "medium" | "high";
export interface ToolRisk { level: RiskLevel; /** Plain-word meaning shown next to the tool name. */ label: string }

const LOW: Record<string, string> = { Read: "Reads files", Grep: "Searches files", Glob: "Lists files", LS: "Lists files", TodoWrite: "Keeps a task list", ExitPlanMode: "Leaves plan mode" };
const MEDIUM: Record<string, string> = {
  Edit: "Changes files", MultiEdit: "Changes files", Write: "Creates files", NotebookEdit: "Changes notebooks",
  WebFetch: "Fetches web pages", WebSearch: "Searches the web", Task: "Starts subagents", Agent: "Starts subagents",
  BashOutput: "Reads shell output", KillShell: "Stops shell commands", SlashCommand: "Runs slash commands",
};

/** Plain-word risk of a Claude Code tool: Bash can run anything (high), writes and network are medium, reads are low. */
export function toolRisk(tool: string): ToolRisk {
  if (tool === "Bash") return { level: "high", label: "Runs shell commands" };
  if (tool.startsWith("mcp__")) return { level: "medium", label: "Calls an external service" };
  if (LOW[tool]) return { level: "low", label: LOW[tool]! };
  if (MEDIUM[tool]) return { level: "medium", label: MEDIUM[tool]! };
  return { level: "medium", label: "Unrecognised tool" };
}

const ORDER: RiskLevel[] = ["low", "medium", "high"];

/** Highest risk among `tools`; "low" for an empty list. */
export function overallRisk(tools: string[]): RiskLevel {
  return tools.reduce<RiskLevel>((m, t) => (ORDER.indexOf(toolRisk(t).level) > ORDER.indexOf(m) ? toolRisk(t).level : m), "low");
}
