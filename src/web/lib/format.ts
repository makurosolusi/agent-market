/** 1234 -> "1.2k"; counts under 1000 stay exact. */
export function compactCount(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0).replace(/\.0$/, "")}k`;
  return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
}

/** ISO timestamp -> "2026-07-01" (UTC, stable across time zones). */
export const shortDate = (iso: string): string => iso.slice(0, 10);

const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [["year", 31_536_000], ["month", 2_592_000], ["week", 604_800], ["day", 86_400], ["hour", 3600], ["minute", 60]];
const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" });

/** ISO timestamp -> "3 days ago" / "just now", relative to `now` (ms). */
export function relativeTime(iso: string, now = Date.now()): string {
  const s = (Date.parse(iso) - now) / 1000;
  for (const [unit, secs] of UNITS) if (Math.abs(s) >= secs) return rtf.format(Math.round(s / secs), unit);
  return "just now";
}

/** Bytes -> "233 B" / "1.5 KB". */
export function byteSize(n: number): string {
  return n < 1024 ? `${n} B` : `${(n / 1024).toFixed(1)} KB`;
}
