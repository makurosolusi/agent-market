/** /dev › Users detail sheet: profile, role, status actions, sessions, bots and the audit trail. */
import type { ReactNode } from "react";
import { LogOut, UserCheck, UserX } from "lucide-react";
import type { Me } from "@/lib/account.client.ts";
import { agentHref } from "@/lib/path.route.ts";
import { relativeTime, shortDate } from "@/lib/format.ts";
import { Icons } from "@/lib/icons.ts";
import { useAsync } from "@/lib/use.async.ts";
import { cn } from "@/lib/cn.ts";
import { UserAvatar } from "@/components/account.menu.tsx";
import { ErrorState } from "@/components/state.views.tsx";
import { getDevUser, userAudit, usePaged, type AuditItem, type DevUser, type UserAction, type UserDetail, type UserRole } from "@/pages/admin/staff.client.ts";
import { INPUT, LoadMore } from "@/pages/admin/staff.layout.tsx";
import { BTN_SM, Badge, Modal, SheetHeader, SkeletonRows, Tip } from "@/pages/admin/console.ui.tsx";
import { blockFor, lastSuperAdmin, ROLE_LABEL, ROLE_TONE, selfLock, STATUS_LABEL, STATUS_TONE } from "./user.actions.tsx";

export type Ask = (u: DevUser, action: UserAction, role?: UserRole) => void;

/** Avatar for a listed user: their picture or a bot face. */
export const Avatar = ({ u, size = 32 }: { u: DevUser; size?: number }) =>
  <UserAvatar me={{ id: u.id, handle: u.handle, displayName: u.displayName ?? u.handle, role: u.role, avatarUrl: u.avatarUrl ?? null }} size={size} />;

const ACTION_TEXT: Record<string, string> = {
  "user.ban": "Banned", "user.unban": "Unbanned", "user.deactivate": "Deactivated", "user.reactivate": "Reactivated", "user.delete": "Deleted",
  "user.set_role": "Role changed", "user.signout": "Signed out everywhere", "user.invite": "Invited",
};

/** Newest-first audit timeline. */
export function AuditTimeline({ items }: { items: AuditItem[] }) {
  if (!items.length) return <p className="text-sm text-muted-foreground">No admin actions on this account yet.</p>;
  return (
    <ol aria-label="Audit trail" className="relative space-y-4 border-l pl-5">
      {items.map((e) => (
        <li key={e.id} className="relative text-sm">
          <span aria-hidden className="absolute top-1.5 -left-[1.6rem] size-2.5 rounded-full border-2 border-card bg-muted-foreground" />
          <p><span className="font-medium">{ACTION_TEXT[e.action] ?? e.action}</span>{e.action === "user.set_role" && e.reason && <> to <span className="font-medium">{ROLE_LABEL[e.reason as UserRole] ?? e.reason}</span></>}</p>
          <p className="text-muted-foreground">
            by {e.actorId === null ? "system" : e.actorHandle ? `@${e.actorHandle}` : `user #${e.actorId}`} · <time dateTime={e.createdAt} title={e.createdAt}>{relativeTime(e.createdAt)}</time>
          </p>
          {e.reason && e.action !== "user.set_role" && <p className="mt-1 rounded-md bg-muted px-2 py-1 break-words">{e.reason}</p>}
        </li>
      ))}
    </ol>
  );
}

const Section = ({ title, children }: { title: string; children: ReactNode }) =>
  <section className="space-y-2 px-5 py-4"><h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{title}</h3>{children}</section>;

