import { costText, doneText, intervalText, leaders, providerById, rankedRuns, standingText, timeText, tracks } from "@/lib/catalog";
import type { Run, TrackId } from "@/lib/catalog";
import { colorOf } from "@/lib/colors";
import { zeroApiCaveat } from "@/lib/faq";
import type { Faq } from "@/lib/faq";
import { TESTED_AS } from "@/lib/notes";
import { LATER_RUN, LIST_PRICED } from "@/lib/pairs";
import type { Track } from "@/lib/results";
import { COST_PATH, MODEL, NOISE_PATH, NOT_TESTED, REPO } from "@/lib/site";

/**
 * The free API picker at /tools/scraping-api-picker: the tested providers on one job, in order of what the visitor cares
 * about most. Rows are built here from results.json through the catalog helpers; the client component only sorts and filters them.
 */

export const PICKER_PATH = "/tools/scraping-api-picker";

/** What the visitor cares about most. Only tasks done has intervals, so it's the only order that can say "too close to call". */
export type Priority = "done" | "speed" | "cost";

/**
 * Orders a track leaves out. Crawl's cost and time stay out while issue #29 (how the v2 crawl figures were produced) is
 * open, the same reason the cost calculator and the compare summaries leave crawl out. Tasks done still shows.
 */
const LEFT_OUT: Partial<Record<TrackId, { priorities: readonly Priority[]; note: string }>> = {
  crawl: {
    priorities: ["speed", "cost"],
    note: `Crawl's tasks done grade the returned URLs only; how well the HTML titles matched is reported separately (${REPO}/blob/main/docs/MEASURE-v2.md). Crawl can only be ordered by tasks done: how the v2 crawl cost and time figures were produced is still being checked (${REPO}/issues/29).`,
  },
};

/**
 * Where a provider stands on tasks done, from the track's published paired comparisons (population.comparisons): each
 * provider against the track's reference leader, resolved when the 95% interval excludes zero. With a shared lead the
 * reference is one of the leaders, named in the row.
 */
export type Standing =
  | { kind: "lead"; shared: boolean }
  | { kind: "close"; reference: string }
  | { kind: "behind"; reference: string; points: number }
  | { kind: "unpublished" };

function standingOf(track: Track, run: Run): Standing {
  const top = leaders(track);
  if (top.some((r) => r.entry.id === run.entry.id)) return { kind: "lead", shared: top.length > 1 };
  const c = track.population?.comparisons.find((x) => x.provider === run.entry.label);
  if (!c) return { kind: "unpublished" };
  return c.resolved && c.difference !== null ? { kind: "behind", reference: c.reference, points: Math.round(-c.difference * 100) } : { kind: "close", reference: c.reference };
}

function standingLabel(s: Standing): string {
  switch (s.kind) {
    case "lead":
      return s.shared ? "Tied for most tasks done" : "Most tasks done";
    case "close":
      return `Too close to call with ${s.reference}`;
    case "behind":
      return `Behind ${s.reference} by ${s.points} points (interval excludes zero)`;
    case "unpublished":
      return "No published comparison with the leader";
    default: {
      const _exhaustive: never = s;
      return _exhaustive;
    }
  }
}

/** One provider's row, plain data so the client component can render it without importing the results. */
export type PickerRow = {
  id: string;
  label: string;
  href: string | null;
  color: string;
  rate: number;
  done: string;
  interval: string;
  standing: Standing["kind"];
  standingText: string;
  costUsd: number | null;
  cost: string;
  medianMs: number | null;
  time: string;
};

export type PickerTrack = {
  id: TrackId;
  label: string;
  tasks: number;
  what: string;
  /** The orders this track offers, tasks done first. */
  priorities: readonly [Priority, ...Priority[]];
  /** Best first on tasks done; the component re-sorts for the other orders. */
  rows: readonly PickerRow[];
  /** What the data can say about the lead, from standingText, never more than the interval allows. */
  lead: string;
  /** Caveats that change how this track's rows read, for the providers on it. */
  notes: readonly string[];
};

/** Cost and time are left out of a row entirely (not just hidden) when the track can't be ordered by them. */
const rowOf = (track: Track, run: Run, priorities: readonly Priority[]): PickerRow => {
  const p = providerById(run.entry.id);
  const standing = standingOf(track, run);
  return {
    id: run.entry.id,
    label: run.entry.label,
    href: p ? `/providers/${p.slug}` : null,
    color: colorOf(run.entry.id),
    rate: run.agent.rate,
    done: doneText(run.agent),
    interval: intervalText(run.agent),
    standing: standing.kind,
    standingText: standingLabel(standing),
    costUsd: priorities.includes("cost") ? run.agent.costPerSuccessUsd : null,
    cost: priorities.includes("cost") ? costText(run.agent) : "",
    medianMs: priorities.includes("speed") ? run.agent.medianMs : null,
    time: priorities.includes("speed") ? timeText(run.agent) : "",
  };
};

