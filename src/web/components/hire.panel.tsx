import { useState } from "react";
import { Icons } from "@/lib/icons.ts";
import { Check } from "lucide-react";

/** The two CLI lines that hire `id` ("author/slug"): add this market once, then hire from it. */
export const addMarketCommand = (marketUrl: string) => `claude-manager market add ${marketUrl}`;
export const hireCommand = (id: string) => `claude-manager market hire ${id}`;

/** "Hire in claude-manager" box: the command (copyable) and this market's URL. */
export function HirePanel({ id, marketUrl }: { id: string; marketUrl: string }) {
  return (
    <section aria-labelledby="hire-h" className="min-w-0 rounded-xl border bg-card p-4">
      <h2 id="hire-h" className="flex items-center gap-2 font-semibold"><Icons.dev aria-hidden className="size-4" />Hire in claude-manager</h2>
      <p className="mt-1 text-sm text-muted-foreground">Run these in a terminal where claude-manager is installed.</p>
      <p className="mt-3 text-xs text-muted-foreground">1. Add this market (once)</p>
      <CommandLine cmd={addMarketCommand(marketUrl)} label="Copy add-market command" />
      <p className="mt-3 text-xs text-muted-foreground">2. Hire this agent</p>
      <CommandLine cmd={hireCommand(id)} label="Copy hire command" />
    </section>
  );
}

function CommandLine({ cmd, label }: { cmd: string; label: string }) {
  const [copied, setCopied] = useState<"idle" | "ok" | "failed">("idle");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopied("ok");
    } catch {
      setCopied("failed"); // Clipboard blocked: the command stays selectable on screen.
    }
  };
  return (
    <>
      <div className="mt-1 flex min-w-0 items-stretch gap-2">
        <code className="min-w-0 flex-1 overflow-x-auto rounded-md bg-muted px-3 py-3 font-mono text-sm whitespace-nowrap select-all">{cmd}</code>
        <button type="button" onClick={copy} aria-label={label} title={label} className="inline-flex size-11 shrink-0 items-center justify-center rounded-md border hover:bg-surface-hover">
          {copied === "ok" ? <Check aria-hidden className="size-4 text-ok" /> : <Icons.copy aria-hidden className="size-4" />}
        </button>
      </div>
      <p role="status" className="min-h-5 text-xs text-muted-foreground">
        {copied === "ok" ? "Copied." : copied === "failed" ? "Could not copy; select the command and copy it." : ""}
      </p>
    </>
  );
}
