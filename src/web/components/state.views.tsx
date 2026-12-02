import type { ReactNode } from "react";

/** Skeleton cards while a list loads. */
export function LoadingGrid({ count = 6 }: { count?: number }) {
  return (
    <ul role="status" aria-label="Loading agents" className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {Array.from({ length: count }, (_, i) => <li key={i} className="h-40 animate-pulse rounded-xl border bg-muted" />)}
    </ul>
  );
}

/** Empty list with a hint about what to do next. */
export function EmptyState({ title, hint, children }: { title: string; hint: string; children?: ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed p-8 text-center">
      <p className="font-medium">{title}</p>
      <p className="mt-1 text-sm text-muted-foreground">{hint}</p>
      {children}
    </div>
  );
}

/** Failed load: the reason and a retry button (44 px tap target). */
export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="rounded-xl border bg-danger-bg p-6 text-danger">
      <p className="font-medium">Something went wrong</p>
      <p className="mt-1 text-sm break-words">{message}</p>
      {onRetry && (
        <button type="button" onClick={onRetry} className="mt-3 min-h-11 rounded-md border border-current px-4 text-sm font-medium">
          Try again
        </button>
      )}
    </div>
  );
}
