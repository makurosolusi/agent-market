import {
  Activity, Check, MessagesSquare, Square, Undo2, WifiOff, Flag as ReportFlag, SendHorizontal, ArrowLeft, ArrowRight, Archive, ArchiveRestore, ArrowDown, ArrowUp, Ban, ChevronsUpDown, CircleAlert, CircleCheck, Clock, Copy, Download, Ellipsis, Eye, EyeOff, FilePen,
  Hammer, Inbox, Info, KeyRound, LayoutDashboard, ListChecks, Lock, LogIn, LogOut, Flag, Handshake, History, Pencil, RotateCw, ScrollText, Star, Tags, ToggleRight, Users, ListOrdered, Sparkles, Wrench, FileText, ClipboardCheck, Bot, Plus, Search, ChevronDown, X, Rocket, Save, Settings, Share2, Shield, ShieldAlert, ShieldCheck, Smile, SquareTerminal, Store,
  Trash2, TriangleAlert, User, UserPlus,
  type LucideIcon,
} from "lucide-react";
import type { RiskLevel } from "@/lib/tool.risk.ts";

/**
 * App concept -> lucide icon (the shadcn/ui icon library). Chrome only: bots keep their BotFace.
 * Every export is a lucide component; render with `className="size-4" aria-hidden` next to text.
 */
export const Icons = {
  // navigation
  market: Store, build: Hammer, profile: User, admin: Shield, dev: SquareTerminal, faces: Smile,
  // actions
  edit: Pencil, star: Star, archive: Archive, unarchive: ArchiveRestore, delete: Trash2, view: Eye, hide: EyeOff, copy: Copy, share: Share2, download: Download,
  publish: Rocket, save: Save, retry: RotateCw, signIn: LogIn, signOut: LogOut, settings: Settings, more: Ellipsis,
  // statuses and messages
  published: CircleCheck, draft: FilePen, review: Clock, archived: Archive, banned: Ban, error: CircleAlert, warning: TriangleAlert, info: Info,
  // sort indicators and empty lists
  report: ReportFlag, send: SendHorizontal, back: ArrowLeft, next: ArrowRight, down: ChevronDown, close: X, add: Plus, search: Search,
  // assistant chat
  stop: Square, undo: Undo2, offline: WifiOff, chat: MessagesSquare, check: Check, assist: Sparkles, tool: Wrench,
  sortNone: ChevronsUpDown, sortAsc: ArrowUp, sortDesc: ArrowDown, empty: Inbox,
} as const satisfies Record<string, LucideIcon>;

/** Icon beside a bot or account status label (the chip text always stays, so colour and icon never carry the meaning alone). */
export const STATUS_ICON: Record<string, LucideIcon> = {
  Draft: Icons.draft, "In review": Icons.review, Published: Icons.published, Unlisted: EyeOff, Archived: Icons.archived,
  Revoked: Icons.banned, Banned: Icons.banned, Suspended: Icons.banned, Deleted: Icons.delete,
};

/** Icon per tool risk level: ok (low), caution (medium), alert (high). */
export const RISK_ICON: Record<RiskLevel, LucideIcon> = { low: ShieldCheck, medium: ShieldAlert, high: TriangleAlert };


/** Icon beside a message of the given kind (`aria-hidden`; the text carries the meaning). */
export const NOTICE_ICON = { ok: Icons.published, error: Icons.error, warning: Icons.warning, info: Icons.info } as const;

/** Icon per top-level path (header nav, footer, account menu). */
export const NAV_ICON: Record<string, LucideIcon> = {
  "/market": Icons.market, "/build": Icons.build, "/profile": Icons.profile, "/profile/bots": Bot, "/divisions": Users, "/admin": Icons.admin, "/dev": Icons.dev,
  "/faces": Icons.faces, "/about": Icons.info, "/about#privacy": Lock,
};

/** Icon per /profile tab path. */
export const PROFILE_TAB_ICON: Record<string, LucideIcon> = {
  "/profile": LayoutDashboard, "/profile/bots": Bot, "/profile/packs": Users, "/profile/hires": Handshake, "/profile/tokens": KeyRound, "/profile/privacy": Lock,
};

/** Icon per /admin and /dev section path (for the staff sub-navigation). */
export const STAFF_NAV_ICON: Record<string, LucideIcon> = {
  "/admin": LayoutDashboard, "/admin/queue": ListChecks, "/admin/reports": Flag, "/admin/audit": History, "/admin/featured": Star,
  "/admin/categories": Tags, "/admin/settings": Settings,
  "/dev/users": Users, "/dev/team": UserPlus, "/dev/logs": ScrollText, "/dev/system": Activity, "/dev/flags": ToggleRight,
};

/** Icon per builder step. */
export const STEP_ICON = { start: Sparkles, identity: Smile, job: ClipboardCheck, instructions: FileText, tools: Wrench, review: Rocket } as const satisfies Record<string, LucideIcon>;

/** Icon per action in a bot's "..." menu. */
export const BOT_ACTION_ICON: Record<string, LucideIcon> = {
  edit: Icons.edit, versions: ListOrdered, view: Icons.view, copy: Icons.copy, archive: Icons.archive, unarchive: Icons.unarchive, delete: Icons.delete,
};
