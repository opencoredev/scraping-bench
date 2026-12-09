import { costText, doneText, listText, runOn, timeText } from "@/lib/catalog";
import type { Comparison, Run, TrackId } from "@/lib/catalog";
import { pairAnswer, pairGap, pairTracks } from "@/lib/answers";
import { CALCULATOR_PATH } from "@/lib/calculator";
import { COST_PATH } from "@/lib/cost";
import type { Faq } from "@/lib/faq";
import { zeroApiCaveat } from "@/lib/faq";
import { CALL_LIMIT, callLimits, PROVIDER_NOTES, searchedName, TESTED_AS } from "@/lib/notes";
import { formatPct } from "@/lib/results";
import type { Track } from "@/lib/results";
import { MODEL, REPO } from "@/lib/site";

/**
 * Compare pages that add an at-a-glance table and a few questions with FAQPage JSON-LD, all built from results.json.
 * Added one pair at a time, like PAIR_LEADS, so each change can be evaluated on its own in Search Console.
 */
const PAIR_DEPTH: ReadonlySet<string> = new Set([
  "firecrawl-vs-context-dev",
  "string-vs-firecrawl",
  "firecrawl-vs-jina",
  "firecrawl-vs-linkup",
  "firecrawl-vs-browserbase",
  "firecrawl-vs-spider",
  "firecrawl-vs-scrapfly",
]);

/**
 * Tracks this summary leaves out: how the v2 crawl figures were produced is still being checked (issue #29), the same
 * reason the cost calculator leaves crawl out. The per-track section further down the page is unchanged.
 */
const LEFT_OUT: ReadonlySet<TrackId> = new Set(["crawl"]);
const LEFT_OUT_NOTE = "Crawl isn't in this summary: how the v2 crawl figures were produced is still being checked in issue #29.";
const LEFT_OUT_LINK = { href: `${REPO}/issues/29`, label: "Issue #29" };

/**
 * Providers whose API cost is a list-price equivalent, not a recorded charge: Browserbase reports no usage or spend, so
 * src/adapters/browserbase.ts prices each call at its published rate (results/campaign-v2/reconciliation.md, "list USD").
 */
export const LIST_PRICED: ReadonlySet<string> = new Set(["browserbase"]);

/** Providers whose calls ran on a later day than the rest of the v2 run: String joined on 2026-10-24. */
export const LATER_RUN: ReadonlySet<string> = new Set(["string"]);

const lower = (t: Track) => t.label.toLowerCase();

const TRACK_JOB: Record<TrackId, string> = {
  scrape: "scraping",
  search: "web search",
  map: "mapping a site's URLs",
  crawl: "crawling",
};

type Pair = { track: Track; a: Run; b: Run };

function pairsOf(c: Comparison): Pair[] {
  return pairTracks(c).flatMap((track) => {
    if (LEFT_OUT.has(track.id)) return [];
    const a = runOn(c.a, track.id);
    const b = runOn(c.b, track.id);
    return a && b ? [{ track, a, b }] : [];
  });
}

/** A short label for what the benchmark can say about one track's gap. */
function gapLabel({ track, a, b }: Pair): string {
  const gap = pairGap(track, a, b);
  switch (gap.kind) {
    case "tied":
      return "Tied";
    case "tested":
      return gap.real ? "Real: its 95% interval excludes zero" : "Too small to call";
    case "untested":
      return "Not tested head to head";
    default: {
      const _exhaustive: never = gap;
      return _exhaustive;
    }
  }
}

export type GlanceRow = {
  track: Track;
  done: [string, string];
  cost: [string, string];
  time: [string, string];
  gap: string;
};

export type GlanceNote = { text: string; link: { href: string; label: string } };

export type PairDepth = { rows: GlanceRow[]; notes: GlanceNote[]; faqs: [Faq, ...Faq[]] };

/** One sentence per track comparing a measure, or null when the two read the same once rounded. */
function measureSentence({ p, text, value, less }: { p: Pair; text: (r: Run) => string; value: (r: Run) => number | null; less: string }): string | null {
  const va = value(p.a);
  const vb = value(p.b);
  if (va === null || vb === null) return null;
  if (text(p.a) === text(p.b)) return `on ${lower(p.track)}, both ${text(p.a)}`;
  const [lo, hi] = va < vb ? [p.a, p.b] : [p.b, p.a];
  return `on ${lower(p.track)}, ${lo.entry.label} ${less} (${text(lo)} against ${text(hi)})`;
}

function betterFaq(c: Comparison, pairs: Pair[]): Faq | null {
  const answer = pairAnswer(c);
  const first = pairs[0];
  if (!answer || !first) return null;
  const [hi, lo] = first.b.agent.rate > first.a.agent.rate ? [first.b, first.a] : [first.a, first.b];
  const gap = pairGap(first.track, first.a, first.b);
  const opener =
    gap.kind === "tested"
      ? gap.real
        ? `Yes, on task completion for this benchmark's ${lower(first.track)} tasks.`
        : "Not by a margin that rules out chance."
      : gap.kind === "tied"
        ? "Neither: they finished the same number of tasks."
        : "The benchmark can't name one.";
  const others = pairs.slice(1).map((p) => lower(p.track));
  // What each provider was tested as, and its first note on the lead track, so a quoted answer keeps the page's caveats.
  const scope = [c.a, c.b].flatMap((p) => [
    TESTED_AS[p.id] ?? null,
    ...(PROVIDER_NOTES[p.id] ?? []).filter((n) => n.track === first.track.id).slice(0, 1).map((n) => n.text),
  ]);
  return {
    question: `Is ${searchedName(hi.entry)} better than ${searchedName(lo.entry)} for ${TRACK_JOB[first.track.id]}?`,
    answer: [opener, answer.lead, ...scope, others.length > 0 ? `The table above also has ${listText(others)}.` : null]
      .filter((s): s is string => s !== null)
      .join(" "),
    links: [
      { href: `/${first.track.id}`, label: `Every provider on ${lower(first.track)}` },
      { href: "/methodology", label: "When a gap counts" },
    ],
  };
}

