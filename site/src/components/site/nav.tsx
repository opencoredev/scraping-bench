"use client";

import { Popover } from "@base-ui/react/popover";
import { ChevronDown } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * The header's navigation, after AI Sandbox Bench's (opencoredev/sandbox-bench, components/section-nav.tsx): on wide
 * screens every entry sits in one pill with the current one lit; narrower screens get one button naming where you are
 * that opens every entry, so nothing hides off the edge.
 */

/** An in-page section (`#id`) or another page (`/path`). */
export type NavEntry = { href: string; label: string };

/**
 * Marks a horizontal scroller with `data-fade-start` and `data-fade-end` while content is hidden past either edge; the
 * `scroll-fade` utility turns those into a fading mask. Attributes, not state, so scrolling never re-renders.
 */
export function useScrollFade<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      const end = el.scrollWidth - el.clientWidth;
      el.toggleAttribute("data-fade-start", el.scrollLeft > 1);
      el.toggleAttribute("data-fade-end", el.scrollLeft < end - 1);
    };
    update();
    el.addEventListener("scroll", update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => {
      el.removeEventListener("scroll", update);
      observer.disconnect();
    };
  }, []);
  return ref;
}

const sectionId = (href: string): string | null => (href.startsWith("#") ? href.slice(1) : null);

/**
 * The entry you are on: for sections, the one whose top has passed a line a third of the way down the screen, or the
 * last one at the bottom of the page; otherwise the page whose path matches.
 */
function useCurrent(entries: readonly NavEntry[]): string | null {
  const pathname = usePathname();
  const [section, setSection] = useState<string | null>(null);
  const key = entries.flatMap((e) => sectionId(e.href) ?? []).join(" ");
  useEffect(() => {
    if (!key) return;
    const ids = key.split(" ");
    const update = () => {
      const line = Math.max(140, window.innerHeight * 0.33);
      let found: string | null = null;
      for (const id of ids) {
        const el = document.getElementById(id);
        if (el && el.getBoundingClientRect().top <= line) found = id;
      }
      const bottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2;
      setSection(bottom ? (ids.at(-1) ?? found) : found);
    };
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, [key]);
  if (section) return `#${section}`;
  return entries.find((e) => e.href.startsWith("/") && (pathname === e.href || pathname.startsWith(`${e.href}/`)))?.href ?? null;
}

function NavLink({ entry, active, className, onClick }: { entry: NavEntry; active: boolean; className: string; onClick?: () => void }) {
  const marks = { "data-active": active ? "" : undefined, className, onClick };
  return entry.href.startsWith("/") ? (
    <Link href={entry.href} aria-current={active ? "page" : undefined} {...marks}>
      {entry.label}
    </Link>
  ) : (
    <a href={entry.href} aria-current={active ? "location" : undefined} {...marks}>
      {entry.label}
    </a>
  );
}

const PILL_LINK =
  "focus-ring flex h-10 items-center rounded-[0.4rem] px-3 text-base whitespace-nowrap text-neutral-7 hover:text-foreground data-[active]:bg-neutral-3 data-[active]:text-foreground";

/** The wide-screen bar: every entry in one pill, the one you are on lit. */
export function NavLinks({ entries, label }: { entries: readonly NavEntry[]; label: string }) {
  const current = useCurrent(entries);
  const scroller = useScrollFade<HTMLUListElement>();
  return (
    <nav aria-label={label} className="min-w-0">
      <ul ref={scroller} className="surface scroll-fade flex max-w-full overflow-x-auto p-1 [scrollbar-width:none]">
        {entries.map((e) => (
          <li key={e.href} className="shrink-0">
            <NavLink entry={e} active={e.href === current} className={PILL_LINK} />
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** Narrower screens: one button naming where you are, opening every entry in a two-column menu. */
export function NavMenu({ entries, label, top }: { entries: readonly NavEntry[]; label: string; /** Shown above the links, such as the run switch. */ top?: ReactNode }) {
  const current = useCurrent(entries);
  const [open, setOpen] = useState(false);
  /** Set when the menu closes because a link was followed: focus then stays with the page's destination, not the trigger. */
  const followed = useRef(false);
  const follow = () => {
    followed.current = true;
    setOpen(false);
  };
  const currentLabel = entries.find((e) => e.href === current)?.label ?? label;
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger className="surface focus-ring flex h-12 max-w-full min-w-0 shrink items-center gap-2 px-3 text-base font-medium sm:px-4">
        <span className="min-w-0 truncate">
          <span className="sm:hidden">{label}</span>
          <span className="max-sm:hidden">{currentLabel}</span>
        </span>
        <ChevronDown aria-hidden className={cn("size-4 shrink-0 text-neutral-7 transition-transform duration-150 motion-reduce:transition-none", open && "rotate-180")} />
        <span className="sr-only">, open the {label.toLowerCase()} menu</span>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="bottom" align="end" sideOffset={8} collisionPadding={16} className="z-50">
          <Popover.Popup
            aria-label={`${label} menu`}
            finalFocus={() => {
              const stay = followed.current;
              followed.current = false;
              return !stay;
            }}
            className="surface max-h-[var(--available-height)] w-[min(calc(100vw-2rem),26rem)] overflow-y-auto p-2 shadow-[0_12px_30px_rgb(0_0_0/0.6)] outline-none">
            {top ? (
              // Links in `top` (the run switch) can stay on this page, so following one closes the menu like the entries below.
              <div className="mb-2" onClick={(e) => e.target instanceof Element && e.target.closest("a") && follow()}>
                {top}
              </div>
            ) : null}
            <nav aria-label={label}>
              <ul className="grid grid-cols-2 gap-1">
                {entries.map((e) => (
                  <li key={e.href}>
                    <NavLink entry={e} active={e.href === current} onClick={follow} className={cn(PILL_LINK, "w-full")} />
                  </li>
                ))}
              </ul>
            </nav>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
