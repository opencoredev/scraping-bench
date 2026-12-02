import { costText, doneText, intervalText, listText, providerById, rankedRuns, tracks } from "@/lib/catalog";
import type { Run, TrackId } from "@/lib/catalog";
import { colorOf } from "@/lib/colors";
import { zeroApiCaveat } from "@/lib/faq";
import type { Faq } from "@/lib/faq";
import { ZERO_API_CHARGE } from "@/lib/notes";
import type { Track } from "@/lib/results";
import { COST_PATH, MODEL, NOT_TESTED, REPO } from "@/lib/site";

/**
 * The free cost calculator at /tools/scraping-cost-calculator: each tested provider's measured cost per finished task,
 * multiplied by the finished tasks a month the visitor enters. Every figure comes from results.json through the catalog helpers.
 */

export const CALCULATOR_PATH = "/tools/scraping-cost-calculator";

/**
 * Tracks the calculator leaves out. Crawl stays out while issue #29 (where the v2 crawl cost and time figures come from)
 * is open; remove it here once that issue is closed and the crawl figures are labelled.
 */
const LEFT_OUT: Partial<Record<TrackId, string>> = {
  crawl: `Crawl isn't in the calculator yet: where the v2 crawl cost figures come from is still being checked (${REPO}/issues/29).`,
};

/** One provider's row, plain data so the client component can render it without importing the results. */
export type CalculatorRow = {
  id: string;
  label: string;
  href: string | null;
  color: string;
  costUsd: number;
  cost: string;
  done: string;
  interval: string;
  /** No API charge was recorded, so the figure is the model's spend alone. */
  modelOnly: boolean;
};

export type CalculatorTrack = { id: TrackId; label: string; tasks: number; what: string; rows: CalculatorRow[]; caveat: string };

const rowOf = (r: Run): CalculatorRow | null => {
  if (r.agent.costPerSuccessUsd === null) return null;
  const p = providerById(r.entry.id);
  return {
    id: r.entry.id,
    label: r.entry.label,
    href: p ? `/providers/${p.slug}` : null,
    color: colorOf(r.entry.id),
    costUsd: r.agent.costPerSuccessUsd,
    cost: costText(r.agent),
    done: doneText(r.agent),
    interval: intervalText(r.agent),
    modelOnly: ZERO_API_CHARGE.has(r.entry.id) || r.entry.raw?.costPerSuccessUsd === 0,
  };
};

function pricedRuns(track: Track): Run[] {
  return rankedRuns(track)
    .filter((r) => r.agent.costPerSuccessUsd !== null)
    .sort((a, b) => (a.agent.costPerSuccessUsd ?? 0) - (b.agent.costPerSuccessUsd ?? 0));
}

const included = tracks.filter((t) => LEFT_OUT[t.id] === undefined);

export const calculatorTracks: readonly CalculatorTrack[] = included.flatMap((t) => {
  const runs = pricedRuns(t);
  const rows = runs.flatMap((r) => rowOf(r) ?? []);
  if (rows.length === 0) return [];
  return [{ id: t.id, label: t.label, tasks: t.tasks, what: t.what, rows, caveat: zeroApiCaveat(runs) }];
});

export const leftOutNotes: readonly string[] = tracks.flatMap((t) => LEFT_OUT[t.id] ?? []);

const lower = (t: { label: string }) => t.label.toLowerCase();

/** Every run that shows the same cost as `first` at the precision on the page, so a rounded tie names everyone in it. */
const tiedWith = (runs: readonly Run[], first: Run): Run[] => runs.filter((r) => costText(r.agent) === costText(first.agent));

/** "scrape: TinyFish at 0.71¢, or Spider at 0.88¢ among APIs that charged for calls" for each included track. */
function cheapestParts(): string[] {
  return included.flatMap((t) => {
    const runs = pricedRuns(t);
    const [c] = runs;
    if (!c) return [];
    const lowest = tiedWith(runs, c);
    const charged = runs.filter((r) => !ZERO_API_CHARGE.has(r.entry.id) && r.entry.raw?.costPerSuccessUsd !== 0);
    const [firstCharged] = charged;
    const also =
      firstCharged && !lowest.some((r) => r.entry.id === firstCharged.entry.id)
        ? `, or ${listText(tiedWith(charged, firstCharged).map((r) => r.entry.label))} at ${costText(firstCharged.agent)} among APIs that charged for calls`
        : "";
    return [`${lower(t)}: ${listText(lowest.map((r) => r.entry.label))} at ${costText(c.agent)}${lowest.length > 1 ? " each" : ""}${also}`];
  });
}

/** Every run named as lowest on an included track, rounded ties included, so the caveat covers each of them. */
const namedLowest = (): Run[] =>
  included.flatMap((t) => {
    const runs = pricedRuns(t);
    const [c] = runs;
    return c ? tiedWith(runs, c) : [];
  });

export const CALCULATOR_SUMMARY = `Monthly spend for each tested web data API at your volume, from its measured cost per finished task on ${listText(included.map(lower))}.`;

/** Short answers for the page and its FAQPage JSON-LD, so both say exactly the same thing. */
export const calculatorFaqs: readonly Faq[] = [
  {
    question: "What's the cheapest web scraping API per successful page for an AI agent?",
    answer: `Measured as cost per finished task (API and model spend, failed tasks included, divided by tasks the agent got right), the lowest on each track was: ${cheapestParts().join("; ")}. ${zeroApiCaveat(namedLowest())}`.trim(),
    links: [{ href: COST_PATH, label: "What cost per finished task means" }],
  },
  {
    question: "How does the calculator work out a monthly cost?",
    answer: `It multiplies each provider's measured cost per finished task by the finished tasks a month you enter. That figure already includes the spend on tasks that failed, the calls the agent retried within each task's limits, and the model's spend on reading every response (a list-price estimate for ${MODEL}). If your agent retries more or less than it did in the benchmark, your spend changes with it. The tables multiply the unrounded cost, so two providers shown at the same cost per task can differ slightly per month. It doesn't model plan tiers, monthly minimums or volume discounts.`,
    links: [],
  },
  {
    question: "How far can these monthly figures be trusted?",
    answer: `They scale one benchmark run, from one server, with ${MODEL} as the only agent model, at test volume. The tasks-done figures have 95% intervals, but the costs don't, so a small cost difference isn't a ranking. Check each provider's current pricing for your own volume before you choose.`,
    links: [{ href: "/methodology", label: "Methodology" }],
  },
  {
    question: `Were ${NOT_TESTED} tested?`,
    answer: `No. This benchmark has no numbers for ${NOT_TESTED}, so they aren't in the calculator.`,
    links: [],
  },
];
