import { useEffect, useReducer, useRef, useState } from "react";
import { streamChat } from "./assistant.client.ts";
import { canRegenerate, chatReducer, clearChat, initChat, lastUserText, loadChat, requestOf, restoreChat, saveChat, type ChatState } from "./assistant.state.ts";
import type { BotForm } from "./builder.form.ts";

const store = () => (typeof localStorage === "undefined" ? undefined : localStorage);

/** `navigator.onLine` as state (true on the server and before the first event). */
export function useOnline(): boolean {
  const [on, setOn] = useState(true);
  useEffect(() => {
    const sync = () => setOn(navigator.onLine);
    sync();
    addEventListener("online", sync); addEventListener("offline", sync);
    return () => { removeEventListener("online", sync); removeEventListener("offline", sync); };
  }, []);
  return on;
}

/**
 * The running chat: state, the abortable stream, and the per-device copy (resumed on load for a signed-in `handle`).
 * `scope` is "new" or the bot id being edited; `base` is the form a fresh chat starts from (edit: the published bot).
 */
export function useAssistant({ handle, scope, mode, base }: { handle: string | null; scope: string; mode: "create" | "edit"; base: BotForm }) {
  const [init] = useState(() => {
    const saved = handle ? loadChat(store(), handle, scope) : null;
    return { saved, state: saved ? restoreChat(mode, saved, mode === "edit" ? base : undefined) : initChat(mode, base) };
  });
  const [state, dispatch] = useReducer(chatReducer, init.state);
  const ref = useRef(state);
  ref.current = state;
  const ac = useRef<AbortController | null>(null);

  useEffect(() => { if (handle && !state.busy) saveChat(store(), handle, scope, state); }, [state, handle, scope]);
  useEffect(() => () => ac.current?.abort(), []);

  const run = (text: string, regenerate: boolean, detail?: string) => {
    ac.current?.abort();
    const c = (ac.current = new AbortController());
    const action = { type: "send", text, detail, regenerate } as const;
    const next: ChatState = chatReducer(ref.current, action);
    if (next === ref.current) return;
    dispatch(action);
    void streamChat(requestOf(next), (event) => dispatch({ type: "event", event }), c.signal);
  };
  return {
    state, dispatch, restored: init.saved !== null && init.saved.items.length > 0,
    send: (text: string, detail?: string) => !ref.current.busy && run(text, false, detail),
    /** Sends the last user message again, dropping the reply (or error) that followed it. */
    regenerate: () => { const t = lastUserText(ref.current); if (t && !ref.current.busy) run(t, true); },
    stop: () => { ac.current?.abort(); dispatch({ type: "stop" }); },
    clear: (form: BotForm) => { ac.current?.abort(); if (handle) clearChat(store(), handle, scope); dispatch({ type: "clear", form }); },
    canRegenerate: canRegenerate(state),
  };
}
