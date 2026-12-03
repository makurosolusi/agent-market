/** Chat state of the build assistant: a reducer over the server's events, undo, trimmed model history, and per-user browser storage. */
import type { Bump } from "./builder.edit.ts";
import type { BotForm, Finding } from "./builder.form.ts";
import type { AssistEvent, ChatRequest, HistoryMessage } from "./assistant.client.ts";
import { assistantErrorView } from "./assistant.error.ts";

export const UNDO_LIMIT = 10;
/** Stand-in assistant message when a turn is stopped before any text arrived (history must end with the assistant). */
/** Stand-in assistant message for a turn that failed before any text arrived. */
export const FAILED_REPLY = "(No reply: the request failed.)";
export const STOPPED_REPLY = "(Stopped by the user.)";
/** Messages of model history kept and sent (the server caps at the same number). */
export const HISTORY_LIMIT = 24;
export const CHAT_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const SAVED_ITEMS_MAX = 200;

export type ProposalStatus = "pending" | "accepted" | "rejected";
export type ChatItem =
  /** `detail`: extra text only the model gets (e.g. the checker's raw finding); the bubble shows `text`. */
  | { id: number; kind: "user"; text: string; detail?: string }
  | { id: number; kind: "assistant"; text: string; streaming?: boolean }
  | { id: number; kind: "tool"; name: string; label: string }
  | { id: number; kind: "draft"; summary: string; changed: string[]; undone?: boolean }
  | { id: number; kind: "proposal"; summary: string; changed: string[]; bump: Bump; changelog: string; form: BotForm; before: BotForm; findings: Finding[]; status: ProposalStatus }
  | { id: number; kind: "ask"; askId: string; question: string; choices: string[]; allowFree: boolean; answered?: boolean }
  | { id: number; kind: "notice"; text: string }
  | { id: number; kind: "error"; code: string; message: string; retry: boolean };

interface UndoEntry { itemId: number; form: BotForm; findings: Finding[] }

export interface ChatState {
  mode: "create" | "edit";
  items: ChatItem[];
  nextId: number;
  /** The bot as it is now (create: the draft; edit: the published form plus accepted proposals). */
  form: BotForm;
  findings: Finding[];
  /** Model history of the finished turns (what the server last returned, appended to what we sent). */
  history: HistoryMessage[];
  /** `history` as it was before the latest turn: Regenerate and Retry go back to it. */
  base: HistoryMessage[];
  /** What the running turn sends: kept history plus the new user message; the turn's result is appended to it. */
  turn: HistoryMessage[];
  busy: boolean;
  turnsLeft: number | null;
  /** Form fields the last draft changed (shown highlighted until the next message). */
  highlight: string[];
  undo: UndoEntry[];
  /** Id of the first user message the assistant still sees; the long-chat divider sits above it. */
  contextFrom: number | null;
}

export type ChatAction =
  | { type: "send"; text: string; detail?: string; regenerate?: boolean }
  | { type: "event"; event: AssistEvent }
  | { type: "stop" }
  | { type: "undo" }
  | { type: "proposal"; id: number; status: "accepted" | "rejected" }
  | { type: "clear"; form: BotForm };

export const initChat = (mode: "create" | "edit", form: BotForm): ChatState =>
  ({ mode, items: [], nextId: 1, form, findings: [], history: [], base: [], turn: [], busy: false, turnsLeft: null, highlight: [], undo: [], contextFrom: null });

const isPlainUser = (m: HistoryMessage | undefined) =>
  m?.role === "user" && (typeof m.content === "string" || !m.content.some((b) => b.type === "tool_result"));

/** Last `max` messages, starting at a user message of its own so no tool result is left without its tool call. */
export function trimHistory(messages: HistoryMessage[], max = HISTORY_LIMIT): HistoryMessage[] {
  if (messages.length <= max) return messages;
  let start = messages.length - max;
  while (start < messages.length && !isPlainUser(messages[start])) start++;
  return messages.slice(start);
}

/** The request for the turn `send` just started. */
export const requestOf = (s: ChatState): ChatRequest => ({ mode: s.mode, form: s.form, messages: s.turn });
const turnOf = (history: HistoryMessage[], text: string) => trimHistory([...history, { role: "user", content: text }]);

const endStream = (items: ChatItem[]): ChatItem[] => items.map((i) => (i.kind === "assistant" && i.streaming ? { ...i, streaming: false } : i));
const push = (s: ChatState, item: Omit<ChatItem, "id"> & Record<string, unknown>): ChatState =>
  ({ ...s, items: [...endStream(s.items), { ...item, id: s.nextId } as ChatItem], nextId: s.nextId + 1 });

/** What the model is sent for a user message: the text, then the hidden detail if there is one. */
const sentText = (i: { text: string; detail?: string }) => (i.detail ? `${i.text}\n\n${i.detail}` : i.text);

