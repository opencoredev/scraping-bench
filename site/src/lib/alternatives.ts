import { REFERENCE_ID, pairGap } from "@/lib/answers";
import type { PairGap } from "@/lib/answers";
import { comparisonsWith, costText, detectedGap, doneText, leaders, listText, providerById, rankedRuns, runOn, standingText, trackById, tracks } from "@/lib/catalog";
import type { Comparison, Provider, Run } from "@/lib/catalog";
import { zeroApiCaveat } from "@/lib/faq";
import type { Faq } from "@/lib/faq";
import { PROVIDER_NOTES, TESTED_AS } from "@/lib/notes";
import { formatPct } from "@/lib/results";
import type { Track } from "@/lib/results";
import { NOT_TESTED, V2_WHEN, V3_NAME, V3_SUMMARY } from "@/lib/site";
import { V3_PATH } from "@/lib/v3";

/**
 * "<provider> alternatives" pages: every tested provider set against one provider on the tracks both ran, from results.json.
 * Gaps are only called when the benchmark tested them (see `pairGap`), so most rows say the gap is too small or untested.
 */

export const ALTERNATIVES_PATH = "/firecrawl-alternatives";
export const JINA_ALTERNATIVES_PATH = "/jina-reader-alternatives";
export const CONTEXT_DEV_ALTERNATIVES_PATH = "/context-dev-alternatives";

const JINA_ID = "jina";
const CONTEXT_DEV_ID = "contextdev";

/** Names that show up in "alternatives" listicles but were never part of this benchmark. No numbers exist for them. */
const NEVER_BENCHMARKED = "Apify, Crawl4AI and ZenRows";

export const notTestedAlternatives = `${NOT_TESTED} weren't tested, and ${NEVER_BENCHMARKED} were never part of this benchmark, so this page has no numbers for them.`;

export type AlternativeRow = { run: Run; gap: PairGap; comparison: Comparison | undefined };

export type TrackAlternatives = { track: Track; reference: Run; rows: AlternativeRow[]; standing: string; cheaper: Run[] };

/** One scrape run's page coverage: the share of sentences sampled from each page's own text that reached the agent. */
export type TextKeptRow = { run: Run; mean: number; low: number | null; high: number | null; pages: number };

/** Page coverage on scrape for the reference and every alternative, most text kept first. */
export type TextKept = { reference: TextKeptRow; rows: [TextKeptRow, ...TextKeptRow[]] };

/** Jobs: one provider's run on each of the reference's tracks, null where it wasn't in that track. */
export type JobsRow = { provider: Provider; cells: { track: Track; run: Run | null }[] };

/** Which tracks the reference and each alternative ran, the reference's row first, most tracks first. */
export type Jobs = { reference: JobsRow; rows: JobsRow[] };

/** One alternative's row on one of a pair of the reference's tracks. */
export type PairCell = { t: TrackAlternatives; row: AlternativeRow };

/** An alternative that ran both tracks of a pair alongside the reference. */
export type PairRow = { provider: Provider; cells: [PairCell, PairCell] };

/** Two of the reference's tracks, and every alternative that ran both, in the first track's order. */
export type TrackPair = { tracks: [TrackAlternatives, TrackAlternatives]; rows: [PairRow, ...PairRow[]] };

/**
 * `caveats` are the reference provider's own notes (what was tested, budgets), which change how every row should be read.
 * `textKept` is only set where the reference is mainly used to turn a URL into text for a model (Jina Reader).
 * `jobs` is only set where the reference is used for every job (Firecrawl: scrape, search, map and crawl).
 * `pair` is only set where buyers ask about two jobs together (Context.dev: scraping and crawling).
 */
export type Alternatives = {
  reference: Provider;
  path: string;
  tested: Provider[];
  byTrack: TrackAlternatives[];
  caveats: string[];
  textKept: TextKept | null;
  jobs: Jobs | null;
  pair: TrackPair | null;
};

