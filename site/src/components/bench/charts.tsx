"use client";

import { useState } from "react";
import { useScrollFade } from "@/components/site/nav";
import { colorOf } from "@/lib/colors";
import { linkOf } from "@/lib/links";

export type BarRow = {
  id: string;
  label: string;
  sub: string;
  value: number;
  text: string;
  /** Secondary figure printed under the name, such as the config or the cost of each finished task. */
  extra: string;
  /** Shown in the readout line when the column is hovered or focused. */
  detail: string;
};

/**
 * Ranked columns in each provider's colour, as on AI Sandbox Bench: the figure sits on top of its bar and the name
 * under it. Pointing at a column fades the others. `scaleMax` fixes the full-height value, so a tiny number can't fill
 * the chart just by being the largest. On a narrow screen the columns keep their width and scroll sideways.
 */
export function Bars({ rows, empty, scaleMax }: { rows: readonly BarRow[]; empty: string; scaleMax?: number }) {
  const [active, setActive] = useState<string | null>(null);
  const scroller = useScrollFade<HTMLDivElement>();
  const max = scaleMax ?? Math.max(...rows.map((r) => r.value), 0);
  const shown = rows.find((r) => r.id === active);
  const heightOf = (v: number) => (max > 0 ? Math.min(100, Math.max((v / max) * 100, 0)) : 0);

  if (rows.length === 0) return <p className="py-16 text-sm text-neutral-7">{empty}</p>;

  return (
    <div>
      <div ref={scroller} className="scroll-fade -mx-2 scroll-px-8 overflow-x-auto px-2 [scrollbar-width:none]">
        <div role="list" className="chart-cols flex min-w-max gap-1 sm:min-w-0">
          {rows.map((row) => (
            <div
              key={row.id}
              role="listitem"
              tabIndex={0}
              aria-label={row.detail}
              onPointerEnter={() => setActive(row.id)}
              onPointerLeave={() => setActive(null)}
              onFocus={(e) => {
                setActive(row.id);
                // The focused element (the column, or its link) clears the edge fade through the scroller's scroll padding and
                // the sticky header and track tabs through its own scroll margin.
                if (e.target instanceof HTMLElement) e.target.scrollIntoView({ block: "nearest", inline: "nearest" });
              }}
              onBlur={() => setActive(null)}
              className="chart-col focus-ring flex w-[4.75rem] shrink-0 scroll-mt-32 scroll-mb-4 sm:scroll-mt-16 flex-col items-center rounded-[0.4rem] px-1 pt-2 pb-2.5 sm:w-auto sm:min-w-[4.5rem] sm:flex-1"
            >
              <div className="relative mt-6 h-40 w-full md:h-48">
                <span
                  aria-hidden="true"
                  className="chart-fade absolute bottom-0 left-1/2 block w-[min(100%,3rem)] -translate-x-1/2 rounded-t-[3px]"
                  style={{ height: `max(${heightOf(row.value)}%, 2px)`, background: colorOf(row.id) }}
                />
                <span className="absolute left-1/2 -translate-x-1/2 pb-1.5 font-mono text-xs whitespace-nowrap tabular-nums" style={{ bottom: `${heightOf(row.value)}%` }}>
                  {row.text}
                </span>
              </div>
              <span className="mt-2.5 text-center text-xs leading-4 font-medium text-balance" style={{ color: colorOf(row.id) }}>
                {linkOf(row.id) ? (
                  <a href={linkOf(row.id)} target="_blank" rel="noopener" className="scroll-mt-32 scroll-mb-4 underline sm:scroll-mt-16 decoration-current/40 decoration-dotted underline-offset-4 hover:decoration-current">
                    {row.label}
                  </a>
                ) : (
                  row.label
                )}
              </span>
              {row.sub ? <span className="mt-0.5 text-center text-xs leading-4 text-neutral-7">{row.sub}</span> : null}
              {row.extra ? <span className="mt-1 text-center font-mono text-[10px] leading-[14px] text-balance text-neutral-7">{row.extra}</span> : null}
            </div>
          ))}
        </div>
      </div>
      <p className="mt-3 min-h-4 text-xs text-neutral-7 tabular-nums" aria-live="polite">
        {shown?.detail}
      </p>
    </div>
  );
}
