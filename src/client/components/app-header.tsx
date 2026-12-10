import type { ReactNode } from "react";

/** Sticky navy bar with the event name, who's signed in, and actions. */
export function AppHeader({ title, subtitle, children }: { title: string; subtitle: string; children: ReactNode }) {
  return (
    <header className="sticky top-0 z-20 bg-header text-header-foreground shadow-sm">
      <div className="mx-auto flex max-w-5xl items-center justify-between gap-2 px-4 py-2">
        <div className="min-w-0 truncate">
          <span className="font-semibold">{title}</span>
          <span className="text-header-foreground/70"> · {subtitle}</span>
        </div>
        <nav className="flex shrink-0 gap-1">{children}</nav>
      </div>
    </header>
  );
}

/** Ghost-button styling that reads on the navy header. */
export const headerButtonClass = "text-header-foreground hover:bg-white/10 hover:text-header-foreground";