/** How one alternative stands against the reference on one track, never claiming more than the benchmark tested. */
export function gapText({ run, gap }: AlternativeRow, reference: Run): string {
  switch (gap.kind) {
    case "tied":
      return "Same tasks done";
    case "untested":
      return "Not tested head to head";
    case "tested": {
      const ahead = run.agent.rate > reference.agent.rate;
      if (!gap.real) return "Gap too small to rule out chance";
      return ahead ? "More tasks done; the gap rules out chance" : "Fewer tasks done; the gap rules out chance";
    }
    default: {
      const _exhaustive: never = gap;
      return _exhaustive;
    }
  }
}

/** The published comparison between two runs, if the benchmark ran one. When leaders tie, it compares everyone with one co-leader. */
function directComparison(track: Track, a: Run, b: Run) {
  return track.population?.comparisons.find(
    (x) => (x.provider === a.entry.label && x.reference === b.entry.label) || (x.provider === b.entry.label && x.reference === a.entry.label),
  );
}

/** `pairGap`, plus the pairs a tied lead hides from it: a direct comparison with the co-leader the benchmark used as its reference. */
function rowGap(track: Track, run: Run, own: Run): PairGap {
  const gap = pairGap(track, run, own);
  if (gap.kind !== "untested") return gap;
  const direct = directComparison(track, run, own);
  return direct ? { kind: "tested", real: direct.resolved } : gap;
}

/**
 * `standingText`, except when the lead is tied and the reference trails it: `standingText` then names the first co-leader,
 * which may not be the one the benchmark compared it with. Name the tie and the co-leader that was tested instead.
 */
function standingFor(track: Track, own: Run): string {
  const top = leaders(track);
  if (top.length < 2 || top.some((r) => r.entry.id === own.entry.id)) return standingText(own);
  const direct = top.flatMap((r) => directComparison(track, r, own) ?? [])[0];
  if (!direct) return standingText(own);
  const gap = Math.round(Math.abs((top[0]?.agent.rate ?? own.agent.rate) - own.agent.rate) * 100);
  return `${own.entry.label} is behind ${listText(top.map((r) => r.entry.label))} (${formatPct(top[0]?.agent.rate ?? 0)}), which tied for the lead. The benchmark tested its ${gap}-point gap to ${direct.reference}, and it is ${
    direct.resolved ? "big enough to rule out chance" : "too small to rule out chance"
  }.`;
}

function onTrack(reference: Provider, track: Track): TrackAlternatives | null {
  const own = runOn(reference, track.id);
  if (!own) return null;
  const rows = rankedRuns(track)
    .filter((r) => r.entry.id !== reference.id)
    .map((run) => ({
      run,
      gap: rowGap(track, run, own),
      comparison: comparisonsWith(reference).find((c) => c.a.id === run.entry.id || c.b.id === run.entry.id),
    }));
  const ownCost = own.agent.costPerSuccessUsd;
  const cheaper = ownCost === null ? [] : rows.map((r) => r.run).filter((r) => r.agent.costPerSuccessUsd !== null && r.agent.costPerSuccessUsd < ownCost);
  return { track, reference: own, rows, standing: standingFor(track, own), cheaper };
}

/** Page coverage for every scrape run that has it, the reference's first in `reference`, null when the reference has none. */
function textKeptFor(reference: Provider): TextKept | null {
  const track = trackById("scrape");
  if (!track) return null;
  const all = rankedRuns(track)
    .flatMap((run): TextKeptRow[] => {
      const c = run.entry.coverage;
      return c && c.mean !== null ? [{ run, mean: c.mean, low: c.ci[0], high: c.ci[1], pages: c.pages }] : [];
    })
    .sort((a, b) => b.mean - a.mean);
  const own = all.find((r) => r.run.entry.id === reference.id);
  const [first, ...rest] = all;
  if (!own || !first || rest.length === 0) return null;
  return { reference: own, rows: [first, ...rest] };
}

/** Labels of the runs that share the shown (rounded) value, so ties are named together. */
const sharing = (rows: TextKeptRow[], shown: string, value: (r: TextKeptRow) => string): string => listText(rows.filter((r) => value(r) === shown).map((r) => r.run.entry.label));

/**
 * What reached the agent from each response, read as text kept and answers present, never as a ranking of gaps:
 * these measures have intervals but no head-to-head tests, so no difference is called.
 */
