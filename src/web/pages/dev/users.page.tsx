/** /dev › Users: a data table with search, role/status facets, sort, pages, bulk actions, a row menu and a detail sheet. */
import { useEffect, useState } from "react";
import { LogOut, UserX } from "lucide-react";
import type { Me } from "@/lib/account.client.ts";
import { navigate, pathHref, type Route } from "@/lib/path.route.ts";
import { relativeTime, shortDate } from "@/lib/format.ts";
import { Icons } from "@/lib/icons.ts";
import { useAsync } from "@/lib/use.async.ts";
import { cn } from "@/lib/cn.ts";
import { EmptyState, ErrorState } from "@/components/state.views.tsx";
import { listDevUsers, userAction, USER_SORTS, type DevUser, type UserAction, type UserPage, type UserRole, type UserStatus } from "@/pages/admin/staff.client.ts";
import { ConfirmDialog, INPUT, type ConfirmSpec } from "@/pages/admin/staff.layout.tsx";
import { ConsoleShell } from "@/pages/admin/console.shell.tsx";
import { ActionMenu, Badge, BTN_SM, ICON_BTN, SkeletonRows, Tip, toast, toastError } from "@/pages/admin/console.ui.tsx";
import { BULK_LABEL, bulkConfirm, confirmFor, DONE, ROLE_LABEL, ROLE_TONE, rowMenu, selfLock, STATUS_LABEL, STATUS_TONE, type BulkAction } from "./user.actions.tsx";
import { Avatar, UserSheet } from "./user.sheet.tsx";

export const PAGE_SIZES = [10, 25, 50] as const;
const DEFAULT_SIZE = 25;
const SEARCH_DEBOUNCE_MS = 300;
export interface UserFilters { q: string; role: string; status: string; sort: string; page: number; size: number }

/** Filters from the URL (?q=&role=&status=&sort=&page=&size=), with defaults. */
export function filtersOf(p: URLSearchParams): UserFilters {
  const size = Number(p.get("size"));
  return { q: p.get("q") ?? "", role: p.get("role") ?? "", status: p.get("status") ?? "", sort: p.get("sort") ?? "-joined", page: Math.max(1, Number(p.get("page")) || 1), size: (PAGE_SIZES as readonly number[]).includes(size) ? size : DEFAULT_SIZE };
}
/** The /dev/users URL for filters; defaults are left out, and any filter change goes back to page 1. */
export const usersHref = (f: UserFilters, extra: Record<string, string | undefined> = {}) => pathHref("/dev/users", {
  q: f.q, role: f.role, status: f.status, sort: f.sort === "-joined" ? undefined : f.sort, page: f.page > 1 ? String(f.page) : undefined,
  size: f.size === DEFAULT_SIZE ? undefined : String(f.size), ...extra,
});

function Chip({ on, label, n, onClick }: { on: boolean; label: string; n: number; onClick: () => void }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick}
      className={cn("inline-flex min-h-11 md:min-h-9 items-center gap-1.5 rounded-full border px-3 text-sm hover:bg-surface-hover", on && "border-brand bg-brand/10 text-foreground")}>
      {label}<span className="rounded-full bg-muted px-1.5 text-xs tabular-nums text-muted-foreground">{n}</span>
    </button>
  );
}

