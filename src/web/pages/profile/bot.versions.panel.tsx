import { useEffect, useRef } from "react";
import { Icons } from "@/lib/icons.ts";
import type { MyAgent, MyVersion } from "@/lib/account.client.ts";
import { shortDate } from "@/lib/format.ts";
import { cn } from "@/lib/cn.ts";
import { AgentIcon } from "@/components/agent.icon.tsx";
import { botIcon } from "./my.bots.ts";

/** A version's state chip: yanked, waiting for review, rejected or live. */
function versionState(v: MyVersion): { label: string; tone: string } {
  if (v.yanked) return { label: "Yanked", tone: "bg-danger-bg text-danger" };
  if (v.review === "pending") return { label: "Waiting for review", tone: "bg-warn-bg text-warn" };
  if (v.review === "rejected") return { label: "Rejected", tone: "bg-danger-bg text-danger" };
  return { label: "Live", tone: "bg-ok-bg text-ok" };
}
const canYank = (v: MyVersion) => !v.yanked && v.review !== "pending" && v.review !== "rejected";

/** Side panel (modal <dialog>, Esc closes) with a bot's versions, what Yank does, and a Yank button per live version. */
export function VersionsPanel({ bot, onClose, onYank }: { bot: MyAgent | null; onClose: () => void; onYank: (b: MyAgent, version: string) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (bot && !d.open) d.showModal();
    if (!bot && d.open) d.close();
  }, [bot]);
  return (
    <dialog ref={ref} onClose={onClose} aria-labelledby="versions-title"
      className="mt-0 mr-0 mb-0 ml-auto h-dvh max-h-dvh w-[min(28rem,100vw)] max-w-full border-l bg-card p-0 text-foreground backdrop:bg-black/50">
      {bot && (
        <div className="flex h-full flex-col">
          <div className="flex items-center gap-3 border-b p-4">
            <AgentIcon icon={botIcon(bot)} size={40} title={bot.title} />
            <div className="min-w-0 flex-1">
              <h2 id="versions-title" className="truncate font-semibold">{bot.title}</h2>
              <p className="truncate text-sm text-muted-foreground">Versions · {bot.id}</p>
            </div>
            <button type="button" onClick={onClose} aria-label="Close versions" title="Close" className="inline-flex size-11 items-center justify-center rounded-md hover:bg-surface-hover"><Icons.close aria-hidden className="size-5" /></button>
          </div>
          <div className="flex-1 space-y-4 overflow-y-auto p-4">
            <div className="rounded-lg border bg-muted p-3 text-sm">
              <p className="font-medium">What does Yank do?</p>
              <p className="mt-1 text-muted-foreground">Yank a version that is broken or unsafe. It is marked as revoked in the signed index, so claude-manager disables it for everyone who hired it and shows your reason. The version stays in the history, its number cannot be reused, and a yank cannot be undone: publish a fixed version to replace it.</p>
            </div>
            {!bot.versions.length ? <p className="text-sm text-muted-foreground">No version yet. Publish one from the builder.</p> : (
              <ol className="divide-y rounded-lg border">
                {bot.versions.map((v) => {
                  const s = versionState(v);
                  return (
                    <li key={v.version} className="flex flex-wrap items-center gap-x-3 gap-y-2 p-3 text-sm">
                      <span className="font-mono font-medium">v{v.version}</span>
                      <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", s.tone)}>{s.label}</span>
                      <span className="text-muted-foreground">{shortDate(v.createdAt)}</span>
                      {canYank(v) && <button type="button" onClick={() => onYank(bot, v.version)} className="ml-auto min-h-11 rounded-md border border-danger px-3 text-sm font-medium text-danger hover:bg-danger-bg">Yank v{v.version}</button>}
                      {v.yanked && <p className="w-full text-muted-foreground break-words">Yanked {shortDate(v.yanked.at)}: {v.yanked.reason}</p>}
                    </li>
                  );
                })}
              </ol>
            )}
          </div>
        </div>
      )}
    </dialog>
  );
}
