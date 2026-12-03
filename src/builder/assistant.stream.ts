/** Server-sent events for the assistant: `event: <name>` + JSON data, a `: ping` comment every 5 s (Bun closes idle sockets after 10 s). */
export const PING_MS = 5000;

export type Emit = (event: string, data: unknown) => void;

/**
 * Streams what `run` emits. `run` gets an abort signal that fires when the client disconnects (stream cancelled or `reqSignal` aborted),
 * so the model call and any further work stop. A throw in `run` ends the stream; `run` should emit its own `error` event first.
 */
export function sseResponse(reqSignal: AbortSignal, run: (emit: Emit, signal: AbortSignal) => Promise<void>, o: { pingMs?: number; secret?: string } = {}): Response {
  const { pingMs = PING_MS, secret = "" } = o;
  const abort = new AbortController();
  const enc = new TextEncoder();
  let timer: ReturnType<typeof setInterval> | undefined;
  let closed = false;
  reqSignal.addEventListener("abort", () => abort.abort(), { once: true });
  const body = new ReadableStream<Uint8Array>({
    start(ctl) {
      const push = (s: string) => { if (!closed) ctl.enqueue(enc.encode(s)); };
      const finish = () => { if (closed) return; closed = true; clearInterval(timer); ctl.close(); };
      timer = setInterval(() => push(": ping\n\n"), pingMs);
      abort.signal.addEventListener("abort", () => clearInterval(timer), { once: true });
      const emit: Emit = (event, data) => push(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      run(emit, abort.signal).catch((e) => {
        if (!abort.signal.aborted) console.error(`assistant: stream failed: ${secret ? (e as Error).message.split(secret).join("***") : (e as Error).message}`);
      }).finally(finish);
    },
    cancel() { abort.abort(); closed = true; clearInterval(timer); },
  });
  return new Response(body, { headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no" } });
}
