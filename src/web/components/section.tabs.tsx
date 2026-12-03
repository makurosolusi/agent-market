import { Bot, Users } from "lucide-react";
import { cn } from "@/lib/cn.ts";

interface Item { href: string; label: string; Icon: typeof Bot }
const BASE = "inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-md px-4 text-sm font-medium whitespace-nowrap text-muted-foreground hover:text-foreground sm:flex-none";

/** Segmented links: the current one is marked `aria-current` (links, not buttons, so each section keeps its own URL). */
function Segmented({ label, items, active }: { label: string; items: Item[]; active: string }) {
  return (
    <nav aria-label={label} className="flex w-full gap-1 rounded-lg border bg-muted p-1 sm:inline-flex sm:w-auto">
      {items.map(({ href, label: l, Icon }) => (
        <a key={href} href={href} aria-current={href === active ? "page" : undefined} className={cn(BASE, href === active && "bg-card text-foreground shadow-sm")}>
          <Icon aria-hidden className="size-4" />{l}
        </a>
      ))}
    </nav>
  );
}

const CATALOG: Item[] = [{ href: "/market", label: "Bots", Icon: Bot }, { href: "/divisions", label: "Divisions", Icon: Users }];
const BUILD: Item[] = [{ href: "/build", label: "New bot", Icon: Bot }, { href: "/build/division", label: "New division", Icon: Users }];

/** The market's two equal sections: Bots and Divisions. */
export const CatalogTabs = ({ active }: { active: "/market" | "/divisions" }) => <Segmented label="Market sections" items={CATALOG} active={active} />;
/** The two things you can build, side by side: a bot or a division. */
export const BuildTabs = ({ active }: { active: "/build" | "/build/division" }) => <Segmented label="What to build" items={BUILD} active={active} />;
