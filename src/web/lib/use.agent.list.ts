import { useCallback, useEffect, useState } from "react";
import type { AgentSummary } from "../../contract/contract.types.ts";
import { listAgents, type ListQuery } from "./market.client.ts";

export interface AgentListState {
  items: AgentSummary[];
  nextCursor: string | null;
  status: "loading" | "ready" | "error";
  /** True while a following page is being fetched. */
  more: boolean;
  error: string;
}

const FIRST: AgentListState = { items: [], nextCursor: null, status: "loading", more: false, error: "" };

/** Agent list for `query` with cursor paging: `loadMore` appends the next page, `retry` re-runs the failed call. */
export function useAgentList(query: Omit<ListQuery, "cursor">) {
  const [s, setS] = useState<AgentListState>(FIRST);
  const [attempt, setAttempt] = useState(0);
  const key = JSON.stringify(query);

  useEffect(() => {
    const ac = new AbortController();
    setS(FIRST);
    listAgents(query, ac.signal).then(
      (r) => !ac.signal.aborted && setS({ items: r.items, nextCursor: r.nextCursor, status: "ready", more: false, error: "" }),
      (e: Error) => !ac.signal.aborted && setS({ ...FIRST, status: "error", error: e.message }),
    );
    return () => ac.abort();
    // `query` is rebuilt every render; its serialised `key` is the real input.
  }, [key, attempt]);

  const loadMore = useCallback(() => {
    if (!s.nextCursor || s.more) return;
    setS((p) => ({ ...p, more: true }));
    listAgents({ ...query, cursor: s.nextCursor }).then(
      (r) => setS((p) => ({ ...p, items: [...p.items, ...r.items], nextCursor: r.nextCursor, more: false })),
      (e: Error) => setS((p) => ({ ...p, more: false, status: "error", error: e.message })),
    );
  }, [key, s.nextCursor, s.more]);

  return { ...s, loadMore, retry: () => setAttempt((n) => n + 1) };
}
