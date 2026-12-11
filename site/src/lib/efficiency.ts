import { z } from "zod";
import raw from "@/data/scrape-efficiency.json";
import { detectedGap, leaders, listText, rankedRuns, trackById } from "@/lib/catalog";
import type { TrackId } from "@/lib/catalog";
import { formatPct } from "@/lib/results";
import type { Track } from "@/lib/results";

/**
 * How much of each scrape response is the page, from `site/src/data/scrape-efficiency.json`, which
 * `measure/efficiency-cli.ts` writes from the stored v2 responses (docs/SCRAPE-EFFICIENCY-v2.md). Parsed once here; only the
 * fields the site shows are kept. Token counts in the file are characters / 4, never exact.
 */

const latency = z.object({ calls: z.number(), p50Ms: z.number().nullable(), p95Ms: z.number().nullable() });

const providerSchema = z.object({
  id: z.string(),
  label: z.string(),
  volume: z.object({
    pages: z.number(),
    okPages: z.number(),
    errorPages: z.number(),
    medianTokensEstimate: z.number(),
    medianTokensEstimateOkOnly: z.number().nullable(),
    medianInputUsdPerPage: z.number(),
  }),
  quality: z.object({
    pages: z.number(),
    coverageMean: z.number(),
    medianNoiseRatio: z.number(),
    medianReturnedTokensEstimate: z.number(),
    medianUsefulTokensEstimate: z.number(),
    /** Median per-page share of article text, over the `usefulSharePages` pages that returned text. */
    medianUsefulShare: z.number().nullable(),
    usefulSharePages: z.number(),
    /** Historical: mean coverage over every quality page, with a failed call counted as zero. */
    complete: z.boolean(),
    /** Coverage on the quality pages whose first call succeeded; the only basis for "misses part of the page". */
    okOnly: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("measured"), pages: z.number(), coverageMean: z.number(), complete: z.boolean() }),
      z.object({ kind: z.literal("no-ok-pages") }),
    ]),
    failedPages: z.array(z.object({ errorClass: z.string(), pages: z.number() })),
  }),
  accuracy: z.object({ agentSuccesses: z.number(), tasks: z.number() }),
  modelUsage: z.object({ medianInputTokens: z.number() }),
  latency: z.object({ all: latency, ok: latency, errors: z.array(z.object({ errorClass: z.string(), calls: z.number() })), timeouts: z.number() }),
});

const gapSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("no-pairs") }),
  z.object({ kind: z.literal("estimated"), pairedPages: z.number(), sites: z.number(), difference: z.number(), ci95: z.tuple([z.number(), z.number()]), verdict: z.enum(["unresolved", "detected"]) }),
]);

/** Exact leaders on one figure, then each other provider's paired gap to the first leader. */
const rankingSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("no-data") }),
  z.object({ kind: z.literal("ranked"), leaders: z.tuple([z.string()]).rest(z.string()), gaps: z.array(z.object({ provider: z.string(), median: z.number().nullable(), gap: gapSchema })) }),
]);

export const efficiencySchema = z.object({
  denominators: z.object({ volumePages: z.number(), qualityPages: z.number(), excluded: z.record(z.string(), z.number()) }),
  tokens: z.object({ method: z.literal("chars/4"), exact: z.literal(false) }),
  price: z.object({ model: z.string(), inputUsdPerMillionTokens: z.number(), excludes: z.array(z.string()) }),
  completeCoverage: z.number(),
  providers: z.array(providerSchema).min(1),
  uncertainty: z.object({ seed: z.number(), draws: z.number(), speed: rankingSchema, padded: rankingSchema }),
});

export type Efficiency = z.infer<typeof efficiencySchema>;
export type EfficiencyProvider = Efficiency["providers"][number];
type Ranking = Efficiency["uncertainty"]["speed"];
type EstimatedGap = Extract<z.infer<typeof gapSchema>, { kind: "estimated" }>;

