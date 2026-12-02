/** 1234 -> "1.2k"; counts under 1000 stay exact. */
export function compactCount(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0).replace(/\.0$/, "")}k`;
  return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
}

/** ISO timestamp -> "2026-07-01" (UTC, stable across time zones). */
export const shortDate = (iso: string): string => iso.slice(0, 10);

/** Bytes -> "233 B" / "1.5 KB". */
export function byteSize(n: number): string {
  return n < 1024 ? `${n} B` : `${(n / 1024).toFixed(1)} KB`;
}
