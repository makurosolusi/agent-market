/**
 * In-memory log ring for /dev › Logs: console lines plus 5xx/uncaught request errors (method, path, user id).
 * Never request bodies or query strings; emails and bearer/secret-looking values are masked before storing.
 * ponytail: lost on restart and per process; write to a file if the logs must survive.
 */
export const LOG_CAPACITY = 2000;

export interface LogLine { seq: number; at: string; level: "log" | "info" | "warn" | "error"; kind: "console" | "request"; text: string }

const ring: LogLine[] = [];
let seq = 0;

/** Masks emails and anything that looks like a credential. */
export const redact = (s: string): string =>
  s.replace(/[^\s@<>"']+@[^\s@<>"']+\.[a-z]{2,}/gi, "<email>")
    .replace(/\b(bearer|token|secret|password|key|cookie)(["'\s:=]+)\S+/gi, "$1$2<redacted>")
    .replace(/\b[A-Za-z0-9_-]{32,}\b/g, "<redacted>");

export function pushLog(level: LogLine["level"], kind: LogLine["kind"], text: string): void {
  ring.push({ seq: ++seq, at: new Date().toISOString(), level, kind, text: redact(text).slice(0, 2000) });
  if (ring.length > LOG_CAPACITY) ring.splice(0, ring.length - LOG_CAPACITY);
}

/** A failed request: no body, no query string. */
export const recordRequestError = (method: string, path: string, status: number, userId: number | null, message: string): void =>
  pushLog("error", "request", `${status} ${method} ${path} user=${userId ?? "-"} ${message}`);

/** Lines newer than `after`, optionally only one level or kind, oldest first. */
export function readLogs(o: { after?: number; level?: string; kind?: string; q?: string } = {}): LogLine[] {
  const q = o.q?.toLowerCase();
  return ring.filter((l) => l.seq > (o.after ?? 0) && (!o.level || l.level === o.level) && (!o.kind || l.kind === o.kind) && (!q || l.text.toLowerCase().includes(q)));
}

let captured = false;
/** Tees console.log/info/warn/error into the ring once per process; output still goes to the terminal. */
export function captureConsole(): void {
  if (captured) return;
  captured = true;
  for (const level of ["log", "info", "warn", "error"] as const) {
    const orig = console[level].bind(console);
    console[level] = (...args: unknown[]) => {
      pushLog(level, "console", args.map((a) => (a instanceof Error ? a.message : typeof a === "string" ? a : Bun.inspect(a))).join(" "));
      orig(...args);
    };
  }
}