export const efficiency: Efficiency = efficiencySchema.parse(raw);

/** Rounded with thousands separators, prefixed with ≈ because every token figure here is an estimate. */
export const approxTokens = (n: number): string => `≈${Math.round(n).toLocaleString("en-US")}`;
export const formatRatio = (r: number): string => `${r.toFixed(r < 10 ? 2 : 1)}x`;
/** A fraction of a cent, so cents with two decimals. */
export const approxCents = (usd: number): string => `≈${(usd * 100).toFixed(2)}¢`;
export const formatMs = (ms: number): string => `${(ms / 1000).toFixed(2)} s`;
/** One decimal, so 99.6% isn't shown as a full 100%. */
export const formatCoverage = (rate: number): string => `${(rate * 100).toFixed(1)}%`;
/** A signed gap in seconds, with a real minus sign. */
const formatGapMs = (ms: number): string => `${ms < 0 ? "−" : "+"}${(Math.abs(ms) / 1000).toFixed(2)} s`;

/** The v2 runs' dates, which the dataset doesn't carry: the time gaps between providers include different days. */
export const RUN_DATES = "String ran on 2026-10-24; the other nine providers ran on 2026-10-19.";

/** The share of the response the split bar draws as article text: the per-page median, not a ratio of two medians. */
export const articleShare = (p: EfficiencyProvider): number => p.quality.medianUsefulShare ?? 0;

/** Whether the provider's successful calls returned the whole page. Failed calls are left to `failureNote`. */
export function contentCompleteness(p: EfficiencyProvider): { kind: "complete" } | { kind: "partial" } | { kind: "no-ok-pages" } {
  const ok = p.quality.okOnly;
  switch (ok.kind) {
    case "measured":
      return ok.complete ? { kind: "complete" } : { kind: "partial" };
    case "no-ok-pages":
      return { kind: "no-ok-pages" };
    default: {
      const _exhaustive: never = ok;
      return _exhaustive;
    }
  }
}

/** Quality pages whose first call failed, as "1 of 34 rate-limited"; null when none did. */
export const failureNote = (p: EfficiencyProvider): string | null =>
  p.quality.failedPages.length ? p.quality.failedPages.map((f) => `${f.pages} of ${p.quality.pages} ${f.errorClass}`).join(", ") : null;

/**
 * The exact leaders on a ranked figure, and the providers whose gap to the leader is unresolved: its 95% interval
 * includes zero. An unresolved gap isn't a tie; the data just can't order the two.
 */
export function closeGroup(ranking: Ranking, data: Efficiency = efficiency) {
  if (ranking.kind === "no-data") return null;
  const byId = (id: string) => data.providers.find((p) => p.id === id);
  const leaders = ranking.leaders.flatMap((id) => byId(id) ?? []);
  const gaps = ranking.gaps.flatMap((g) => {
    const p = byId(g.provider);
    return p && g.gap.kind === "estimated" ? [{ p, gap: g.gap }] : [];
  });
  gaps.sort((a, b) => Math.abs(a.gap.difference) - Math.abs(b.gap.difference) || a.p.id.localeCompare(b.p.id));
  const isUnresolved = (g: { gap: EstimatedGap }) => g.gap.verdict === "unresolved";
  return { leaders, unresolved: gaps.filter(isUnresolved), detected: gaps.filter((g) => !isUnresolved(g)) };
}

const byNoise = (a: EfficiencyProvider, b: EfficiencyProvider) => a.quality.medianNoiseRatio - b.quality.medianNoiseRatio || a.id.localeCompare(b.id);

/**
 * The lean-output verdict, qualified by coverage: the leanest provider that returns at least `completeCoverage` of the page,
 * the providers that send less but miss more, and the most padded provider with the ones whose gap to it is unresolved.
 */
