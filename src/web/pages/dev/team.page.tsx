/** /dev › Team & invites: admins and super admins, pending invites with revoke, and the "Invite member" dialog. */
import { useState } from "react";
import type { Me } from "@/lib/account.client.ts";
import { relativeTime, shortDate } from "@/lib/format.ts";
import { Icons } from "@/lib/icons.ts";
import { useAsync } from "@/lib/use.async.ts";
import { cn } from "@/lib/cn.ts";
import { EmptyState, ErrorState } from "@/components/state.views.tsx";
import { addTeamMember, listTeam, removeInvite, type DevUser, type Invite } from "@/pages/admin/staff.client.ts";
import { BTN, BTN_PRIMARY, ConfirmDialog, INPUT, type ConfirmSpec } from "@/pages/admin/staff.layout.tsx";
import { ConsoleShell } from "@/pages/admin/console.shell.tsx";
import { Badge, BTN_SM, Modal, SheetHeader, SkeletonRows, toast, toastError } from "@/pages/admin/console.ui.tsx";
import { ROLE_HINT, ROLE_LABEL, ROLE_TONE, STATUS_LABEL, STATUS_TONE } from "./user.actions.tsx";
import { Avatar } from "./user.sheet.tsx";

type TeamRole = "admin" | "super_admin";
const TEAM_ROLES: TeamRole[] = ["admin", "super_admin"];
const TH = "px-3 py-2.5 text-left text-xs font-medium text-muted-foreground";

/** Email + role (with what each role may do); an existing account is promoted at once, otherwise invited. */
export function InviteForm({ onDone, onCancel }: { onDone: () => void; onCancel: () => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <form className="space-y-4 p-5" onSubmit={(e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      setBusy(true);
      addTeamMember(String(f.get("email")).trim(), f.get("role") as TeamRole).then((r) => {
        toast(r.how === "promoted" ? "That account already existed and was promoted." : "Invite saved: the role applies at their first Google sign-in.");
        onDone();
      }, toastError).finally(() => setBusy(false));
    }}>
      <label className="block text-sm font-medium">Email<input name="email" type="email" required autoFocus autoComplete="off" placeholder="name@company.com" className={INPUT} /></label>
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">Role</legend>
        {TEAM_ROLES.map((r, i) => (
          <label key={r} className="flex cursor-pointer gap-3 rounded-lg border p-3 text-sm has-[:checked]:border-brand has-[:checked]:bg-brand/5">
            <input type="radio" name="role" value={r} defaultChecked={i === 0} className="mt-0.5 size-4" />
            <span><span className="block font-medium">{ROLE_LABEL[r]}</span><span className="block text-muted-foreground">{ROLE_HINT[r]}</span></span>
          </label>
        ))}
      </fieldset>
      <div className="flex justify-end gap-2">
        <button type="button" className={BTN} onClick={onCancel}>Cancel</button>
        <button className={BTN_PRIMARY} disabled={busy}>{busy ? "Sending…" : "Send invite"}</button>
      </div>
    </form>
  );
}

