"use client";

import Link from "next/link";
import { useState } from "react";
import type { PickerRow, PickerTrack, Priority } from "@/lib/picker";

/** The picker's only state is the job and the order, so the server render (scrape, tasks done) already shows a full table. */

const PRIORITY_LABELS: Record<Priority, string> = { done: "Tasks done", speed: "Speed", cost: "Cost per finished task" };

/** Lowest first, unmeasured last. */
const ascending = (value: (r: PickerRow) => number | null) => (a: PickerRow, b: PickerRow): number => {
  const x = value(a);
  const y = value(b);
  if (x === null) return y === null ? 0 : 1;
  if (y === null) return -1;
  return x - y;
};

function ordered(rows: readonly PickerRow[], priority: Priority): PickerRow[] {
  switch (priority) {
    case "done":
      return [...rows];
    case "speed":
      return [...rows].sort(ascending((r) => r.medianMs));
    case "cost":
      return [...rows].sort(ascending((r) => r.costUsd));
    default: {
      const _exhaustive: never = priority;
      return _exhaustive;
    }
  }
}

const ORDER_NOTE: Record<Priority, string> = {
  done: "Most tasks done first. Providers marked too close to call can't be told apart from the leader by this run.",
  speed: "Fastest median time first. Times have no intervals, so a small difference isn't a ranking; the standing column still shows what tasks done can say.",
  cost: "Lowest cost per finished task first. Costs have no intervals, so a small difference isn't a ranking; the standing column still shows what tasks done can say.",
};

function Choice({ label, pressed, onClick }: { label: string; pressed: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={pressed}
      className={`focus-ring flex h-9 shrink-0 items-center gap-2 rounded-[0.4rem] px-2.5 text-sm whitespace-nowrap sm:px-3 ${pressed ? "bg-neutral-3 text-foreground" : "text-neutral-7 hover:text-foreground"}`}
    >
      {pressed ? <span aria-hidden className="size-1.5 rounded-full bg-brand" /> : null}
      {label}
    </button>
  );
}

const standingClass = (s: PickerRow["standing"]): string => (s === "lead" ? "text-foreground" : "text-muted-foreground");

export function ScrapingApiPicker({ tracks }: { tracks: readonly PickerTrack[] }) {
  const [trackId, setTrackId] = useState(tracks[0]?.id);
  const [wanted, setWanted] = useState<Priority>("done");
  const track = tracks.find((t) => t.id === trackId) ?? tracks[0];
  if (!track) return null;
  const priority: Priority = track.priorities.includes(wanted) ? wanted : "done";
  const rows = ordered(track.rows, priority);

  return (
    <div className="pb-8">
      <fieldset>
        <legend className="text-sm font-medium">The job</legend>
        <div className="surface mt-2 inline-flex max-w-full gap-1 overflow-x-auto p-1 [scrollbar-width:none]">
          {tracks.map((t) => (
            <Choice key={t.id} label={t.label} pressed={t.id === track.id} onClick={() => setTrackId(t.id)} />
          ))}
        </div>
      </fieldset>
      <fieldset className="mt-5">
        <legend className="text-sm font-medium">What matters most</legend>
        <div className="surface mt-2 inline-flex max-w-full gap-1 overflow-x-auto p-1 [scrollbar-width:none]">
          {track.priorities.map((p) => (
            <Choice key={p} label={PRIORITY_LABELS[p]} pressed={p === priority} onClick={() => setWanted(p)} />
          ))}
        </div>
      </fieldset>

      <section aria-live="polite" className="mt-10">
        <h2 className="text-base font-medium">
          {track.label} <span className="ml-1 text-sm font-normal text-muted-foreground">{`${track.tasks} tasks · ${track.what}`}</span>
        </h2>
        <p className="mt-3 max-w-prose text-sm text-pretty text-foreground">{track.lead}</p>
        <div className="surface relative mt-5 overflow-x-auto px-4 py-2 sm:px-6">
          <table className="w-full min-w-[680px] table-fixed text-left text-sm tabular-nums">
            <caption className="sr-only">{`${track.label} providers ordered by ${PRIORITY_LABELS[priority].toLowerCase()}`}</caption>
            <thead className="text-xs text-muted-foreground">
              <tr className="border-b border-border">
                <th scope="col" className="w-[18%] py-2 pr-4 font-normal">Provider</th>
                <th scope="col" className="w-[30%] py-2 pr-4 font-normal">Standing on tasks done</th>
                <th scope="col" className={`w-[18%] py-2 pr-4 font-normal ${priority === "done" ? "text-brand" : ""}`}>Tasks done</th>
                <th scope="col" className={`w-[17%] py-2 pr-4 font-normal ${priority === "cost" ? "text-brand" : ""}`}>Cost per finished task</th>
                <th scope="col" className={`py-2 font-normal ${priority === "speed" ? "text-brand" : ""}`}>Median time</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-b border-border/60 align-top">
                  <th scope="row" className="py-2.5 pr-4 font-medium">
                    {r.href ? (
                      <Link href={r.href} className="hover:underline" style={{ color: r.color }}>
                        {r.label}
                      </Link>
                    ) : (
                      r.label
                    )}
                  </th>
                  <td className={`py-2.5 pr-4 ${standingClass(r.standing)}`}>{r.standingText}</td>
                  <td className="py-2.5 pr-4">
                    {r.done}
                    <span className="block text-xs text-muted-foreground">{`95%: ${r.interval}`}</span>
                  </td>
                  <td className="py-2.5 pr-4">{track.priorities.includes("cost") ? r.cost : "—"}</td>
                  <td className="py-2.5">{track.priorities.includes("speed") ? r.time : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-4 max-w-prose text-xs text-pretty text-muted-foreground">{ORDER_NOTE[priority]}</p>
        {track.notes.length > 0 ? <p className="mt-2 max-w-prose text-xs text-pretty text-muted-foreground">{track.notes.join(" ")}</p> : null}
        <p className="mt-3 max-w-prose text-sm text-pretty text-muted-foreground">
          <Link href={`/${track.id}`} className="text-foreground underline decoration-neutral-6 decoration-dotted underline-offset-4 hover:decoration-foreground">
            {`All ${track.label.toLowerCase()} results, with charts`}
          </Link>
        </p>
      </section>
    </div>
  );
}
