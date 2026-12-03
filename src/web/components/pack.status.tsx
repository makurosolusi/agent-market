import { useState } from "react";
import { Icons, STATUS_ICON } from "@/lib/icons.ts";
import { moderatePack, setPackListed, type PackModeration } from "@/lib/packs.client.ts";
import { listBlockedReason, statusView } from "@/lib/packs.status.ts";
import { pathHref } from "@/lib/path.route.ts";
import { cn } from "@/lib/cn.ts";
import { ConfirmDialog, type ConfirmSpec } from "@/pages/admin/staff.layout.tsx";
import { toast, toastError } from "@/pages/admin/console.ui.tsx";

const TONE = { ok: "bg-ok-bg text-ok", muted: "bg-muted text-foreground", danger: "bg-danger-bg text-danger" } as const;
const BTN = "inline-flex min-h-11 items-center gap-1.5 rounded-md border px-4 text-sm font-medium hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-50";

/** The listing state as a chip (icon and words) with its one-sentence explanation. */
export function PackStatusNote({ moderation, mine }: { moderation: PackModeration; mine: boolean }) {
  const v = statusView(moderation, mine);
  const Icon = STATUS_ICON[moderation.status === "listed" ? "Published" : moderation.status === "unlisted" ? "Unlisted" : "Deleted"] ?? Icons.info;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap", TONE[v.tone])}><Icon aria-hidden className="size-3" />{v.label}</span>
      <p className="min-w-0 text-sm text-muted-foreground">{v.explain}</p>
    </div>
  );
}

/** Author actions: manage members, edit details (the full builder), list or unlist. List is off, with the reason shown, when an admin unlisted the pack. */
export function OwnerBar({ id, moderation, onManage, managing, onChanged }: { id: string; moderation: PackModeration; onManage: () => void; managing: boolean; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const listed = moderation.status === "listed";
  const blocked = listBlockedReason(moderation);
  const toggle = () => {
    setBusy(true);
    setPackListed(id, !listed).then(() => { toast(listed ? "Division unlisted" : "Division listed"); onChanged(); }, toastError).finally(() => setBusy(false));
  };
  return (
    <section aria-label="Manage this division" className="space-y-2 rounded-xl border bg-card p-4">
      <PackStatusNote moderation={moderation} mine />
      <div className="flex flex-wrap gap-2 pt-1">
        <button type="button" onClick={onManage} aria-pressed={managing} className={cn(BTN, "bg-primary text-primary-foreground hover:bg-primary")}><Icons.edit aria-hidden className="size-4" />{managing ? "Back to division" : "Manage members"}</button>
        <a href={pathHref("/build/division", { pack: id })} className={BTN}><Icons.settings aria-hidden className="size-4" />Edit details</a>
        {moderation.status !== "removed" && (
          <button type="button" onClick={toggle} disabled={busy || blocked !== null} aria-describedby={blocked ? "list-blocked" : undefined} className={BTN}>
            {listed ? <><Icons.hide aria-hidden className="size-4" />Unlist</> : <><Icons.view aria-hidden className="size-4" />List</>}
          </button>
        )}
      </div>
      {blocked && <p id="list-blocked" className="text-sm text-muted-foreground">{blocked}</p>}
    </section>
  );
}

/** Admin moderation, like bots: Unlist, Remove or Relist with a required reason that is logged. */
export function ModerationBar({ id, name, moderation, onChanged }: { id: string; name: string; moderation: PackModeration; onChanged: () => void }) {
  const [confirm, setConfirm] = useState<ConfirmSpec | null>(null);
  const ask = (status: PackModeration["status"], title: string, body: string, label: string, danger: boolean) => setConfirm({
    title, body, confirmLabel: label, reason: "required", reasonLabel: "Reason (kept in the moderation log)", danger,
    onConfirm: (reason) => moderatePack(id, status, reason).then(() => { toast(`${name}: ${label.toLowerCase()} done`); onChanged(); }, toastError),
  });
  const { status } = moderation;
  return (
    <section aria-label="Moderation" className="space-y-2 rounded-xl border border-warn/40 bg-card p-4">
      <h2 className="flex items-center gap-2 font-semibold"><Icons.admin aria-hidden className="size-4" />Moderation</h2>
      <PackStatusNote moderation={moderation} mine={false} />
      <div className="flex flex-wrap gap-2 pt-1">
        {status === "listed" && <button type="button" className={BTN} onClick={() => ask("unlisted", `Unlist ${name}?`, "It leaves search and the market list. The author cannot list it again; only an admin can.", "Unlist", true)}><Icons.hide aria-hidden className="size-4" />Unlist</button>}
        {status !== "listed" && <button type="button" className={BTN} onClick={() => ask("listed", `Relist ${name}?`, "It returns to the market list.", "Relist", false)}><Icons.view aria-hidden className="size-4" />Relist</button>}
        {status !== "removed" && <button type="button" className={cn(BTN, "text-danger")} onClick={() => ask("removed", `Remove ${name}?`, "The division disappears for everyone but admins. Bots already hired from it keep working.", "Remove", true)}><Icons.delete aria-hidden className="size-4" />Remove</button>}
      </div>
      <ConfirmDialog spec={confirm} onClose={() => setConfirm(null)} />
    </section>
  );
}
