import type { ReactNode } from "react";
import { BotFace } from "@/bots/index.ts";
import { Icons } from "@/lib/icons.ts";
import type { LucideIcon } from "lucide-react";

/** Skeleton cards while a list loads. */
export function LoadingGrid({ count = 6, label = "Loading agents" }: { count?: number; label?: string }) {
  return (
    <ul role="status" aria-label={label} className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {Array.from({ length: count }, (_, i) => <li key={i} className="h-40 animate-pulse rounded-xl border bg-muted" />)}
    </ul>
  );
}

/** Empty list with a hint about what to do next. */
export function EmptyState({ title, hint, icon: Icon = Icons.empty, children }: { title: string; hint: string; icon?: LucideIcon; children?: ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed p-8 text-center">
      <Icon aria-hidden className="mx-auto mb-3 size-10 text-muted-foreground/60" />
      <p className="font-medium">{title}</p>
      <p className="mt-1 text-sm text-muted-foreground">{hint}</p>
      {children}
    </div>
  );
}

/** Whole-page 403 / 404 / 410: a bot face, what happened, and a way back to the market. */
export function StatusPage({ code, title, hint }: { code: 403 | 404 | 410; title: string; hint: string }) {
  return (
    <div className="mx-auto max-w-md py-12 text-center">
      <BotFace id={code === 403 ? "knight" : "cyclops"} size={120} decorative className="mx-auto" />
      <p className="mt-4 font-mono text-sm text-muted-foreground">{code}</p>
      <h1 className="mt-1 text-2xl font-semibold">{title}</h1>
      <p className="mt-2 text-muted-foreground">{hint}</p>
      <a href="/market" className="mt-6 inline-flex min-h-11 items-center gap-2 rounded-md bg-primary px-5 text-sm font-medium text-primary-foreground"><Icons.market aria-hidden className="size-4" />Go to the market</a>
    </div>
  );
}

/** Failed load: the reason and a retry button (44 px tap target). */
export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="rounded-xl border bg-danger-bg p-6 text-danger">
      <p className="flex items-center gap-2 font-medium"><Icons.error aria-hidden className="size-4 shrink-0" />Something went wrong</p>
      <p className="mt-1 text-sm break-words">{message}</p>
      {onRetry && (
        <button type="button" onClick={onRetry} className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-md border border-current px-4 text-sm font-medium">
          <Icons.retry aria-hidden className="size-4" />Try again
        </button>
      )}
    </div>
  );
}
