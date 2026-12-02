import { useState } from "react";
import type { Me } from "@/lib/account.client.ts";
import { navigate, pathHref, type Route } from "@/lib/path.route.ts";
import { shortDate } from "@/lib/format.ts";
import { useAsync } from "@/lib/use.async.ts";
import { LogPanel } from "@/components/mod.panels.tsx";
import { EmptyState, ErrorState } from "@/components/state.views.tsx";
import { addTeamMember, listDevUsers, listInvites, removeInvite, userAction, userAudit, usePaged, type DevUser, type UserAction, type UserRole } from "@/pages/admin/staff.client.ts";
import { BTN, BTN_DANGER, BTN_PRIMARY, ConfirmDialog, INPUT, LoadMore, Notice, Skeleton, type ConfirmSpec } from "@/pages/admin/staff.layout.tsx";

type Msg = { ok: boolean; text: string } | null;
const ROLE_LABEL: Record<UserRole, string> = { user: "User", admin: "Admin", super_admin: "Super admin" };
const STATUS_STYLE: Record<DevUser["status"], string> = { active: "", banned: "text-danger", deactivated: "text-muted-foreground" };

/** The confirm dialog for one action on one user; names the target and asks for a reason or the typed handle where it matters. */
export function confirmFor(u: DevUser, action: UserAction, run: (body?: { reason?: string; role?: UserRole }) => void, role?: UserRole): ConfirmSpec {
  const who = `@${u.handle}`;
  switch (action) {
    case "ban": return { title: `Ban ${who}?`, body: "They are signed out everywhere, their API tokens stop working, their agents are unlisted and their reviews and comments hidden.", confirmLabel: "Ban", reason: "required", danger: true, onConfirm: (reason) => run({ reason }) };
    case "unban": return { title: `Unban ${who}?`, body: "They can sign in again. Unlisted agents and hidden content stay as they are.", confirmLabel: "Unban", reason: "optional", onConfirm: (reason) => run({ reason }) };
    case "deactivate": return { title: `Deactivate ${who}?`, body: "They are signed out and cannot sign in; their content stays.", confirmLabel: "Deactivate", reason: "optional", danger: true, onConfirm: (reason) => run({ reason }) };
    case "reactivate": return { title: `Reactivate ${who}?`, body: "They can sign in again.", confirmLabel: "Reactivate", onConfirm: () => run() };
    case "delete": return { title: `Delete ${who}?`, body: "The account is anonymised for good; their agents and posts remain as “deleted user”. This cannot be undone.", confirmLabel: "Delete account", reason: "optional", typeToConfirm: u.handle, danger: true, onConfirm: (reason) => run({ reason }) };
    case "signout": return { title: `Sign ${who} out everywhere?`, body: "Every session of this account ends now. API tokens keep working.", confirmLabel: "Sign out everywhere", onConfirm: () => run() };
    case "role": return { title: `Make ${who} ${ROLE_LABEL[role!].toLowerCase()}?`, body: "Role changes sign them out everywhere and revoke their API tokens.", confirmLabel: "Change role", onConfirm: () => run({ role }) };
  }
}

/** Actions offered for a user, depending on status; the server still applies every rule (last super admin, admins vs super admins). */
function UserActions({ u, me, ask }: { u: DevUser; me: Me | null; ask: (action: UserAction, role?: UserRole) => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      <label className="text-sm font-medium">Role
        <select value={u.role} onChange={(e) => ask("role", e.target.value as UserRole)} className={`${INPUT} mt-0`} aria-label={`Role of ${u.handle}`}>
          {Object.entries(ROLE_LABEL).map(([r, l]) => <option key={r} value={r}>{l}</option>)}
        </select>
      </label>
      {u.status === "banned" ? <button type="button" className={BTN} onClick={() => ask("unban")}>Unban</button> : <button type="button" className={BTN_DANGER} onClick={() => ask("ban")}>Ban</button>}
      {u.status === "deactivated" ? <button type="button" className={BTN} onClick={() => ask("reactivate")}>Reactivate</button>
        : u.status === "active" && <button type="button" className={BTN} onClick={() => ask("deactivate")}>Deactivate</button>}
      <button type="button" className={BTN} onClick={() => ask("signout")}>Sign out everywhere</button>
      {u.id !== me?.id && <button type="button" className={BTN_DANGER} onClick={() => ask("delete")}>Delete</button>}
    </div>
  );
}

/** Drawer body: the user's audit trail from moderation_log. */
function AuditTrail({ id }: { id: number }) {
  const list = usePaged((c) => userAudit(id, c), `audit:${id}`);
  if (list.first.state === "loading") return <Skeleton />;
  if (list.first.state === "error") return <ErrorState message={list.first.error.message} onRetry={list.reload} />;
  return <><LogPanel items={list.items} /><LoadMore next={list.next} busy={list.busy} error={list.moreError} onMore={list.more} /></>;
}

