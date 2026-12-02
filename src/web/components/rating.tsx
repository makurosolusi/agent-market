import { Star } from "lucide-react";

/** "4.5 (12)" with a star; "No ratings yet" when nobody rated. */
export function Rating({ average, count }: { average: number | null; count: number }) {
  if (average === null || count === 0) return <span className="text-muted-foreground">No ratings yet</span>;
  return (
    <span className="inline-flex items-center gap-1" aria-label={`Rated ${average.toFixed(1)} out of 5 by ${count} ${count === 1 ? "person" : "people"}`}>
      <Star aria-hidden className="size-3.5 fill-current text-warn" />
      <span>{average.toFixed(1)}</span>
      <span className="text-muted-foreground">({count})</span>
    </span>
  );
}