function cheaperFaq(c: Comparison, pairs: Pair[]): Faq | null {
  const parts = pairs.flatMap((p) => measureSentence({ p, text: (r) => costText(r.agent), value: (r) => r.agent.costPerSuccessUsd, less: "cost less" }) ?? []);
  if (parts.length === 0) return null;
  const caveat = zeroApiCaveat(pairs.flatMap((p) => [p.a, p.b]));
  const listPriced = [c.a, c.b].filter((p) => LIST_PRICED.has(p.id));
  return {
    question: `Which is cheaper per finished task, ${searchedName(c.a)} or ${searchedName(c.b)}?`,
    answer: [
      `Per finished task: ${parts.join("; ")}.`,
      `Each figure is the provider's API cost (reported charge or list-price estimate) for the calls the measurement used plus ${MODEL}'s model spend at list price (an estimate), failed attempts included, divided by tasks done. The calls ran on free plans from one server.`,
      ...listPriced.map((p) => `${p.label} reports no charge per call, so its API cost is each call priced at ${p.label}'s published list rate, also an estimate.`),
      "No interval was published for cost, so a small difference isn't a ranking.",
      ...callLimits([c.a, c.b]),
      caveat || null,
      c.shared.some((t) => LEFT_OUT.has(t.id)) ? LEFT_OUT_NOTE : null,
    ]
      .filter((s): s is string => s !== null)
      .join(" "),
    links: [
      { href: COST_PATH, label: "What cost per finished task means" },
      { href: CALCULATOR_PATH, label: "Monthly cost at your volume" },
      ...(c.shared.some((t) => LEFT_OUT.has(t.id)) ? [LEFT_OUT_LINK] : []),
    ],
  };
}

function fasterFaq(c: Comparison, pairs: Pair[]): Faq | null {
  const parts = pairs.flatMap((p) => measureSentence({ p, text: (r) => timeText(r.agent), value: (r) => r.agent.medianMs, less: "was faster" }) ?? []);
  if (parts.length === 0) return null;
  const [later, other] = LATER_RUN.has(c.a.id) && !LATER_RUN.has(c.b.id) ? [c.a, c.b] : LATER_RUN.has(c.b.id) && !LATER_RUN.has(c.a.id) ? [c.b, c.a] : [null, null];
  return {
    question: `Which is faster, ${searchedName(c.a)} or ${searchedName(c.b)}?`,
    answer: [
      `Median time per task, over the tasks each one finished: ${parts.join("; ")}.`,
      "Each time is the provider's original call time plus the re-measured model time, from one server.",
      later ? `${later.label}'s calls ran on a later day than ${other.label}'s.` : null,
      "No interval was published for time, so a small difference isn't a ranking.",
      ...callLimits([c.a, c.b]),
      c.shared.some((t) => LEFT_OUT.has(t.id)) ? LEFT_OUT_NOTE : null,
    ]
      .filter((s): s is string => s !== null)
      .join(" "),
    links: [{ href: "/methodology", label: "How time is measured" }, ...(c.shared.some((t) => LEFT_OUT.has(t.id)) ? [LEFT_OUT_LINK] : [])],
  };
}

/** The table and questions for a compare page, or null for pages that don't have them yet. */
export function pairDepth(c: Comparison): PairDepth | null {
  if (!PAIR_DEPTH.has(c.slug)) return null;
  const pairs = pairsOf(c);
  const rows = pairs.map(
    (p): GlanceRow => ({
      track: p.track,
      done: [doneText(p.a.agent), doneText(p.b.agent)],
      cost: [costText(p.a.agent), costText(p.b.agent)],
      time: [timeText(p.a.agent), timeText(p.b.agent)],
      gap: gapLabel(p),
    }),
  );
  const faqs = [betterFaq(c, pairs), cheaperFaq(c, pairs), fasterFaq(c, pairs)].filter((f): f is Faq => f !== null);
  const [first, ...rest] = faqs;
  if (!first) return null;
  const limitNotes = [c.a, c.b].flatMap((p): GlanceNote[] => {
    const text = CALL_LIMIT[p.id];
    return text ? [{ text, link: { href: `/providers/${p.slug}`, label: `How ${p.label} was called` } }] : [];
  });
  const leftOut = c.shared.some((t) => LEFT_OUT.has(t.id)) ? [{ text: LEFT_OUT_NOTE, link: LEFT_OUT_LINK }] : [];
  return { rows, notes: [...limitNotes, ...leftOut], faqs: [first, ...rest] };
}

/** One line for llms.txt: the pair's tasks done on each shared track, for pages that carry the table. */
export function pairSummary(c: Comparison): string | null {
  if (!PAIR_DEPTH.has(c.slug)) return null;
  const pairs = pairsOf(c);
  if (pairs.length === 0) return null;
  const done = `tasks done, ${pairs.map(({ track, a, b }) => `${lower(track)} ${a.entry.label} ${formatPct(a.agent.rate)} vs ${b.entry.label} ${formatPct(b.agent.rate)} (${gapLabel({ track, a, b }).toLowerCase()})`).join("; ")}`;
  return [done, ...callLimits([c.a, c.b])].join(". ");
}