/** Super admins: add an admin or super admin by email (existing account promoted now, otherwise invited). */
function TeamPanel() {
  const [n, setN] = useState(0);
  const [msg, setMsg] = useState<Msg>(null);
  const invites = useAsync(() => listInvites(), "invites", n);
  return (
    <section aria-labelledby="team-h" className="space-y-3 rounded-xl border p-4">
      <h2 id="team-h" className="font-semibold">Team</h2>
      <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const f = new FormData(form);
        setMsg(null);
        addTeamMember(String(f.get("email")).trim(), f.get("role") as "admin" | "super_admin").then(
          (r) => { form.reset(); setN((x) => x + 1); setMsg({ ok: true, text: r.how === "promoted" ? "Promoted the existing account." : "Invited: the role applies at their first Google sign-in." }); },
          (x: Error) => setMsg({ ok: false, text: x.message }),
        );
      }}>
        <label className="min-w-48 flex-1 text-sm font-medium">Email<input name="email" type="email" required autoComplete="off" className={INPUT} /></label>
        <label className="text-sm font-medium">Role<select name="role" className={INPUT}><option value="admin">Admin</option><option value="super_admin">Super admin</option></select></label>
        <button className={BTN_PRIMARY}>Add to team</button>
      </form>
      <Notice msg={msg} />
      {invites.state === "ready" && invites.data.items.length > 0 && (
        <ul className="divide-y rounded-md border text-sm">
          {invites.data.items.map((i) => (
            <li key={i.email} className="flex flex-wrap items-center gap-2 p-2">
              <span className="min-w-0 flex-1 break-all">{i.email} · {ROLE_LABEL[i.role]} · invited {shortDate(i.createdAt)}</span>
              <button type="button" className={BTN} onClick={() => removeInvite(i.email).then(() => setN((x) => x + 1), (x: Error) => setMsg({ ok: false, text: x.message }))}>Withdraw<span className="sr-only"> invite for {i.email}</span></button>
            </li>
          ))}
        </ul>
      )}
      {invites.state === "error" && <ErrorState message={invites.error.message} onRetry={() => setN((x) => x + 1)} />}
    </section>
  );
}

/** /dev/users: search + role/status filters in the URL, 50 per page, row actions behind confirm dialogs, audit drawer, team invites. */
export function UsersPanel({ route, me }: { route: Route; me: Me | null }) {
  const f = { q: route.params.get("q") ?? "", role: route.params.get("role") ?? "", status: route.params.get("status") ?? "" };
  const list = usePaged((c) => listDevUsers(f, c), `${f.q}|${f.role}|${f.status}`);
  const [confirm, setConfirm] = useState<ConfirmSpec | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [msg, setMsg] = useState<Msg>(null);
  const filter = (k: string, v: string) => navigate(pathHref("/dev/users", { ...f, [k]: v }), true);
  const ask = (u: DevUser) => (action: UserAction, role?: UserRole) =>
    setConfirm(confirmFor(u, action, (body) => {
      setMsg(null);
      userAction(u.id, action, body).then(() => { setMsg({ ok: true, text: `Done: ${action} @${u.handle}.` }); list.reload(); }, (e: Error) => setMsg({ ok: false, text: e.message }));
    }, role));

  return (
    <div className="space-y-4">
      <form role="search" className="grid gap-2 sm:grid-cols-[1fr_auto_auto]" onSubmit={(e) => { e.preventDefault(); filter("q", String(new FormData(e.currentTarget).get("q") ?? "").trim()); }}>
        <label className="text-sm font-medium">Search handle, name or email<input name="q" type="search" defaultValue={f.q} key={f.q} className={INPUT} /></label>
        <label className="text-sm font-medium">Role<select value={f.role} onChange={(e) => filter("role", e.target.value)} className={INPUT}><option value="">All</option>{Object.entries(ROLE_LABEL).map(([r, l]) => <option key={r} value={r}>{l}</option>)}</select></label>
        <label className="text-sm font-medium">Status<select value={f.status} onChange={(e) => filter("status", e.target.value)} className={INPUT}><option value="">All</option><option value="active">Active</option><option value="banned">Banned</option><option value="deactivated">Deactivated</option></select></label>
      </form>
      <Notice msg={msg} />
      {list.first.state === "loading" && <Skeleton />}
      {list.first.state === "error" && <ErrorState message={list.first.error.message} onRetry={list.reload} />}
      {list.first.state === "ready" && (list.items.length === 0 ? <EmptyState title="No users match" hint="Try a different search or clear the filters." /> : (
        <ul className="divide-y rounded-xl border bg-card">
          {list.items.map((u) => (
            <li key={u.id} className="space-y-2 p-3 text-sm">
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <span className="font-medium">@{u.handle}</span>
                {u.displayName && <span>{u.displayName}</span>}
                {u.email && <span className="break-all text-muted-foreground">{u.email}</span>}
                <span className="rounded-full border px-2 text-xs">{ROLE_LABEL[u.role]}</span>
                <span className={STATUS_STYLE[u.status]}>{u.status}{u.banReason && `: ${u.banReason}`}</span>
                <span className="text-muted-foreground">joined {shortDate(u.createdAt)}{u.lastLoginAt && ` · last sign-in ${shortDate(u.lastLoginAt)}`}</span>
              </div>
              <UserActions u={u} me={me} ask={ask(u)} />
              <button type="button" aria-expanded={open === u.id} className="min-h-11 text-sm underline" onClick={() => setOpen(open === u.id ? null : u.id)}>{open === u.id ? "Hide" : "Show"} audit trail<span className="sr-only"> for @{u.handle}</span></button>
              {open === u.id && <AuditTrail id={u.id} />}
            </li>
          ))}
        </ul>
      ))}
      <LoadMore next={list.next} busy={list.busy} error={list.moreError} onMore={list.more} />
      <TeamPanel />
      <ConfirmDialog spec={confirm} onClose={() => setConfirm(null)} />
    </div>
  );
}