export function leanVerdict(data: Efficiency = efficiency) {
  const sorted = [...data.providers].sort(byNoise);
  const lean = sorted.find((p) => p.quality.complete) ?? null;
  const leaner = lean ? sorted.filter((p) => byNoise(p, lean) < 0) : [];
  const group = closeGroup(data.uncertainty.padded, data);
  const padded = group ? { leaders: group.leaders, unresolved: group.unresolved.map((g) => g.p) } : null;
  return { lean, leaner, padded };
}

/** Failed first calls by provider, most first, as "Jina Reader 9 (http-4xx)". */
export const failedFirstCalls = (data: Efficiency = efficiency): string[] =>
  data.providers
    .filter((p) => p.volume.errorPages > 0)
    .sort((a, b) => b.volume.errorPages - a.volume.errorPages || a.id.localeCompare(b.id))
    .map((p) => `${p.label} ${p.volume.errorPages} (${p.latency.errors.map((e) => e.errorClass).join(", ")})`);

/* Use-case leaders: who finished the most tasks for each job, naming everyone whose gap to that leader could be chance. */

export type UseCase = {
  id: string;
  title: string;
  /** Every provider sharing the top figure. */
  leaders: readonly { id: string; label: string }[];
  figure: string;
  /** Who else is close, and what limits the figure. */
  detail: string;
  href: string;
  link: string;
};

const doneOf = (successes: number, tasks: number) => `${successes} of ${tasks} (${formatPct(successes / tasks)})`;
const each = (n: number) => (n > 1 ? " each" : "");

/** Leaders on the agent score, plus the rest of the top tier: providers whose gap to the leader didn't clear chance. */
function agentCase({ trackId, title, id }: { trackId: TrackId; title: string; id: string }): UseCase | null {
  const track: Track | undefined = trackById(trackId);
  if (!track) return null;
  const top = leaders(track);
  const first = top[0];
  if (!first) return null;
  const ranked = rankedRuns(track);
  const tier = ranked.filter((r) => !top.some((t) => t.entry.id === r.entry.id) && !detectedGap(track, r.entry.label));
  const close = tier.length
    ? `${listText(tier.map((r) => `${r.entry.label} ${r.agent.successes} of ${r.agent.tasks}`))}: ${tier.length === 1 ? "its gap" : "their gaps"} to the leader could be chance.`
    : "Every other provider's gap to the leader cleared chance.";
  return {
    id,
    title,
    leaders: top.map((r) => ({ id: r.entry.id, label: r.entry.label })),
    figure: `${doneOf(first.agent.successes, first.agent.tasks)}${each(top.length)}`,
    detail: `${close} ${ranked.length} providers ran ${track.tasks} core tasks.`,
    href: `/${trackId}`,
    link: `${track.label} results`,
  };
}

/** Exact ties on the raw check: the answer's text was in the response, checked by script with no model. */
function rawCase(): UseCase | null {
  const track = trackById("scrape");
  const scored = track?.providers.flatMap((p) => (p.raw ? [{ id: p.id, label: p.label, raw: p.raw }] : [])) ?? [];
  const best = Math.max(...scored.map((p) => p.raw.successes));
  const top = scored.filter((p) => p.raw.successes === best);
  const first = top[0];
  if (!track || !first) return null;
  return {
    id: "scrape-raw",
    title: "Answer somewhere in the scraped page",
    leaders: top.map((p) => ({ id: p.id, label: p.label })),
    figure: `${doneOf(first.raw.successes, first.raw.tasks)}${each(top.length)}`,
    detail: "A script found the answer's text in the response, with no model. It can't tell a heading from a menu link with the same words, so it's an upper bound, not a task score.",
    href: "/methodology#raw-vs-agent",
    link: "Raw check vs agent score",
  };
}

const okText = (p: EfficiencyProvider) =>
  p.volume.errorPages ? `${p.volume.okPages} of ${p.volume.pages} OK, ${p.latency.errors.map((e) => `${e.calls} ${e.errorClass}`).join(", ")}` : `all ${p.volume.pages} OK`;