/** Search box, role and status facet chips with counts, sort. */
export function UsersToolbar({ f, facets, set }: { f: UserFilters; facets: UserPage["facets"] | null; set: (p: Partial<UserFilters>) => void }) {
  const [q, setQ] = useState(f.q);
  useEffect(() => setQ(f.q), [f.q]);
  useEffect(() => {
    if (q === f.q) return;
    const t = setTimeout(() => set({ q: q.trim() }), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [q]);
  const filtered = f.q || f.role || f.status;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div role="search" className="relative min-w-0 flex-1 basis-60">
          <Icons.search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search handle, name or email" placeholder="Search handle, name or email" className={cn(INPUT, "mt-0 min-h-11 md:min-h-10 pl-9")} />
        </div>
        <label className="flex items-center gap-2 text-sm text-muted-foreground">Sort
          <select value={f.sort} onChange={(e) => set({ sort: e.target.value })} className={cn(INPUT, "mt-0 min-h-11 md:min-h-10 w-auto text-foreground")}>
            {Object.entries(USER_SORTS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div role="group" aria-label="Filter by role" className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs font-medium text-muted-foreground">Role</span>
          {(Object.keys(ROLE_LABEL) as UserRole[]).map((r) => <Chip key={r} on={f.role === r} label={ROLE_LABEL[r]} n={facets?.role[r] ?? 0} onClick={() => set({ role: f.role === r ? "" : r })} />)}
        </div>
        <div role="group" aria-label="Filter by status" className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs font-medium text-muted-foreground">Status</span>
          {(Object.keys(STATUS_LABEL) as UserStatus[]).map((s) => <Chip key={s} on={f.status === s} label={STATUS_LABEL[s]} n={facets?.status[s] ?? 0} onClick={() => set({ status: f.status === s ? "" : s })} />)}
        </div>
        {filtered && <button type="button" onClick={() => { setQ(""); set({ q: "", role: "", status: "" }); }} className="min-h-11 md:min-h-9 text-sm text-muted-foreground underline hover:text-foreground">Clear filters</button>}
      </div>
    </div>
  );
}

/** "Showing 1–25 of 58", page size, previous / next. */
export function Pagination({ f, total, set }: { f: UserFilters; total: number; set: (p: Partial<UserFilters>) => void }) {
  const pages = Math.max(1, Math.ceil(total / f.size));
  const from = total ? (f.page - 1) * f.size + 1 : 0;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
      <p className="text-muted-foreground" aria-live="polite">Showing {from}–{Math.min(total, f.page * f.size)} of {total}</p>
      <div className="flex items-center gap-2">
        <label className="flex items-center gap-2 text-muted-foreground">Rows per page
          <select value={f.size} onChange={(e) => set({ size: Number(e.target.value) })} className={cn(INPUT, "mt-0 min-h-11 md:min-h-9 w-auto text-foreground")}>
            {PAGE_SIZES.map((s) => <option key={s}>{s}</option>)}
          </select>
        </label>
        <span className="tabular-nums">Page {Math.min(f.page, pages)} of {pages}</span>
        <button type="button" className={cn(ICON_BTN, "border")} disabled={f.page <= 1} onClick={() => set({ page: f.page - 1 })} aria-label="Previous page"><Icons.back aria-hidden className="size-4" /></button>
        <button type="button" className={cn(ICON_BTN, "border")} disabled={f.page >= pages} onClick={() => set({ page: f.page + 1 })} aria-label="Next page"><Icons.next aria-hidden className="size-4" /></button>
      </div>
    </div>
  );
}

interface TableProps {
  data: UserPage; me: Me | null; selected: Set<number>; onSelect: (ids: number[], on: boolean) => void;
  open: (id: number) => void; ask: (u: DevUser, a: UserAction) => void;
}

/** The users as a table from `md` up and as cards below (375 px); a row click opens the detail sheet. */
export function UsersTable({ data, me, selected, onSelect, open, ask }: TableProps) {
  const pickable = data.items.filter((u) => u.id !== me?.id);
  const all = pickable.length > 0 && pickable.every((u) => selected.has(u.id));
  const check = (u: DevUser) => {
    const why = selfLock(u, me, "ban") && "This is you; bulk actions skip your own account.";
    return (
      <Tip text={why}>{(tip) => (
        <input type="checkbox" aria-label={`Select @${u.handle}`} aria-describedby={tip} disabled={!!why} checked={selected.has(u.id)}
          onClick={(e) => e.stopPropagation()} onChange={(e) => onSelect([u.id], e.target.checked)} className="size-4" />
      )}</Tip>
    );
  };
  const menu = (u: DevUser) => <ActionMenu label={`Actions for @${u.handle}`} items={rowMenu(u, me, data.activeSuperAdmins, (a) => ask(u, a), () => open(u.id))} />;
  const who = (u: DevUser) => (
    <div className="flex min-w-0 items-center gap-3">
      <Avatar u={u} />
      <div className="min-w-0">
        <p className="flex min-w-0 items-baseline gap-1.5">
          <button type="button" onClick={(e) => { e.stopPropagation(); open(u.id); }} className="truncate text-left font-medium hover:underline">{u.displayName ?? u.handle}</button>
          <span className="truncate text-xs text-muted-foreground">@{u.handle}</span>{u.id === me?.id && <Badge>you</Badge>}
        </p>
        <p className="truncate text-xs text-muted-foreground">{u.email ?? "No email"}</p>
      </div>
    </div>
  );
  const last = (u: DevUser) => (u.lastLoginAt ? <time dateTime={u.lastLoginAt} title={u.lastLoginAt}>{relativeTime(u.lastLoginAt)}</time> : <span className="text-muted-foreground">Never</span>);
  const th = "px-3 py-2.5 text-left text-xs font-medium text-muted-foreground";
  return (
    <>
      <div className="hidden overflow-x-auto rounded-xl border bg-card md:block">
        <table className="w-full text-sm">
          <caption className="sr-only">Users</caption>
          <thead className="border-b bg-muted/40">
            <tr>
              <th scope="col" className={cn(th, "w-10")}><input type="checkbox" aria-label="Select all on this page" checked={all} disabled={!pickable.length} onChange={(e) => onSelect(pickable.map((u) => u.id), e.target.checked)} className="size-4" /></th>
              <th scope="col" className={th}>User</th><th scope="col" className={th}>Role</th><th scope="col" className={th}>Status</th>
              <th scope="col" className={th}>Joined</th><th scope="col" className={th}>Last sign-in</th><th scope="col" className={cn(th, "text-right")}>Bots</th>
              <th scope="col" className={th}><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {data.items.map((u) => (
              <tr key={u.id} onClick={() => open(u.id)} data-selected={selected.has(u.id)} className="cursor-pointer hover:bg-surface-hover data-[selected=true]:bg-brand/5">
                <td className="px-3 py-2.5">{check(u)}</td>
                <td className="max-w-72 px-3 py-2.5">{who(u)}</td>
                <td className="px-3 py-2.5"><Badge tone={ROLE_TONE[u.role]}>{ROLE_LABEL[u.role]}</Badge></td>
                <td className="px-3 py-2.5"><Badge tone={STATUS_TONE[u.status]}>{STATUS_LABEL[u.status]}</Badge></td>
                <td className="px-3 py-2.5 whitespace-nowrap text-muted-foreground"><time dateTime={u.createdAt}>{shortDate(u.createdAt)}</time></td>
                <td className="px-3 py-2.5 whitespace-nowrap">{last(u)}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{u.bots ?? 0}</td>
                <td className="px-2 py-1.5 text-right">{menu(u)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul aria-label="Users" className="divide-y rounded-xl border bg-card md:hidden">
        {data.items.map((u) => (
          <li key={u.id} onClick={() => open(u.id)} className="flex gap-3 p-3">
            <div className="pt-2">{check(u)}</div>
            <div className="min-w-0 flex-1 space-y-1.5">
              {who(u)}
              <div className="flex flex-wrap gap-1.5"><Badge tone={ROLE_TONE[u.role]}>{ROLE_LABEL[u.role]}</Badge><Badge tone={STATUS_TONE[u.status]}>{STATUS_LABEL[u.status]}</Badge></div>
              <p className="text-xs text-muted-foreground">Joined {shortDate(u.createdAt)} · last sign-in {u.lastLoginAt ? relativeTime(u.lastLoginAt) : "never"} · {u.bots ?? 0} bots</p>
            </div>
            {menu(u)}
          </li>
        ))}
      </ul>
    </>
  );
}

/** Runs `action` on each user in turn; one toast with how many worked and the first failure. */
async function runBulk(users: DevUser[], action: BulkAction, body?: { reason?: string }): Promise<void> {
  let done = 0;
  let firstError = "";
  for (const u of users) {
    try { await userAction(u.id, action, body); done++; } catch (e) { firstError ||= `@${u.handle}: ${(e as Error).message}`; }
  }
  if (firstError) toast(`${BULK_LABEL[action]}: ${done} of ${users.length} done. ${firstError}`, false);
  else toast(`${BULK_LABEL[action]}: ${done} user${done === 1 ? "" : "s"} done.`);
}

export function UsersPage({ route, me }: { route: Route; me: Me | null }) {
  const f = filtersOf(route.params);
  const openId = Number(route.params.get("user")) || null;
  const [n, setN] = useState(0);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [confirm, setConfirm] = useState<ConfirmSpec | null>(null);
  const list = useAsync(() => listDevUsers({ q: f.q, role: f.role, status: f.status, sort: f.sort, page: f.page, limit: f.size }), usersHref(f), n);
  const [last, setLast] = useState<UserPage | null>(null);
  useEffect(() => { if (list.state === "ready") setLast(list.data); }, [list]);
  const set = (p: Partial<UserFilters>) => { setSelected(new Set()); navigate(usersHref({ ...f, page: 1, ...p }, { user: openId ? String(openId) : undefined }), true); };
  const open = (id: number | null) => navigate(usersHref(f, { user: id ? String(id) : undefined }), true);
  const refresh = () => setN((x) => x + 1);
  const ask = (u: DevUser, action: UserAction, role?: UserRole) => setConfirm(confirmFor(u, action, (body) => {
    userAction(u.id, action, body).then(() => {
      toast(action === "role" ? `@${u.handle} is now ${ROLE_LABEL[body!.role!].toLowerCase()}.` : `@${u.handle} ${DONE[action]}.`);
      if (action === "delete") open(null);
      refresh();
    }, toastError);
  }, last?.activeSuperAdmins ?? Infinity, role));
  const chosen = (last?.items ?? []).filter((u) => selected.has(u.id));
  const bulk = (a: BulkAction) => setConfirm(bulkConfirm(chosen.length, a, (body) => {
    void runBulk(chosen, a, body).then(() => { setSelected(new Set()); refresh(); });
  }));
  const data = list.state === "ready" ? list.data : last;

  return (
    <ConsoleShell me={me} current="/dev/users" actions={<a href="/dev/team" className={cn(BTN_SM, "min-h-11 md:min-h-10 bg-primary text-primary-foreground hover:bg-primary/90")}><Icons.add aria-hidden className="size-4" />Invite member</a>}>
      <UsersToolbar f={f} facets={data?.facets ?? null} set={set} />
      {chosen.length > 0 && (
        <div role="region" aria-label="Bulk actions" className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/50 px-3 py-2 text-sm">
          <span className="font-medium">{chosen.length} selected</span>
          <button type="button" className={BTN_SM} onClick={() => bulk("signout")}><LogOut aria-hidden className="size-4" />Sign out</button>
          <button type="button" className={BTN_SM} onClick={() => bulk("deactivate")}><UserX aria-hidden className="size-4" />Deactivate</button>
          <button type="button" className={cn(BTN_SM, "border-danger/40 text-danger")} onClick={() => bulk("ban")}><Icons.banned aria-hidden className="size-4" />Ban</button>
          <button type="button" className="ml-auto min-h-11 md:min-h-9 text-muted-foreground underline" onClick={() => setSelected(new Set())}>Clear selection</button>
        </div>
      )}
      {!data && list.state === "loading" && <SkeletonRows rows={6} label="Loading users" />}
      {list.state === "error" && <ErrorState message={list.error.message} onRetry={refresh} />}
      {data && (data.items.length === 0
        ? <EmptyState title="No users match" hint="Try a different search or clear the filters." />
        : <div aria-busy={list.state === "loading"} className={cn(list.state === "loading" && "opacity-60")}>
            <UsersTable data={data} me={me} selected={selected} open={open} ask={ask}
              onSelect={(ids, on) => setSelected((s) => { const c = new Set(s); for (const id of ids) on ? c.add(id) : c.delete(id); return c; })} />
          </div>)}
      {data && data.total > 0 && <Pagination f={f} total={data.total} set={(p) => set({ ...f, ...p, page: p.page ?? 1 })} />}
      <UserSheet id={openId} me={me} ask={ask} version={n} onClose={() => open(null)} />
      <ConfirmDialog spec={confirm} onClose={() => setConfirm(null)} />
    </ConsoleShell>
  );
}
