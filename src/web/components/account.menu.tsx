import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Icons, NAV_ICON } from "@/lib/icons.ts";
import { sendJson, type Me } from "@/lib/account.client.ts";
import { BOT_COLORS, BOT_IDS, BotFace } from "@/bots/index.ts";
import { isAdmin, isSuperAdmin } from "@/components/require.role.tsx";

/** `/v1/me` plus the fields PLAN §9 adds (`email`, `avatarUrl`); both may be missing until that API lands. */
export type Account = Me & { email?: string | null; avatarUrl?: string | null };

/** Menu links for a role: everyone gets Profile and My bots, admins Admin, super admins also Dev. */
export function menuItems(me: Pick<Me, "role">): { label: string; href: string }[] {
  return [
    { label: "Profile", href: "/profile" },
    { label: "My bots", href: "/profile/bots" },
    ...(isAdmin(me) ? [{ label: "Admin", href: "/admin" }] : []),
    ...(isSuperAdmin(me) ? [{ label: "Dev", href: "/dev" }] : []),
  ];
}

/** Icon of an account-menu link. */
function MenuIcon({ href }: { href: string }) {
  const Icon = NAV_ICON[href];
  return Icon ? <Icon aria-hidden className="size-4" /> : null;
}

/** The account's picture, or a bot face picked by user id when there is none. */
export function UserAvatar({ me, size = 32 }: { me: Account; size?: number }) {
  if (me.avatarUrl) return <img src={me.avatarUrl} width={size} height={size} alt="" className="shrink-0 rounded-full object-cover" />;
  return <BotFace id={BOT_IDS[me.id % BOT_IDS.length]!} color={BOT_COLORS[me.id % BOT_COLORS.length]} size={size} decorative className="shrink-0" />;
}

/** Ends the session (POST /auth/logout) and reloads on the landing page. */
async function signOut(): Promise<void> {
  try {
    await sendJson("POST", "/auth/logout");
  } finally {
    location.assign("/"); // even if the call failed: a reload shows the true signed-in state
  }
}

/** Avatar button with the account menu (name, email, links by role, Sign out). Esc closes, arrows/Home/End move focus. */
export function AccountMenu({ me }: { me: Account }) {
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

  const item = "flex min-h-11 w-full items-center gap-2 rounded-md px-3 text-left text-sm hover:bg-surface-hover focus-visible:bg-surface-hover";
  return (
    <div ref={box} className="relative" onKeyDown={onKey}>
      <button
        ref={button}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Account menu for ${me.displayName}`}
        onClick={() => setOpen((o) => !o)}
        title="Account menu" className="inline-flex size-11 items-center justify-center rounded-full hover:bg-surface-hover"
      >
        <UserAvatar me={me} size={32} />
      </button>
      {open && (
        <div role="menu" aria-label="Account" className="absolute right-0 z-20 mt-2 w-64 rounded-xl border bg-card p-1.5 shadow-lg">
          <div className="flex items-center gap-3 border-b px-3 pt-2 pb-3">
            <UserAvatar me={me} size={40} />
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{me.displayName}</p>
              <p className="truncate text-xs text-muted-foreground">{me.email ?? `@${me.handle}`}</p>
            </div>
          </div>
          <div className="py-1">
            {menuItems(me).map((m) => <a key={m.href} role="menuitem" href={m.href} onClick={() => setOpen(false)} className={item}><MenuIcon href={m.href} />{m.label}</a>)}
          </div>
          <div className="border-t pt-1">
            <button type="button" role="menuitem" onClick={() => { void signOut(); }} className={item}><Icons.signOut aria-hidden className="size-4" />Sign out</button>
          </div>
        </div>
      )}
    </div>
  );
}