const okMedian = (p: EfficiencyProvider) => formatMs(p.latency.ok.p50Ms ?? 0);

/**
 * Lowest median time over each provider's successful first calls. The exact leader leads; a provider whose gap to it has
 * a 95% interval including zero is named as an unresolved gap, never as a tie.
 */
function speedCase(data: Efficiency): UseCase | null {
  const group = closeGroup(data.uncertainty.speed, data);
  const first = group?.leaders[0];
  if (!group || !first || first.latency.ok.p50Ms === null) return null;
  const failed = first.volume.errorPages ? `, ${first.latency.errors.map((e) => `${e.calls} ${e.errorClass}`).join(", ")}` : "";
  const unresolved = group.unresolved.length
    ? `Unresolved gap: ${listText(group.unresolved.map(({ p, gap }) => `${p.label} ${okMedian(p)} (${okText(p)}), ${formatGapMs(gap.difference)}, 95% interval ${formatGapMs(gap.ci95[0])} to ${formatGapMs(gap.ci95[1])}`))}.`
    : "Every other provider's estimated gap to the leader has a 95% interval that excludes zero.";
  const next = [...group.detected].sort((a, b) => (a.p.latency.ok.p50Ms ?? 0) - (b.p.latency.ok.p50Ms ?? 0)).slice(0, 2);
  const after = next.length ? ` Next: ${listText(next.map(({ p }) => `${p.label} ${okMedian(p)} (${okText(p)})`))}, whose estimated ${next.length === 1 ? "gap to the leader has a 95% interval" : "gaps to the leader have 95% intervals"} that ${next.length === 1 ? "excludes" : "exclude"} zero.` : "";
  return {
    id: "scrape-speed",
    title: "Quickest first scrape call",
    leaders: group.leaders.map((p) => ({ id: p.id, label: p.label })),
    figure: `${formatMs(first.latency.ok.p50Ms)} median of ${first.latency.ok.calls} successful first calls${failed}${each(group.leaders.length)}`,
    detail: `${unresolved}${after} API time on the ${first.volume.pages} core pages, from one server in one run. ${RUN_DATES} ${first.label} found ${formatCoverage(first.quality.coverageMean)} of sampled page text.`,
    href: "/scrape#efficiency",
    link: "Speed and size by provider",
  };
}

function leanCase(data: Efficiency): UseCase | null {
  const { lean, leaner } = leanVerdict(data);
  if (!lean) return null;
  return {
    id: "scrape-lean",
    title: "Least extra text with the whole page",
    leaders: [{ id: lean.id, label: lean.label }],
    figure: `${formatRatio(lean.quality.medianNoiseRatio)} the article's size, ${formatCoverage(lean.quality.coverageMean)} of it found`,
    detail: `${leaner.length ? `${listText(leaner.map((p) => `${p.label} (${formatCoverage(p.quality.coverageMean)} found${failureNote(p) ? `, ${failureNote(p)}` : ""})`))} sent less but missed more of the page. ` : ""}${lean.label} finished ${lean.accuracy.agentSuccesses} of ${lean.accuracy.tasks} scrape tasks.`,
    href: "/scrape#efficiency",
    link: "Useful text vs extra text",
  };
}

export function useCases(data: Efficiency = efficiency): UseCase[] {
  return [
    agentCase({ trackId: "scrape", id: "scrape", title: "Reading a docs page" }),
    rawCase(),
    leanCase(data),
    speedCase(data),
    agentCase({ trackId: "search", id: "search", title: "Searching for a fact" }),
    agentCase({ trackId: "map", id: "map", title: "Listing a docs section's URLs" }),
    agentCase({ trackId: "crawl", id: "crawl", title: "Crawling a docs section" }),
  ].flatMap((c) => (c ? [c] : []));
}