export function textKeptText(k: TextKept): string {
  const own = k.reference;
  const name = own.run.entry.label;
  const others = k.rows.filter((r) => r.run.entry.id !== own.run.entry.id);
  const pct = (r: TextKeptRow) => formatPct(r.mean);
  const lowest = others.every((r) => r.mean > own.mean);
  const top = others[0];
  const bottom = others[others.length - 1];
  const range =
    top && bottom
      ? lowest
        ? ` Every alternative's response held more, from ${sharing(others, pct(bottom), pct)} (${pct(bottom)}) to ${sharing(others, pct(top), pct)} (${pct(top)}).`
        : ` The alternatives held from ${sharing(others, pct(bottom), pct)} (${pct(bottom)}) to ${sharing(others, pct(top), pct)} (${pct(top)}).`
      : "";
  const coverage = `In ${V2_WHEN}, on the ${own.pages} scrape pages checked against a saved copy, ${name}'s response held ${pct(own)} of the sentences sampled from each page's own text${
    lowest ? `, the lowest of the ${k.rows.length} providers measured` : ""
  }.${range}`;

  const withRaw = others.flatMap((r) => (r.run.entry.raw ? [{ label: r.run.entry.label, raw: r.run.entry.raw }] : []));
  const ownRaw = own.run.entry.raw;
  const rawRates = withRaw.map((r) => r.raw.rate);
  const most = Math.max(...rawRates);
  const least = Math.min(...rawRates);
  const named = (rate: number) => listText(withRaw.filter((r) => r.raw.rate === rate).map((r) => r.label));
  const answer =
    ownRaw && withRaw.length > 0
      ? ` Before any model read it, the answer a task asked for was in ${name}'s response on ${doneText(ownRaw)} tasks; for the alternatives it ranged from ${formatPct(least)} (${named(least)}) to ${formatPct(most)} (${named(most)}).`
      : "";
  return `${coverage}${answer} These measures have intervals but no head-to-head tests, so this page doesn't say which of these differences rule out chance.`;
}

/** The reference's tracks for one provider, from the runs already set against the reference. */
function jobsRow(provider: Provider, byTrack: TrackAlternatives[]): JobsRow {
  return {
    provider,
    cells: byTrack.map((t) => ({
      track: t.track,
      run: t.reference.entry.id === provider.id ? t.reference : (t.rows.find((r) => r.run.entry.id === provider.id)?.run ?? null),
    })),
  };
}

const ranCount = (r: JobsRow): number => r.cells.filter((c) => c.run !== null).length;

function jobsFor(reference: Provider, tested: Provider[], byTrack: TrackAlternatives[]): Jobs {
  const rows = tested.map((p) => jobsRow(p, byTrack));
  return { reference: jobsRow(reference, byTrack), rows: [...rows].sort((a, b) => ranCount(b) - ranCount(a)) };
}

/** Alternatives that ran every one of the reference's tracks. */
const fullRows = (j: Jobs): JobsRow[] => j.rows.filter((r) => ranCount(r) === ranCount(j.reference));

const COUNT_WORDS = ["no", "one", "two", "three", "four", "five", "six"];
const countWord = (n: number): string => COUNT_WORDS[n] ?? String(n);

const ranTracks = (r: JobsRow): string[] => r.cells.flatMap((c) => (c.run ? [c.track.label.toLowerCase()] : []));

/**
 * Who ran every one of the reference's tracks, and which part of it each other alternative ran, grouped by the same set of tracks.
 * Not running a track here means the provider wasn't in that part of the benchmark, not that it lacks the feature.
 */