function notesOf(track: Track, runs: readonly Run[], priorities: readonly Priority[]): string[] {
  const testedAs = runs.flatMap((r) => TESTED_AS[r.entry.id] ?? []);
  const listPriced = priorities.includes("cost") ? runs.filter((r) => LIST_PRICED.has(r.entry.id)).map((r) => `${r.entry.label} reports no charge per call, so its API cost is each call priced at its published list rate, an estimate.`) : [];
  const later = priorities.includes("speed") ? runs.filter((r) => LATER_RUN.has(r.entry.id)).map((r) => `${r.entry.label}'s calls ran on a later day than the others'.`) : [];
  const zero = priorities.includes("cost") ? zeroApiCaveat(runs) : "";
  const leftOut = LEFT_OUT[track.id]?.note;
  return [...new Set([...testedAs, ...listPriced, ...later, ...(zero ? [zero] : []), ...(leftOut ? [leftOut] : [])])];
}

const ALL: readonly Priority[] = ["done", "speed", "cost"];

export const pickerTracks: readonly PickerTrack[] = tracks.flatMap((t) => {
  const runs = rankedRuns(t);
  const [first] = runs;
  if (!first) return [];
  const skip = LEFT_OUT[t.id]?.priorities ?? [];
  const priorities: [Priority, ...Priority[]] = ["done", ...ALL.filter((p) => p !== "done" && !skip.includes(p))];
  return [{ id: t.id, label: t.label, tasks: t.tasks, what: t.what, priorities, rows: runs.map((r) => rowOf(t, r, priorities)), lead: standingText(first), notes: notesOf(t, runs, priorities) }];
});

const providerCount = new Set(pickerTracks.flatMap((t) => t.rows.map((r) => r.id))).size;
const names = pickerTracks.map((t) => t.label.toLowerCase());
/** "scrape, search, map or crawl": the visitor picks one job. */
export const PICKER_JOBS = names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} or ${names[names.length - 1]}`;

export const PICKER_SUMMARY = `Pick a job (${PICKER_JOBS}) and what matters most to see the ${providerCount} tested web data APIs in order, with providers the data can't separate marked too close to call.`;

/** One sentence per track on its leader, for the first short answer. */
const leadParts = (): string[] => pickerTracks.map((t) => `On ${t.label.toLowerCase()}: ${t.lead}`);

/** Short answers for the page and its FAQPage JSON-LD, so both say exactly the same thing. */
export const pickerFaqs: readonly Faq[] = [
  {
    question: "What is the best web scraping API for AI agents?",
    answer: `It depends on the job, and on most jobs this benchmark can't separate the top few. ${leadParts().join(" ")} No provider led every track. ${NOT_TESTED} weren't tested.`,
    links: [{ href: NOISE_PATH, label: "Why most gaps are noise" }],
  },
  {
    question: "How does the picker decide what's too close to call?",
    answer: `Each provider is compared with its track's leader on the same tasks, with a 95% interval from a bootstrap that resamples whole sites. If that interval includes zero, the picker marks the provider too close to call with the leader; if it excludes zero, the provider is marked behind by the measured gap. When two providers tie for the lead, the comparison is with the leader the benchmark used, named in the row. Cost and time have no intervals, so ordering by them shows the measured order, not a ranking.`,
    links: [{ href: "/methodology", label: "How tasks are graded" }],
  },
  {
    question: "What do speed and cost mean here?",
    answer: `Speed is the median time per task over the tasks each provider finished: its original call time plus the re-measured time for every ${MODEL} turn, from one server. Cost is cost per finished task: API and model spend on the track, failed tasks included, divided by the tasks the agent got right, with the model's spend at list price. Everything ran on free plans.`,
    links: [
      { href: COST_PATH, label: "What cost per finished task means" },
      { href: "/tools/scraping-cost-calculator", label: "Monthly cost at your volume" },
    ],
  },
  {
    question: `Were ${NOT_TESTED} tested?`,
    answer: `No. This benchmark has no numbers for ${NOT_TESTED}, so they aren't in the picker.`,
    links: [],
  },
];