function send(s: ChatState, text: string, detail: string | undefined, regenerate: boolean): ChatState {
  if (regenerate) {
    const at = s.items.findLastIndex((i) => i.kind === "user");
    if (at < 0) return s;
    const user = s.items[at] as Extract<ChatItem, { kind: "user" }>;
    const lastUser = user.id;
    // Drafts of the discarded reply are rolled back so the card matches the chat again.
    const dropped = s.undo.filter((u) => u.itemId > lastUser);
    const oldest = dropped[0];
    return { ...s, items: s.items.slice(0, at + 1), busy: true, history: s.base, turn: turnOf(s.base, sentText(user)), highlight: [], undo: s.undo.filter((u) => u.itemId < lastUser),
      form: oldest?.form ?? s.form, findings: oldest?.findings ?? s.findings };
  }
  const items = s.items.map((i): ChatItem => i.kind === "ask" && !i.answered ? { ...i, answered: true } : i.kind === "proposal" && i.status === "pending" ? { ...i, status: "rejected" } : i);
  return { ...push({ ...s, items }, { kind: "user", text, ...(detail ? { detail } : {}) }), busy: true, highlight: [], base: s.history, turn: turnOf(s.history, sentText({ text, detail })) };
}

function onEvent(s: ChatState, e: AssistEvent): ChatState {
  switch (e.type) {
    case "text": {
      if (!e.delta) return s;
      const last = s.items.at(-1);
      if (last?.kind === "assistant" && last.streaming) return { ...s, items: [...s.items.slice(0, -1), { ...last, text: last.text + e.delta }] };
      return push(s, { kind: "assistant", text: e.delta, streaming: true });
    }
    case "tool": return push(s, { kind: "tool", name: e.name, label: e.label });
    case "draft": {
      const undo = [...s.undo, { itemId: s.nextId, form: s.form, findings: s.findings }].slice(-UNDO_LIMIT);
      return { ...push(s, { kind: "draft", summary: e.summary, changed: e.changed }), form: e.form, findings: e.findings, highlight: e.changed, undo };
    }
    case "proposal": {
      // Several update_draft calls in one turn make one proposal (one Accept, one version bump): the later form wins, `before` stays the first.
      const turnStart = s.items.findLastIndex((i) => i.kind === "user");
      const at = s.items.findIndex((i, k) => k > turnStart && i.kind === "proposal" && i.status === "pending");
      const prev = s.items[at];
      if (prev?.kind === "proposal") {
        const BUMP_RANK = { patch: 0, minor: 1, major: 2 } as const;
        const merged: ChatItem = { ...prev, form: e.form, findings: e.findings, changed: [...new Set([...prev.changed, ...e.changed])], summary: e.summary || prev.summary,
          bump: BUMP_RANK[e.bump] > BUMP_RANK[prev.bump] ? e.bump : prev.bump, changelog: e.changelog || prev.changelog };
        return { ...s, items: [...endStream(s.items).slice(0, at), merged, ...endStream(s.items).slice(at + 1)] };
      }
      return push(s, { kind: "proposal", summary: e.summary, changed: e.changed, bump: e.bump, changelog: e.changelog, form: e.form, before: s.form, findings: e.findings, status: "pending" });
    }
    case "ask": return push(s, { kind: "ask", askId: e.id, question: e.question, choices: e.choices, allowFree: e.allowFree });
    case "declined": {
      // retract: text that already streamed this turn is replaced by the notice (it never reaches the history: only done.messages is appended).
      const turnStart = s.items.findLastIndex((i) => i.kind === "user");
      const items = e.retract ? s.items.filter((i, k) => k <= turnStart || (i.kind !== "assistant" && i.kind !== "tool")) : s.items;
      return push({ ...s, items }, { kind: "notice", text: e.message });
    }
    case "error": {
      // The failed turn stays in the history (user message + a stand-in reply) so the next message continues what the chat shows; Retry rolls back to `base` instead.
      const last = s.items.at(-1);
      const partial = last?.kind === "assistant" ? last.text : "";
      const history = s.turn.length ? trimHistory([...s.turn, { role: "assistant", content: partial || FAILED_REPLY }]) : s.history;
      return { ...push({ ...s, history, turn: [] }, { kind: "error", code: e.code, message: e.message, retry: e.retry }), busy: false };
    }
    case "done": {
      // The server returns only this turn's new messages; the full history is what we sent plus those.
      const all = [...s.turn, ...e.messages];
      const kept = trimHistory(all);
      const users = s.items.filter((i) => i.kind === "user");
      const inContext = kept.filter(isPlainUser).length;
      // ponytail: counts user messages from the end, so a stopped turn inside the window shifts the divider by one; exact mapping needs ids in the history.
      // Dropped on this turn or by an earlier trim: fewer user messages remain than the base plus the new one.
      const contextFrom = inContext < s.base.filter(isPlainUser).length + 1 && inContext > 0 ? (users.at(-inContext)?.id ?? null) : null;
      return { ...s, items: endStream(s.items), busy: false, history: kept, turn: [], turnsLeft: e.turnsLeft, contextFrom };
    }
  }
}

