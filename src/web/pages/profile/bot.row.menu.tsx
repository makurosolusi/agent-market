import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { BOT_ACTION_ICON, Icons } from "@/lib/icons.ts";
import type { MyAgent } from "@/lib/account.client.ts";
import { cn } from "@/lib/cn.ts";
import { menuEntries, type BotAction } from "./my.bots.ts";

/** "⋯" button with a bot's actions. Arrows/Home/End move focus, Esc closes and returns focus, Tab or a click outside closes. */
export function BotRowMenu({ bot, onAction }: { bot: MyAgent; onAction: (a: BotAction, b: MyAgent) => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const items = () => [...(box.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];

  useEffect(() => {
    if (!open) return;
    items()[0]?.focus();
    const outside = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", outside);
    return () => document.removeEventListener("mousedown", outside);
  }, [open]);

  const onKey = (e: KeyboardEvent) => {
    if (!open) return;
    const all = items();
    const at = all.indexOf(document.activeElement as HTMLElement);
    const go = (i: number) => { e.preventDefault(); all[(i + all.length) % all.length]?.focus(); };
    if (e.key === "Escape") { setOpen(false); button.current?.focus(); }
    else if (e.key === "Tab") setOpen(false);
    else if (e.key === "ArrowDown") go(at + 1);
    else if (e.key === "ArrowUp") go(at - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(-1);
  };

  const item = "flex min-h-11 w-full items-center gap-2 rounded-md px-3 text-left text-sm hover:bg-surface-hover focus-visible:bg-surface-hover focus-visible:outline-none";
  return (
    <div ref={box} className="relative" onKeyDown={onKey}>
      <button
        ref={button} type="button" aria-haspopup="menu" aria-expanded={open} aria-label={`Actions for ${bot.title}`} title="Actions"
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => { if (e.key === "ArrowDown" && !open) { e.preventDefault(); setOpen(true); } }}
        className="inline-flex size-11 items-center justify-center rounded-md hover:bg-surface-hover aria-expanded:bg-muted"
      >
        <Icons.more aria-hidden className="size-5" />
      </button>
      {open && (
        <div role="menu" aria-label={`Actions for ${bot.title}`} className="absolute right-0 z-20 mt-1 w-56 rounded-xl border bg-card p-1.5 text-foreground shadow-lg">
          {menuEntries(bot).map((m) => {
            const cls = cn(item, m.danger && "mt-1 border-t pt-1 text-danger");
            const Icon = BOT_ACTION_ICON[m.action]!;
            const pick = () => { setOpen(false); button.current?.focus(); onAction(m.action, bot); };
            return m.href
              ? <a key={m.action} role="menuitem" tabIndex={-1} href={m.href} onClick={() => setOpen(false)} className={cls}><Icon aria-hidden className="size-4" />{m.label}</a>
              : <button key={m.action} role="menuitem" tabIndex={-1} type="button" onClick={pick} className={cls}><Icon aria-hidden className="size-4" />{m.label}</button>;
          })}
        </div>
      )}
    </div>
  );
}
