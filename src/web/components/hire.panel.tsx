import { useState } from "react";
import { Check, Copy } from "lucide-react";

/** The exact CLI command that hires `id` ("author/slug") from the market. */
export const hireCommand = (id: string) => `claude-manager hire market:${id}`;

/** "Hire in claude-manager" box: the command (copyable) and this market's URL. */
export function HirePanel({ id, marketUrl }: { id: string; marketUrl: string }) {
  const [copied, setCopied] = useState<"idle" | "ok" | "failed">("idle");
  const cmd = hireCommand(id);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopied("ok");
    } catch {
      setCopied("failed"); // Clipboard blocked: the command stays selectable on screen.
    }
  };
  return (
    <section aria-labelledby="hire-h" className="rounded-xl border bg-card p-4">
      <h2 id="hire-h" className="font-semibold">Hire in claude-manager</h2>
      <p className="mt-1 text-sm text-muted-foreground">Run this in a terminal where claude-manager is installed.</p>
      <div className="mt-3 flex items-stretch gap-2">
        <code className="min-w-0 flex-1 overflow-x-auto rounded-md bg-muted px-3 py-3 font-mono text-sm whitespace-nowrap select-all">{cmd}</code>
        <button type="button" onClick={copy} aria-label="Copy command" className="inline-flex size-11 shrink-0 items-center justify-center rounded-md border hover:bg-surface-hover">
          {copied === "ok" ? <Check aria-hidden className="size-4 text-ok" /> : <Copy aria-hidden className="size-4" />}
        </button>
      </div>
      <p role="status" className="mt-1 min-h-5 text-xs text-muted-foreground">
        {copied === "ok" ? "Copied." : copied === "failed" ? "Could not copy; select the command and copy it." : ""}
      </p>
      <p className="mt-2 text-sm">Market URL: <code className="font-mono break-all select-all">{marketUrl}</code></p>
    </section>
  );
}
