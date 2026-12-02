import { useEffect, useState } from "react";

export type Async<T> = { state: "loading" } | { state: "error"; error: Error } | { state: "ready"; data: T };

/** Runs `load` when `key` or `retry` changes (aborting the previous call) and reports loading / error / ready. */
export function useAsync<T>(load: (signal: AbortSignal) => Promise<T>, key: string, retry = 0): Async<T> {
  const [s, setS] = useState<Async<T>>({ state: "loading" });
  useEffect(() => {
    const ac = new AbortController();
    setS({ state: "loading" });
    load(ac.signal).then(
      (data) => !ac.signal.aborted && setS({ state: "ready", data }),
      (error: Error) => !ac.signal.aborted && setS({ state: "error", error }),
    );
    return () => ac.abort();
    // `load` is a fresh closure every render; `key` and `retry` are its real inputs.
  }, [key, retry]);
  return s;
}