export function jobsText(c: Jobs): string {
  const name = c.reference.provider.label;
  const all = ranTracks(c.reference);
  const n = all.length;
  const full = fullRows(c);
  const fullText =
    full.length === 0
      ? `No alternative ran all ${countWord(n)} alongside it.`
      : full.length === 1
        ? `${full[0]?.provider.label} is the only alternative that ran all ${countWord(n)} alongside it.`
        : `${listText(full.map((r) => r.provider.label))} ran all ${countWord(n)} alongside it.`;
  const groups = new Map<string, JobsRow[]>();
  for (const r of c.rows.filter((x) => ranCount(x) < n)) {
    const key = ranTracks(r).join(",");
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  const parts = [...groups.values()].flatMap((rows) => {
    const first = rows[0];
    if (!first) return [];
    const ran = ranTracks(first);
    const verb = rows.length === 1 ? "ran" : "each ran";
    return [`${listText(rows.map((r) => r.provider.label))} ${verb} ${ran.length === 1 ? `${ran[0]} only` : listText(ran)}`];
  });
  const rest = parts.length > 0 ? ` ${parts.join("; ")}.` : "";
  const ranText = n === tracks.length ? `all ${countWord(n)} jobs here: ${listText(all)}` : listText(all);
  return `${name} ran ${ranText}. ${fullText}${rest} A provider missing from a track wasn't part of that track in this benchmark; that doesn't mean it has no such API.`;
}

/**
 * Crawl was replayed from stored responses, and the replay doesn't measure end-to-end cost (docs/METHODOLOGY.md, v2 corrections),
 * so these summaries quote crawl tasks done without a crawl cost.
 */
const NO_COST_SUMMARY: ReadonlySet<string> = new Set(["crawl"]);

const resultText = (track: Track, run: Run): string => (NO_COST_SUMMARY.has(track.id) ? doneText(run.agent) : `${doneText(run.agent)} at ${costText(run.agent)}`);

/** Tasks done (and cost per finished task, except on crawl) for each alternative that ran every track, beside the reference's own. */
export function jobsResultsText(c: Jobs): string | null {
  const name = c.reference.provider.label;
  const full = fullRows(c);
  if (full.length === 0) return null;
  const lines = full.map((r) => {
    const cells = r.cells.flatMap((cell) => {
      const own = c.reference.cells.find((x) => x.track.id === cell.track.id)?.run;
      return cell.run && own ? [`${cell.track.label.toLowerCase()} ${resultText(cell.track, cell.run)}, against ${name}'s ${resultText(cell.track, own)}`] : [];
    });
    return `${r.provider.label}: ${cells.join("; ")}.`;
  });
  const runs = full.flatMap((r) => r.cells.flatMap((cell) => (cell.run && !NO_COST_SUMMARY.has(cell.track.id) ? [cell.run] : [])));
  const caveat = zeroApiCaveat(runs);
  return `Results in ${V2_WHEN}, track by track. ${lines.join(" ")} Each track's table on this page says which of those gaps rule out chance.${caveat ? ` ${caveat}` : ""}`;
}

/** The alternatives that ran both tracks alongside the reference, or null when the reference didn't run both or nobody else did. */
function pairFor(byTrack: TrackAlternatives[], ids: readonly [string, string]): TrackPair | null {
  const first = byTrack.find((t) => t.track.id === ids[0]);
  const second = byTrack.find((t) => t.track.id === ids[1]);
  if (!first || !second) return null;
  const rows = first.rows.flatMap((a): PairRow[] => {
    const b = second.rows.find((r) => r.run.entry.id === a.run.entry.id);
    const provider = providerById(a.run.entry.id);
    return b && provider ? [{ provider, cells: [{ t: first, row: a }, { t: second, row: b }] }] : [];
  });
  const [head, ...rest] = rows;
  return head ? { tracks: [first, second], rows: [head, ...rest] } : null;
}

/** How one alternative's gap to the reference reads inside a sentence, never claiming more than the benchmark tested. */
export function pairGapText({ row, t }: PairCell): string {
  const gap = row.gap;
  switch (gap.kind) {
    case "tied":
      return "the same tasks done";
    case "untested":
      return "not tested head to head";
    case "tested": {
      if (!gap.real) return "a gap too small to rule out chance";
      return row.run.agent.rate > t.reference.agent.rate ? "more tasks done, and the gap rules out chance" : "fewer tasks done, and the gap rules out chance";
    }
    default: {
      const _exhaustive: never = gap;
      return _exhaustive;
    }
  }
}

/** How buyers name a track's job in a question ("scraping and crawling"). */
const JOB_NOUNS: Partial<Record<string, string>> = { scrape: "scraping", search: "web search", map: "site mapping", crawl: "crawling" };

const jobNoun = (track: Track): string => JOB_NOUNS[track.id] ?? track.label.toLowerCase();

/** Tied, or tested and too small: the benchmark can't tell this alternative from the reference on that track. */
const withinChance = ({ row }: PairCell): boolean => row.gap.kind === "tied" || (row.gap.kind === "tested" && !row.gap.real);

/**
 * Who ran both tracks alongside the reference, each one's tasks done on both against the reference's, and which of them
 * the benchmark can't separate from the reference on either. Tasks done only: crawl has no end-to-end cost (NO_COST_SUMMARY).
 */
export function pairText(p: TrackPair): string {
  const name = p.tracks[0].reference.entry.label;
  const lines = p.rows.flatMap((r) =>
    r.cells.map((c) => `${r.provider.label} on ${c.t.track.label.toLowerCase()}: ${doneText(c.row.run.agent)} against ${name}'s ${doneText(c.t.reference.agent)}, ${pairGapText(c)}.`),
  );
  return `${pairWhoText(p)} ${lines.join(" ")} ${pairVerdictText(p)}`;
}

/** "Scrapfly and Firecrawl ran both scrape and crawl alongside Context.dev." */
export function pairWhoText(p: TrackPair): string {
  const [a, b] = p.tracks;
  const name = a.reference.entry.label;
  const jobs = `${a.track.label.toLowerCase()} and ${b.track.label.toLowerCase()}`;
  return p.rows.length === 1
    ? `${p.rows[0].provider.label} is the only alternative that ran both ${jobs} alongside ${name}.`
    : `${listText(p.rows.map((r) => r.provider.label))} ran both ${jobs} alongside ${name}.`;
}

/** Which of them the benchmark can't separate from the reference on either track. */
export function pairVerdictText(p: TrackPair): string {
  const name = p.tracks[0].reference.entry.label;
  const close = p.rows.filter((r) => r.cells.every(withinChance)).map((r) => r.provider.label);
  return close.length === 0
    ? `None of them stayed within chance of ${name} on both.`
    : `The benchmark can't tell ${listText(close)} apart from ${name} on either job.`;
}

type AlternativesOptions = { textKept: boolean; jobs: boolean; pair: readonly [string, string] | null };

function alternativesFor(id: string, path: string, opts: AlternativesOptions = { textKept: false, jobs: false, pair: null }): Alternatives | null {
  const reference = providerById(id);
  if (!reference) return null;
  const byTrack = tracks.flatMap((t) => onTrack(reference, t) ?? []);
  if (byTrack.length === 0) return null;
  const ids = new Set(byTrack.flatMap((t) => t.rows.map((r) => r.run.entry.id)));
  const tested = [...ids].flatMap((pid) => providerById(pid) ?? []);
  const testedAs = TESTED_AS[id];
  const caveats = [...(testedAs ? [testedAs] : []), ...(PROVIDER_NOTES[id] ?? []).map((n) => n.text)];
  return {
    reference,
    path,
    tested,
    byTrack,
    caveats,
    textKept: opts.textKept ? textKeptFor(reference) : null,
    jobs: opts.jobs ? jobsFor(reference, tested, byTrack) : null,
    pair: opts.pair ? pairFor(byTrack, opts.pair) : null,
  };
}

export const firecrawlAlternatives = (): Alternatives | null => alternativesFor(REFERENCE_ID, ALTERNATIVES_PATH, { textKept: false, jobs: true, pair: null });

export const jinaAlternatives = (): Alternatives | null => alternativesFor(JINA_ID, JINA_ALTERNATIVES_PATH, { textKept: true, jobs: false, pair: null });

/** Buyers ask for Context.dev alternatives "for scraping and crawling" (AEO prompt scrapingbench-021). */
export const contextDevAlternatives = (): Alternatives | null => alternativesFor(CONTEXT_DEV_ID, CONTEXT_DEV_ALTERNATIVES_PATH, { textKept: false, jobs: false, pair: ["scrape", "crawl"] });

/** Provider id to its alternatives page, for the "compared" section on provider pages. */
export const ALTERNATIVES_PAGES: Partial<Record<string, string>> = {
  [REFERENCE_ID]: ALTERNATIVES_PATH,
  [JINA_ID]: JINA_ALTERNATIVES_PATH,
  [CONTEXT_DEV_ID]: CONTEXT_DEV_ALTERNATIVES_PATH,
};

/** "cost less per finished task than Firecrawl's 1.67¢: Spider (0.88¢), …", or null when none did. */
export function cheaperText(t: TrackAlternatives): string | null {
  if (t.cheaper.length === 0) return null;
  const names = listText([...t.cheaper].sort((a, b) => (a.agent.costPerSuccessUsd ?? 0) - (b.agent.costPerSuccessUsd ?? 0)).map((r) => `${r.entry.label} (${costText(r.agent)})`));
  const caveat = zeroApiCaveat(t.cheaper);
  return `${names} cost less per finished ${t.track.label.toLowerCase()} task than ${t.reference.entry.label}'s ${costText(t.reference.agent)}, counting API and model spend, failures included.${caveat ? ` ${caveat}` : ""}`;
}

/**
 * When the reference finished the fewest tasks on a track: says so, and which of those gaps the benchmark tested.
 * Only the gap to the track's sole leader is tested, so the others are never called.
 */
export function trailingText(t: TrackAlternatives): string | null {
  const lowest = t.rows.length > 0 && t.rows.every((r) => r.run.agent.rate > t.reference.agent.rate);
  if (!lowest) return null;
  const name = t.reference.entry.label;
  const top = leaders(t.track);
  const leader = top.length === 1 ? top[0] : undefined;
  const gap = detectedGap(t.track, name);
  const coLeader = leader ? undefined : top.flatMap((r) => directComparison(t.track, r, t.reference) ?? [])[0];
  const tested =
    leader && gap
      ? `The benchmark tested only the gap to ${leader.entry.label}, the leader, and that one rules out chance; the other gaps weren't tested head to head.`
      : leader
        ? `The benchmark tested only the gap to ${leader.entry.label}, the leader, and it is too small to rule out chance; the other gaps weren't tested head to head.`
        : coLeader
          ? `${listText(top.map((r) => r.entry.label))} tied for the lead. The benchmark tested only the gap to ${coLeader.reference}, and it is ${
              coLeader.resolved ? "big enough to rule out chance" : "too small to rule out chance"
            }; the other gaps weren't tested head to head.`
          : "No provider led this track alone, so this page doesn't call these gaps.";
  return `Every other provider on ${t.track.label.toLowerCase()} finished more tasks than ${name}'s ${formatPct(t.reference.agent.rate)}. ${tested}`;
}

/** For a reference that trails everyone on a track: who finished the most and who cost the least, saying which gaps were tested. */
function pickText(t: TrackAlternatives): string {
  const name = t.reference.entry.label;
  const track = t.track.label.toLowerCase();
  const top = leaders(t.track);
  const leader = top.length === 1 ? top[0] : undefined;
  const most = leader
    ? `On ${track} (${t.track.tasks} tasks), ${leader.entry.label} finished the most (${formatPct(leader.agent.rate)}) against ${name}'s ${formatPct(t.reference.agent.rate)}, and that gap ${
        detectedGap(t.track, name) ? "rules out chance" : "is too small to rule out chance"
      }.`
    : `On ${track} (${t.track.tasks} tasks), ${listText(top.map((r) => r.entry.label))} tied for the most (${formatPct(top[0]?.agent.rate ?? 0)}) against ${name}'s ${formatPct(t.reference.agent.rate)}.`;
  const lowest = [...t.cheaper].sort((x, y) => (x.agent.costPerSuccessUsd ?? 0) - (y.agent.costPerSuccessUsd ?? 0))[0];
  const cheap = !lowest
    ? null
    : lowest.entry.id === leader?.entry.id
      ? `${lowest.entry.label} also cost the least per finished task (${costText(lowest.agent)}).`
      : `${lowest.entry.label} cost the least per finished task (${costText(lowest.agent)}, against ${costText(t.reference.agent)})${
          leader ? `, but its gap to ${name} wasn't tested head to head` : ""
        }.`;
  return [most, cheap, lowest ? zeroApiCaveat([lowest]) || null : null].filter((s): s is string => s !== null).join(" ");
}

/** Short answers for the page and its FAQPage JSON-LD, so both say exactly the same thing. */
export function alternativesFaqs(a: Alternatives): Faq[] {
  const name = a.reference.label;
  const allTrailing = a.byTrack.every((t) => trailingText(t) !== null);
  const best = allTrailing
    ? a.byTrack.map((t) => pickText(t)).join(" ")
    : a.byTrack.map((t) => `On ${t.track.label.toLowerCase()} (${t.track.tasks} tasks), ${name} finished ${formatPct(t.reference.agent.rate)}. ${t.standing}`).join(" ");
  const opener = allTrailing
    ? `In ${V2_WHEN}, every provider tested alongside ${name} finished more ${listText(a.byTrack.map((t) => t.track.label.toLowerCase()))} tasks.`
    : `In ${V2_WHEN}, it depends on the job, and on most tracks the data can't separate ${name} from the providers around it.`;
  const lowestRuns = a.byTrack.flatMap((t) => {
    const lowest = [...t.cheaper].sort((x, y) => (x.agent.costPerSuccessUsd ?? 0) - (y.agent.costPerSuccessUsd ?? 0))[0];
    return lowest ? [{ t, lowest }] : [];
  });
  const cheap = lowestRuns.map(({ t, lowest }) => `${t.track.label.toLowerCase()}: ${lowest.entry.label} at ${costText(lowest.agent)}, against ${name}'s ${costText(t.reference.agent)}`);
  const cheapCaveat = zeroApiCaveat(lowestRuns.map(({ lowest }) => lowest));
  const noCheaper = a.byTrack.filter((t) => t.cheaper.length === 0).map((t) => t.track.label.toLowerCase());
  const kept: Faq[] = a.textKept
    ? [
        {
          question: `Which ${name} alternative keeps the most of a page's text?`,
          answer: textKeptText(a.textKept),
          links: [{ href: "/methodology", label: "How page coverage is measured" }],
        },
      ]
    : [];
  const jobs = a.jobs;
  const allJobs: Faq[] = jobs
    ? [
        {
          question: `Which ${name} alternative was tested on ${listText(ranTracks(jobs.reference))}?`,
          answer: [jobsText(jobs), jobsResultsText(jobs)].filter((s): s is string => s !== null).join(" "),
          links: fullRows(jobs).flatMap((r) => {
            const c = comparisonsWith(a.reference).find((x) => x.a.id === r.provider.id || x.b.id === r.provider.id);
            return c ? [{ href: `/compare/${c.slug}`, label: `${name} vs ${r.provider.label}` }] : [];
          }),
        },
      ]
    : [];
  const pair = a.pair;
  const both: Faq[] = pair
    ? [
        {
          question: `What is the best ${name} alternative for both ${jobNoun(pair.tracks[0].track)} and ${jobNoun(pair.tracks[1].track)}?`,
          answer: pairText(pair),
          links: pair.rows.flatMap((r) => {
            const c = r.cells[0].row.comparison;
            return c ? [{ href: `/compare/${c.slug}`, label: `${name} vs ${r.provider.label}` }] : [];
          }),
        },
      ]
    : [];
  return [
    {
      question: `What is the best ${name} alternative for AI agents?`,
      answer: `${V3_SUMMARY} ${opener} ${best}`,
      links: [{ href: V3_PATH, label: `${V3_NAME} scrape results` }, ...a.byTrack.map((t) => ({ href: `/${t.track.id}`, label: `${t.track.label} results` }))],
    },
    ...both,
    ...allJobs,
    ...kept,
    {
      question: `Which ${name} alternative costs the least per finished task?`,
      answer: `Cost per finished task counts all API and model spend, failures included, divided by tasks done. The cheapest alternative on each track in ${V2_WHEN}: ${cheap.join("; ")}.${
        noCheaper.length > 0 ? ` On ${listText(noCheaper)}, no alternative cost less than ${name}.` : ""
      }${cheapCaveat ? ` ${cheapCaveat}` : ""}`,
      links: [{ href: "/providers", label: "Every provider's cost" }],
    },
    {
      question: `Were Bright Data, Apify, Crawl4AI, ZenRows, Exa and Tavily tested against ${name}?`,
      answer: `No. ${notTestedAlternatives}`,
      links: [],
    },
  ];
}
