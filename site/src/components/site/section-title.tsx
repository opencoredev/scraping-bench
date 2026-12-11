import type { ReactNode } from "react";

/**
 * A section's heading, with the square marker AI Sandbox Bench puts before each one. `focusable` lets a link to it move
 * focus there. No data imports, so client components can use it.
 */
export function SectionTitle({ children, id, focusable = false }: { children: ReactNode; id?: string; focusable?: boolean }) {
  return (
    <h2 id={id} tabIndex={focusable ? -1 : undefined} className="flex scroll-mt-4 items-baseline gap-3 text-xl font-medium tracking-[-0.01em] text-balance outline-none md:text-2xl">
      <span aria-hidden="true" className="size-3 shrink-0 translate-y-[-0.1em] bg-foreground md:size-3.5" />
      <span>{children}</span>
    </h2>
  );
}