/** Members and invites tables (cards on phones). */
export function TeamView({ members, invites, me, onRevoke }: { members: DevUser[]; invites: Invite[]; me: Me | null; onRevoke: (i: Invite) => void }) {
  return (
    <div className="space-y-8">
      <section aria-labelledby="members-h" className="space-y-3">
        <h2 id="members-h" className="font-semibold">Members <span className="font-normal text-muted-foreground">({members.length})</span></h2>
        <ul className="divide-y rounded-xl border bg-card">
          {members.map((u) => (
            <li key={u.id} className="flex flex-wrap items-center gap-3 p-3 text-sm">
              <Avatar u={u} />
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{u.displayName ?? u.handle}{u.id === me?.id && <span className="font-normal text-muted-foreground"> (you)</span>}</p>
                <p className="truncate text-xs text-muted-foreground">@{u.handle}{u.email && ` · ${u.email}`}</p>
              </div>
              <Badge tone={ROLE_TONE[u.role]}>{ROLE_LABEL[u.role]}</Badge>
              {u.status !== "active" && <Badge tone={STATUS_TONE[u.status]}>{STATUS_LABEL[u.status]}</Badge>}
              <span className="hidden w-32 text-right text-xs text-muted-foreground sm:block">{u.lastLoginAt ? `Signed in ${relativeTime(u.lastLoginAt)}` : "Never signed in"}</span>
              <a href={`/dev/users?user=${u.id}`} className={BTN_SM}>Manage<span className="sr-only"> @{u.handle}</span></a>
            </li>
          ))}
        </ul>
      </section>
      <section aria-labelledby="invites-h" className="space-y-3">
        <h2 id="invites-h" className="font-semibold">Pending invites <span className="font-normal text-muted-foreground">({invites.length})</span></h2>
        {invites.length === 0 ? <EmptyState title="No pending invites" hint="Invite someone by email; the role applies when they first sign in with Google." /> : (
          <>
            <div className="hidden overflow-x-auto rounded-xl border bg-card sm:block">
              <table className="w-full text-sm">
                <caption className="sr-only">Pending invites</caption>
                <thead className="border-b bg-muted/40"><tr><th scope="col" className={TH}>Email</th><th scope="col" className={TH}>Role</th><th scope="col" className={TH}>Invited by</th><th scope="col" className={TH}>Date</th><th scope="col" className={TH}><span className="sr-only">Actions</span></th></tr></thead>
                <tbody className="divide-y">
                  {invites.map((i) => (
                    <tr key={i.email}>
                      <td className="px-3 py-2.5 break-all">{i.email}</td>
                      <td className="px-3 py-2.5"><Badge tone={ROLE_TONE[i.role]}>{ROLE_LABEL[i.role]}</Badge></td>
                      <td className="px-3 py-2.5 text-muted-foreground">{i.invitedByHandle ? `@${i.invitedByHandle}` : "—"}</td>
                      <td className="px-3 py-2.5 text-muted-foreground"><time dateTime={i.createdAt}>{shortDate(i.createdAt)}</time></td>
                      <td className="px-3 py-2.5 text-right"><button type="button" className={cn(BTN_SM, "text-danger")} onClick={() => onRevoke(i)}>Revoke<span className="sr-only"> invite for {i.email}</span></button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ul aria-label="Pending invites" className="divide-y rounded-xl border bg-card sm:hidden">
              {invites.map((i) => (
                <li key={i.email} className="flex items-center gap-3 p-3 text-sm">
                  <div className="min-w-0 flex-1"><p className="break-all font-medium">{i.email}</p><p className="text-xs text-muted-foreground">{ROLE_LABEL[i.role]} · by {i.invitedByHandle ? `@${i.invitedByHandle}` : "—"} · {shortDate(i.createdAt)}</p></div>
                  <button type="button" className={cn(BTN_SM, "text-danger")} onClick={() => onRevoke(i)}>Revoke<span className="sr-only"> invite for {i.email}</span></button>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
    </div>
  );
}

/** Confirm for withdrawing an invite. */
export const revokeConfirm = (i: Invite, run: () => void): ConfirmSpec =>
  ({ title: `Revoke the invite for ${i.email}?`, body: `They will not become ${ROLE_LABEL[i.role].toLowerCase()} when they sign in. You can invite them again later.`, confirmLabel: "Revoke invite", danger: true, onConfirm: run });

export function TeamPage({ me }: { me: Me | null }) {
  const [n, setN] = useState(0);
  const [inviting, setInviting] = useState(false);
  const [confirm, setConfirm] = useState<ConfirmSpec | null>(null);
  const team = useAsync(() => listTeam(), "team", n);
  const reload = () => setN((x) => x + 1);
  const revoke = (i: Invite) => setConfirm(revokeConfirm(i, () => removeInvite(i.email).then(() => { toast(`Invite for ${i.email} revoked.`); reload(); }, toastError)));
  return (
    <ConsoleShell me={me} current="/dev/team" actions={<button type="button" className={cn(BTN_SM, "min-h-11 md:min-h-10 bg-primary text-primary-foreground hover:bg-primary/90")} onClick={() => setInviting(true)}><Icons.add aria-hidden className="size-4" />Invite member</button>}>
      {team.state === "loading" && <SkeletonRows rows={4} label="Loading team" />}
      {team.state === "error" && <ErrorState message={team.error.message} onRetry={reload} />}
      {team.state === "ready" && <TeamView members={team.data.members} invites={team.data.items} me={me} onRevoke={revoke} />}
      <Modal open={inviting} onClose={() => setInviting(false)} label="Invite member">
        <SheetHeader title="Invite member" sub="Give someone admin or super admin access." onClose={() => setInviting(false)} />
        <InviteForm onCancel={() => setInviting(false)} onDone={() => { setInviting(false); reload(); }} />
      </Modal>
      <ConfirmDialog spec={confirm} onClose={() => setConfirm(null)} />
    </ConsoleShell>
  );
}