/** The sheet's content for a loaded user; `audit` is the timeline (rendered as given). */
export function UserSheetBody({ d, me, ask, audit }: { d: UserDetail; me: Pick<Me, "id"> | null; ask: Ask; audit: ReactNode }) {
  const u = d.user;
  const roleBlock = selfLock(u, me, "role") ?? lastSuperAdmin(u, d.activeSuperAdmins, "admin");
  const act = (a: UserAction, label: string, icon: ReactNode, danger = false) => {
    const why = blockFor(u, me, a, d.activeSuperAdmins);
    return (
      <Tip text={why}>{(tip) => (
        <button type="button" aria-disabled={why ? true : undefined} aria-describedby={tip} onClick={() => !why && ask(u, a)}
          className={cn(BTN_SM, danger && "border-danger/40 text-danger")}>{icon}{label}</button>
      )}</Tip>
    );
  };
  const row = (k: string, v: ReactNode) => <div className="flex justify-between gap-4 py-1.5"><dt className="text-muted-foreground">{k}</dt><dd className="text-right break-all">{v}</dd></div>;
  return (
    <div className="divide-y">
      <div className="flex items-center gap-3 px-5 py-4">
        <Avatar u={u} size={48} />
        <div className="min-w-0">
          <p className="truncate font-semibold">{u.displayName ?? u.handle}</p>
          <p className="truncate text-sm text-muted-foreground">@{u.handle}</p>
          <div className="mt-1 flex flex-wrap gap-1.5"><Badge tone={ROLE_TONE[u.role]}>{ROLE_LABEL[u.role]}</Badge><Badge tone={STATUS_TONE[u.status]}>{STATUS_LABEL[u.status]}</Badge></div>
        </div>
      </div>
      <Section title="Profile">
        <dl className="text-sm">
          {row("Email", u.email ?? "—")}
          {row("Joined", <time dateTime={u.createdAt}>{shortDate(u.createdAt)}</time>)}
          {row("Last sign-in", u.lastLoginAt ? <time dateTime={u.lastLoginAt} title={u.lastLoginAt}>{relativeTime(u.lastLoginAt)}</time> : "Never")}
          {row("Active sessions", d.sessions)}
          {u.banReason && row("Ban reason", u.banReason)}
        </dl>
      </Section>
      <Section title="Role">
        <label className="block text-sm font-medium"><span className="sr-only">Role</span>
          <select value={u.role} disabled={!!roleBlock} aria-describedby={roleBlock ? "role-why" : undefined} onChange={(e) => ask(u, "role", e.target.value as UserRole)} className={cn(INPUT, "mt-0")}>
            {(Object.keys(ROLE_LABEL) as UserRole[]).map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
          </select>
        </label>
        {roleBlock && <p id="role-why" className="flex gap-1.5 text-sm text-muted-foreground"><Icons.info aria-hidden className="mt-0.5 size-4 shrink-0" />{roleBlock}</p>}
      </Section>
      <Section title="Access">
        <div className="flex flex-wrap gap-2">
          {u.status === "banned" ? act("unban", "Unban", <UserCheck aria-hidden className="size-4" />) : act("ban", "Ban", <Icons.banned aria-hidden className="size-4" />, true)}
          {u.status === "deactivated" ? act("reactivate", "Reactivate", <UserCheck aria-hidden className="size-4" />) : u.status === "active" && act("deactivate", "Deactivate", <UserX aria-hidden className="size-4" />)}
          {act("signout", "Sign out everywhere", <LogOut aria-hidden className="size-4" />)}
        </div>
      </Section>
      <Section title={`Bots (${d.bots.length})`}>
        {d.bots.length === 0 ? <p className="text-sm text-muted-foreground">No bots published.</p> : (
          <ul className="divide-y rounded-lg border text-sm">
            {d.bots.map((b) => <li key={b.id} className="flex items-center justify-between gap-2 px-3 py-2"><a href={agentHref(b.id)} className="min-w-0 truncate hover:underline">{b.title}<span className="ml-1 font-mono text-xs text-muted-foreground">{b.id}</span></a><Badge>{b.status}</Badge></li>)}
          </ul>
        )}
      </Section>
      <Section title="Audit trail">{audit}</Section>
      <Section title="Danger zone">
        <p className="text-sm text-muted-foreground">Deleting anonymises the account for good.</p>
        {act("delete", "Delete account…", <Icons.delete aria-hidden className="size-4" />, true)}
      </Section>
    </div>
  );
}

function LiveAudit({ id, version }: { id: number; version: number }) {
  const list = usePaged((c) => userAudit(id, c), `audit:${id}:${version}`);
  if (list.first.state === "loading") return <SkeletonRows rows={2} label="Loading audit trail" />;
  if (list.first.state === "error") return <ErrorState message={list.first.error.message} onRetry={list.reload} />;
  return <><AuditTimeline items={list.items} /><LoadMore next={list.next} busy={list.busy} error={list.moreError} onMore={list.more} /></>;
}

/** Right-hand sheet for user `id` (null = closed); `version` bumps after an action so it reloads. */
export function UserSheet({ id, me, ask, version, onClose }: { id: number | null; me: Me | null; ask: Ask; version: number; onClose: () => void }) {
  const d = useAsync(() => (id === null ? Promise.resolve(null) : getDevUser(id)), `user:${id}`, version);
  const title = d.state === "ready" && d.data ? d.data.user.displayName ?? `@${d.data.user.handle}` : "User";
  return (
    <Modal open={id !== null} onClose={onClose} label="User details" side="right" className="overflow-y-auto">
      <SheetHeader title={title} sub="User details" onClose={onClose} />
      {d.state === "loading" && <div className="p-5"><SkeletonRows rows={4} /></div>}
      {d.state === "error" && <div className="p-5"><ErrorState message={d.error.message} /></div>}
      {d.state === "ready" && d.data && <UserSheetBody d={d.data} me={me} ask={ask} audit={<LiveAudit id={d.data.user.id} version={version} />} />}
    </Modal>
  );
}
