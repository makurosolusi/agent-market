import { useCallback, useEffect, useState } from "react";
import type { PackSummary } from "../../contract/contract.pack.ts";
import { listPacks, type PackQuery } from "./packs.client.ts";

interface State { items: PackSummary[]; nextCursor: string | null; status: "loading" | "ready" | "error"; more: boolean; error: string }
const FIRST: State = { items: [], nextCursor: null, status: "loading", more: false, error: "" };

/** Pack list for `query` with cursor paging: `loadMore` appends the next page, `retry` re-runs the failed call. */
export function usePackList(query: Omit<PackQuery, "cursor">) {
  const [s, setS] = useState<State>(FIRST);
  const [attempt, setAttempt] = useState(0);
  const key = JSON.stringify(query);

  useEffect(() => {
    let stale = false;
    setS(FIRST);
    listPacks(query).then(
      (r) => !stale && setS({ items: r.items, nextCursor: r.nextCursor, status: "ready", more: false, error: "" }),
      (e: Error) => !stale && setS({ ...FIRST, status: "error", error: e.message }),
    );
    return () => { stale = true; };
    // `query` is rebuilt every render; its serialised `key` is the real input.
  }, [key, attempt]);

  const loadMore = useCallback(() => {
    if (!s.nextCursor || s.more) return;
    setS((p) => ({ ...p, more: true }));
    listPacks({ ...query, cursor: s.nextCursor }).then(
      (r) => setS((p) => ({ ...p, items: [...p.items, ...r.items], nextCursor: r.nextCursor, more: false })),
      (e: Error) => setS((p) => ({ ...p, more: false, status: "error", error: e.message })),
    );
  }, [key, s.nextCursor, s.more]);

  return { ...s, loadMore, retry: () => setAttempt((n) => n + 1) };
}
