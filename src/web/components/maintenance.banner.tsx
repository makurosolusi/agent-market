import { useEffect, useState } from "react";

/** Site-wide notice while the market is in maintenance mode (GET /v1/status); renders nothing otherwise. */
export function MaintenanceBanner() {
  const [message, setMessage] = useState<string | null>(null);
  useEffect(() => {
    const ac = new AbortController();
    fetch("/v1/status", { signal: ac.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((s: { maintenance?: boolean; message?: string } | null) => setMessage(s?.maintenance ? (s.message ?? "Maintenance mode") : null))
      .catch(() => setMessage(null)); // status is cosmetic: an unreachable API simply shows no banner
    return () => ac.abort();
  }, []);
  if (!message) return null;
  return <div role="status" className="border-b bg-warn-bg px-4 py-2 text-center text-sm font-medium text-warn">{message}</div>;
}
