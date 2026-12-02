/** What can be done to a user from /dev › Users: confirm dialogs, lock-out and last-super-admin guards, the row menu. */
import { LogOut, ShieldHalf, UserCheck, UserX } from "lucide-react";
import type { Me } from "@/lib/account.client.ts";
import { Icons } from "@/lib/icons.ts";
import type { DevUser, UserAction, UserRole, UserStatus } from "@/pages/admin/staff.client.ts";
import type { ConfirmSpec } from "@/pages/admin/staff.layout.tsx";
import type { MenuItem, Tone } from "@/pages/admin/console.ui.tsx";

export const ROLE_LABEL: Record<UserRole, string> = { user: "User", admin: "Admin", super_admin: "Super admin" };
export const ROLE_HINT: Record<UserRole, string> = {
  user: "Publishes and hires bots. No access to the console.",
  admin: "Moderates: review queue, reports, featured, categories and site settings.",
  super_admin: "Everything admins do, plus users, team, logs, system and flags.",
};
export const ROLE_TONE: Record<UserRole, Tone> = { user: "neutral", admin: "brand", super_admin: "warn" };
export const STATUS_LABEL: Record<UserStatus, string> = { active: "Active", deactivated: "Deactivated", banned: "Banned" };
export const STATUS_TONE: Record<UserStatus, Tone> = { active: "ok", deactivated: "neutral", banned: "danger" };

type Body = { reason?: string; role?: UserRole };
const SELF: Partial<Record<UserAction, string>> = {
  ban: "You can't ban your own account.",
  deactivate: "You can't deactivate your own account.",
  delete: "You can't delete your own account here.",
  role: "Another super admin has to change your role.",
  signout: "This would sign you out too; use Sign out in the account menu.",
};

/** Why `me` may not run `action` on their own account (it would lock them out), or null. */
export const selfLock = (u: DevUser, me: Pick<Me, "id"> | null, action: UserAction): string | null => (me && u.id === me.id ? SELF[action] ?? null : null);

/** Why removing super admin power from `u` (demote to `next`, ban, deactivate, delete) is refused, or null. */
export function lastSuperAdmin(u: DevUser, activeSuperAdmins: number, next?: UserRole): string | null {
  if (u.role !== "super_admin" || u.status !== "active" || activeSuperAdmins > 1 || next === "super_admin") return null;
  return `@${u.handle} is the only active super admin. Make someone else a super admin first; otherwise nobody could manage users, flags or the system.`;
}

/** The first rule that blocks `action` on `u`, or null when it may go ahead (the server checks again). */
export const blockFor = (u: DevUser, me: Pick<Me, "id"> | null, action: UserAction, activeSuperAdmins: number): string | null =>
  selfLock(u, me, action) ?? (action === "ban" || action === "deactivate" || action === "delete" ? lastSuperAdmin(u, activeSuperAdmins) : null);

/** The confirm dialog for one action on one user; names the target and asks for a reason, a role or the typed handle where it matters. */
export function confirmFor(u: DevUser, action: UserAction, run: (body?: Body) => void, activeSuperAdmins = Infinity, role?: UserRole): ConfirmSpec {
  const who = `@${u.handle}`;
  switch (action) {
    case "ban": return { title: `Ban ${who}?`, body: "They are signed out everywhere, their API tokens stop working, their agents are unlisted and their reviews and comments hidden.", confirmLabel: "Ban user", reason: "required", danger: true, onConfirm: (reason) => run({ reason }) };
    case "unban": return { title: `Unban ${who}?`, body: "They can sign in again. Unlisted agents and hidden content stay as they are.", confirmLabel: "Unban", reason: "optional", onConfirm: (reason) => run({ reason }) };
    case "deactivate": return { title: `Deactivate ${who}?`, body: "They are signed out and cannot sign in; their content stays.", confirmLabel: "Deactivate", reason: "optional", danger: true, onConfirm: (reason) => run({ reason }) };
    case "reactivate": return { title: `Reactivate ${who}?`, body: "They can sign in again.", confirmLabel: "Reactivate", onConfirm: () => run() };
    case "delete": return { title: `Delete ${who}?`, body: "The account is anonymised for good; their agents and posts remain as “deleted user”. This cannot be undone.", confirmLabel: "Delete account", reason: "optional", typeToConfirm: u.handle, danger: true, onConfirm: (reason) => run({ reason }) };
    case "signout": return { title: `Sign ${who} out everywhere?`, body: "Every browser session of this account ends now. API tokens keep working.", confirmLabel: "Sign out everywhere", onConfirm: () => run() };
    case "role": return {
      title: `Change the role of ${who}`, body: "A role change signs them out everywhere and revokes their API tokens.", confirmLabel: "Change role",
      choices: (Object.keys(ROLE_LABEL) as UserRole[]).map((r) => ({ value: r, label: ROLE_LABEL[r], hint: ROLE_HINT[r] })), initialChoice: u.role, defaultChoice: role,
      blockedBy: (r) => lastSuperAdmin(u, activeSuperAdmins, r as UserRole), onConfirm: (_, role) => run({ role: role as UserRole }),
    };
  }
}

export type BulkAction = "ban" | "deactivate" | "signout";
export const BULK_LABEL: Record<BulkAction, string> = { ban: "Ban", deactivate: "Deactivate", signout: "Sign out everywhere" };

/** Confirm for one action on several users at once; the count is in the title and on the button. */
export function bulkConfirm(n: number, action: BulkAction, run: (body?: Body) => void): ConfirmSpec {
  const users = `${n} user${n === 1 ? "" : "s"}`;
  const body = {
    ban: "Each is signed out everywhere, their API tokens stop working, their agents are unlisted and their reviews and comments hidden.",
    deactivate: "Each is signed out and cannot sign in; their content stays.",
    signout: "Every browser session of these accounts ends now.",
  }[action];
  return { title: `${BULK_LABEL[action]} ${users}?`, body, confirmLabel: `${BULK_LABEL[action]} ${users}`, reason: action === "ban" ? "required" : action === "deactivate" ? "optional" : undefined, danger: action !== "signout", onConfirm: (reason) => run(reason ? { reason } : undefined) };
}

/** Past-tense result for a toast. */
export const DONE: Record<UserAction, string> = { ban: "banned", unban: "unbanned", deactivate: "deactivated", reactivate: "reactivated", delete: "deleted", signout: "signed out everywhere", role: "role changed" };

/** The row "⋯" menu: every action, the ones that would lock you out or remove the last super admin inert with the reason. */
export function rowMenu(u: DevUser, me: Pick<Me, "id"> | null, activeSuperAdmins: number, ask: (a: UserAction) => void, view: () => void): MenuItem[] {
  const item = (a: UserAction, label: string, icon: MenuItem["icon"], danger = false): MenuItem =>
    ({ label, icon, danger, onSelect: () => ask(a), disabledReason: blockFor(u, me, a, activeSuperAdmins) });
  return [
    { label: "View details", icon: <Icons.view aria-hidden />, onSelect: view },
    item("role", "Change role…", <ShieldHalf aria-hidden />),
    u.status === "banned" ? item("unban", "Unban…", <UserCheck aria-hidden />) : item("ban", "Ban…", <Icons.banned aria-hidden />, true),
    u.status === "deactivated" ? item("reactivate", "Reactivate…", <UserCheck aria-hidden />) : item("deactivate", "Deactivate…", <UserX aria-hidden />, u.status === "active"),
    item("signout", "Sign out everywhere", <LogOut aria-hidden />),
    item("delete", "Delete…", <Icons.delete aria-hidden />, true),
  ];
}