export function chatReducer(s: ChatState, a: ChatAction): ChatState {
  switch (a.type) {
    case "send": return send(s, a.text, a.detail, a.regenerate === true);
    case "event": return onEvent(s, a.event);
    case "stop": {
      // The stopped turn is kept, with what streamed so far as the assistant's reply, so the model sees what the chat shows.
      if (!s.busy) return s;
      const partial = s.items.at(-1)?.kind === "assistant" ? (s.items.at(-1) as { text: string }).text : "";
      return { ...s, busy: false, items: endStream(s.items), history: s.turn.length ? trimHistory([...s.turn, { role: "assistant", content: partial || STOPPED_REPLY }]) : s.history, turn: [] };
    }
    case "undo": {
      const u = s.undo.at(-1);
      if (!u) return s;
      return { ...s, form: u.form, findings: u.findings, highlight: [], undo: s.undo.slice(0, -1), items: s.items.map((i) => (i.id === u.itemId && i.kind === "draft" ? { ...i, undone: true } : i)) };
    }
    case "proposal": {
      const p = s.items.find((i) => i.id === a.id);
      if (p?.kind !== "proposal") return s;
      const items = s.items.map((i) => (i.id === a.id ? { ...p, status: a.status } : i));
      return a.status === "accepted" ? { ...s, items, form: p.form, findings: p.findings, highlight: p.changed, undo: [] } : { ...s, items };
    }
    case "clear": return { ...initChat(s.mode, a.form), turnsLeft: s.turnsLeft };
  }
}

/** Regenerate is offered after a finished reply, unless the reply was a decline or a proposal in it was already accepted and saved. */
export const canRegenerate = (s: ChatState) => {
  const at = s.items.findLastIndex((i) => i.kind === "user");
  return !s.busy && at >= 0 && at < s.items.length - 1 && !s.items.slice(at).some((i) => (i.kind === "proposal" && i.status === "accepted") || i.kind === "notice");
};
/** Text of the last user message (what Retry and Regenerate send again). */
export const lastUserText = (s: ChatState) => (s.items.findLast((i) => i.kind === "user") as { text: string } | undefined)?.text ?? "";

// ---- storage: one chat per signed-in handle and bot, on this device only ----
const KEY = "agent-market:assistant:v1";
type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
/** `scope` is "new" for a bot being created, or the bot id ("author/slug") being edited. */
export const chatKey = (handle: string, scope: string) => `${KEY}:${handle}:${scope}`;

interface Saved { undo?: UndoEntry[]; items: ChatItem[]; nextId: number; form: BotForm; findings: Finding[]; history: HistoryMessage[]; base?: HistoryMessage[]; turnsLeft: number | null; contextFrom: number | null; savedAt: number }

/** Saved chat, or null when there is none, it is corrupt, or it is older than 30 days (an expired one is deleted). */
export function loadChat(s: Store | undefined, handle: string, scope: string, now = Date.now()): (Saved) | null {
  const key = chatKey(handle, scope);
  try {
    const v = JSON.parse(s?.getItem(key) ?? "null") as Saved | null;
    if (!v || typeof v.savedAt !== "number" || !Array.isArray(v.items) || !v.form) return null;
    if (now - v.savedAt > CHAT_TTL_MS) { s?.removeItem(key); return null; }
    return v;
  } catch {
    return null; // corrupt or foreign value: start a fresh chat rather than crash the page
  }
}

/**
 * A trailing "cap reached / paused / not set up" error is not kept across a reload: the cause may be gone (a raised limit, a new day),
 * so the composer opens and the server decides on the next send.
 */
const withoutBlockingError = (items: ChatItem[]): ChatItem[] => {
  const last = items.at(-1);
  if (last?.kind !== "error") return items;
  const v = assistantErrorView(last.code, last.message, last.retry, false);
  return v.retry || v.signIn ? items : items.slice(0, -1);
};

/** Chat state from a saved chat; edit mode keeps the freshly loaded published form, not the one saved with the chat. */
export const restoreChat = (mode: "create" | "edit", v: Saved, form?: BotForm): ChatState => ({
  ...initChat(mode, form ?? v.form), items: withoutBlockingError(endStream(v.items)), undo: form ? [] : (v.undo ?? []), nextId: v.nextId, findings: form ? [] : v.findings, history: v.history, base: v.base ?? v.history, turnsLeft: v.turnsLeft, contextFrom: v.contextFrom,
});

/** Saves the chat; nothing is stored for an empty one. Storage errors (quota, private mode) are ignored: the chat just won't resume. */
export function saveChat(s: Store | undefined, handle: string, scope: string, c: ChatState, now = Date.now()) {
  if (!c.items.length) return;
  const v: Saved = { items: c.items.slice(-SAVED_ITEMS_MAX), nextId: c.nextId, form: c.form, findings: c.findings, undo: c.undo, history: c.history, base: c.base, turnsLeft: c.turnsLeft, contextFrom: c.contextFrom, savedAt: now };
  try { s?.setItem(chatKey(handle, scope), JSON.stringify(v)); } catch (e) { console.warn(`could not save the assistant chat for ${scope}`, e); }
}
export const clearChat = (s: Store | undefined, handle: string, scope: string) => s?.removeItem(chatKey(handle, scope));
