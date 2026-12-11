"use client";

import Link from "next/link";
import { useId, useState } from "react";
import type { CalculatorTrack } from "@/lib/calculator";

/** The calculator's only state is the volume, so the server render (at the default) already shows every table. */

const PRESETS = [100, 1_000, 10_000, 100_000] as const;
const DEFAULT_TASKS = 1_000;
const MAX_TASKS = 100_000_000;

const count = (n: number): string => n.toLocaleString("en-US");

/** "$7.05", "$1,234" for big totals, "$0.07" for small ones. */
function money(usd: number): string {
  const digits = usd >= 1_000 ? 0 : 2;
  return usd.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: digits, maximumFractionDigits: digits });
}

/** A whole number from 1 to MAX_TASKS, plain or with correct thousands commas (25000 or 25,000). Anything else is rejected, not rounded or capped. */
function parseTasks(text: string): number | null {
  const t = text.trim();
  if (!/^(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)$/.test(t)) return null;
  const n = Number(t.replace(/,/g, ""));
  return n >= 1 && n <= MAX_TASKS ? n : null;
}

function TrackTable({ track, tasks }: { track: CalculatorTrack; tasks: number }) {
  return (
    <section id={track.id} className="scroll-mt-6 pt-10">
      <h2 className="text-base font-medium">
        {track.label} <span className="ml-1 text-sm font-normal text-muted-foreground">{`${track.tasks} tasks · ${track.what}`}</span>
      </h2>
      <div className="surface relative mt-5 overflow-x-auto px-4 py-2 sm:px-6">
        <table className="w-full min-w-[620px] table-fixed text-left text-sm tabular-nums">
          <caption className="sr-only">{`${track.label}: monthly cost at ${count(tasks)} finished tasks, lowest first`}</caption>
          <thead className="text-xs text-muted-foreground">
            <tr className="border-b border-border">
              <th scope="col" className="w-[22%] py-2 pr-4 font-normal">Provider</th>
              <th scope="col" className="w-[20%] py-2 pr-4 font-normal">{`Monthly cost at ${count(tasks)}`}</th>
              <th scope="col" className="w-[18%] py-2 pr-4 font-normal">Cost per finished task</th>
              <th scope="col" className="w-[20%] py-2 pr-4 font-normal">Tasks done</th>
              <th scope="col" className="py-2 font-normal">95% interval</th>
            </tr>
          </thead>
          <tbody>
            {track.rows.map((r) => (
              <tr key={r.id} className="border-b border-border/60">
                <th scope="row" className="py-2.5 pr-4 font-medium">
                  {r.href ? (
                    <Link href={r.href} className="hover:underline" style={{ color: r.color }}>
                      {r.label}
                    </Link>
                  ) : (
                    r.label
                  )}
                  {r.modelOnly ? <span className="text-muted-foreground">*</span> : null}
                </th>
                <td className="py-2.5 pr-4 text-foreground">{money(r.costUsd * tasks)}</td>
                <td className="py-2.5 pr-4">{r.cost}</td>
                <td className="py-2.5 pr-4">{r.done}</td>
                <td className="py-2.5 text-muted-foreground">{r.interval}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {track.caveat ? <p className="mt-4 max-w-prose text-xs text-pretty text-muted-foreground">* {track.caveat}</p> : null}
      <p className="mt-3 max-w-prose text-sm text-pretty text-muted-foreground">
        <Link href={`/${track.id}`} className="text-foreground underline decoration-neutral-6 decoration-dotted underline-offset-4 hover:decoration-foreground">
          {`All ${track.label.toLowerCase()} results, and which gaps are real`}
        </Link>
      </p>
    </section>
  );
}

export function CostCalculator({ tracks }: { tracks: readonly CalculatorTrack[] }) {
  const inputId = useId();
  const [text, setText] = useState(count(DEFAULT_TASKS));
  const [lastValid, setLastValid] = useState(DEFAULT_TASKS);
  const parsed = parseTasks(text);
  const tasks = parsed ?? lastValid;
  const invalid = parsed === null;
  const update = (next: string) => {
    setText(next);
    const n = parseTasks(next);
    if (n !== null) setLastValid(n);
  };

  return (
    <>
      <div className="pb-8">
        <label htmlFor={inputId} className="text-sm font-medium">
          Tasks your agent finishes a month
        </label>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <input
            id={inputId}
            inputMode="numeric"
            autoComplete="off"
            value={text}
            onChange={(e) => update(e.target.value)}
            onBlur={() => {
              if (parsed !== null) setText(count(parsed));
            }}
            aria-invalid={invalid}
            aria-describedby={`${inputId}-hint`}
            className="surface focus-ring h-11 w-36 px-3 text-sm tabular-nums text-foreground"
          />
          <div className="surface inline-flex max-w-full gap-1 overflow-x-auto p-1 [scrollbar-width:none]">
            {PRESETS.map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => update(count(n))}
                aria-pressed={tasks === n}
                className={`focus-ring flex h-9 shrink-0 items-center gap-2 rounded-[0.4rem] px-2.5 text-sm tabular-nums whitespace-nowrap sm:px-3 ${tasks === n ? "bg-neutral-3 text-foreground" : "text-neutral-7 hover:text-foreground"}`}
              >
                {tasks === n ? <span aria-hidden className="size-1.5 rounded-full bg-brand" /> : null}
                {count(n)}
              </button>
            ))}
          </div>
        </div>
        <p id={`${inputId}-hint`} role="status" aria-live="polite" className="mt-2 text-xs text-muted-foreground">
          {invalid
            ? `Enter a whole number from 1 to ${count(MAX_TASKS)}. The tables still show ${count(tasks)}.`
            : `Showing monthly cost at ${count(tasks)} finished tasks. A finished task is one the agent got right; spend on failed tasks is already counted in each figure.`}
        </p>
      </div>
      {tracks.map((t) => (
        <TrackTable key={t.id} track={t} tasks={tasks} />
      ))}
    </>
  );
}
