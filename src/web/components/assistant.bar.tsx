import { Icons } from "@/lib/icons.ts";
import { agentHref } from "@/lib/path.route.ts";
import { fixLabel } from "@/components/builder.review.tsx";
import { ghostBtn, primaryBtn } from "@/components/builder.start.tsx";

const item = "flex min-h-11 w-full items-center gap-2 rounded-md px-3 text-left text-sm hover:bg-surface-hover";

/** Top bar: the bot's name, the menu (Start over · Advanced editor · Clear chat) and the main action (Publish in create mode, a link to the market in edit mode). */
export function AssistantBar({ title, edit, blocking, checking, busy, publishing, canPublish, onPublish, onStartOver, onAdvanced, onClearChat }: {
  title: string; edit: { id: string; version: string } | null; blocking: number; checking: boolean; busy: boolean; publishing: boolean; canPublish: boolean;
  onPublish: () => void; onStartOver: () => void; onAdvanced: () => void; onClearChat: () => void;
}) {
  return (
    <header className="flex flex-wrap items-center gap-2">
      <h1 title={edit ? `Edit ${title}` : title || "New bot"} className="min-w-0 flex-1 basis-40 truncate text-lg font-semibold">{edit ? `Edit ${title}` : title || "New bot"}</h1>
      <details className="relative">
        <summary aria-label="Menu" className={`${ghostBtn} list-none [&::-webkit-details-marker]:hidden`}><Icons.more aria-hidden className="size-4" /><span className="sr-only sm:not-sr-only">Menu</span></summary>
        <div className="absolute right-0 z-20 mt-1 w-56 rounded-xl border bg-card p-1 shadow-lg">
          {!edit && <button type="button" className={item} onClick={onStartOver}><Icons.retry aria-hidden className="size-4" />Start over</button>}
          <button type="button" className={item} onClick={onAdvanced}><Icons.edit aria-hidden className="size-4" />Advanced editor</button>
          <button type="button" className={item} onClick={onClearChat}><Icons.delete aria-hidden className="size-4" />Clear chat</button>
        </div>
      </details>
      {edit
        ? <a href={agentHref(edit.id)} className={ghostBtn}>View in market · v{edit.version}</a>
        : <button type="button" onClick={onPublish} disabled={!canPublish || busy || publishing || checking || blocking > 0} className={`${primaryBtn} whitespace-nowrap`}>
            <Icons.publish aria-hidden className="size-4" />{publishing ? "Publishing…" : blocking ? fixLabel(blocking, "publish") : "Publish"}
          </button>}
    </header>
  );
}
