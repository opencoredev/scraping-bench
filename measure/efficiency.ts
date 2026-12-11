// How much of each scrape response is the page's own text, and what the rest costs an LLM to read.
// Pure functions over measurements the CLI loads from the stored v2 responses; nothing here reads files.
// Coverage and noise keep the definitions in coverage.ts and cli.ts. The token counts are estimates.
import { z } from "zod";
import { random } from "../src/run/limits.ts";
import { quantile } from "../src/stats/index.ts";

/** No tokenizer for Claude Haiku 5.5 ships with this repo, so tokens are estimated at four characters each. */
export const CHARS_PER_TOKEN = 4;
/** Providers whose mean probe coverage is at least this count as returning the whole page. */
export const COMPLETE_COVERAGE = 0.95;
/** The seed and draw count the v2 campaign summary used for its paired bootstraps (scripts/summarize-campaign.mjs). */
export const BOOTSTRAP = { seed: 17017, draws: 10_000 } as const;

/** Unicode code points, not UTF-16 units, so emoji and CJK count once. */
export const charCount = (text: string): number => {
  let n = 0;
  for (const _ of text) n++;
  return n;
};
export const utf8Bytes = (text: string): number => Buffer.byteLength(text, "utf8");
export const estimateTokens = (chars: number): number => Math.ceil(chars / CHARS_PER_TOKEN);

/**
 * Tokens of the page's own text that reached the response, estimated as the reference text's tokens times the share
 * of probe sentences found. It can't exceed what the provider returned.
 */
export const usefulTokens = ({ referenceTokens, coverage, returnedTokens }: { referenceTokens: number; coverage: number; returnedTokens: number }): number =>
  Math.min(returnedTokens, Math.round(referenceTokens * coverage));

/** Middle value, averaging the two middle values of an even count; the same rule as the published medians. */
export function median(values: readonly number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? (s[mid] ?? null) : ((s[mid - 1] ?? 0) + (s[mid] ?? 0)) / 2;
}

/** Nearest-rank percentile: the smallest value with at least `p` percent of values at or below it. */
export function percentile(values: readonly number[], p: number): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.max(0, Math.ceil((p / 100) * s.length) - 1)] ?? null;
}

const sum = (values: readonly number[]) => values.reduce((a, b) => a + b, 0);

// ---------- Uncertainty: the paired site-clustered percentile bootstrap of src/stats pairedDifference ----------

const gapSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("no-pairs") }),
  z.object({
    kind: z.literal("estimated"),
    pairedPages: z.number().int(),
    sites: z.number().int(),
    /** Median of `values` minus median of `reference`, over the paired pages. */
    difference: z.number(),
    ci95: z.tuple([z.number(), z.number()]),
    /** "unresolved" when the interval includes zero. That isn't a tie: the data can't order the two. */
    verdict: z.enum(["unresolved", "detected"]),
  }),
]);
export type Gap = z.infer<typeof gapSchema>;
export type GapValue = { readonly taskId: string; readonly site: string; readonly value: number };

/**
 * The gap between two providers' medians, with a 95% interval from the procedure `pairedDifference` in src/stats uses:
 * pages pair by task ID when both sit on the same site, whole sites are resampled with replacement with all their
 * pairs, and the interval is the 2.5th to 97.5th percentile of the draws. Only the estimator differs: a difference of
 * medians, not a difference in success rates.
 */
export function medianGap({ values, reference, seed, draws }: { values: readonly GapValue[]; reference: readonly GapValue[]; seed: number; draws: number }): Gap {
  const other = new Map(reference.map((r) => [r.taskId, r]));
  const pairs = values.flatMap((v) => {
    const r = other.get(v.taskId);
    return r && r.site === v.site ? [{ site: v.site, value: v.value, reference: r.value }] : [];
  });
  const estimate = (sample: readonly (typeof pairs)[number][]) => {
    const a = median(sample.map((p) => p.value));
    const b = median(sample.map((p) => p.reference));
    return a === null || b === null ? null : a - b;
  };
  const difference = estimate(pairs);
  if (difference === null) return { kind: "no-pairs" };
  const sites = [...new Set(pairs.map((p) => p.site))];
  const rng = random(seed);
  const results: number[] = [];
  for (let b = 0; b < draws; b++) {
    const sample = sites.flatMap(() => {
      const site = sites[Math.floor(rng() * sites.length)];
      return pairs.filter((p) => p.site === site);
    });
    const d = estimate(sample);
    if (d !== null) results.push(d);
  }
  const lo = quantile(results, 0.025) ?? difference;
  const hi = quantile(results, 0.975) ?? difference;
  return { kind: "estimated", pairedPages: pairs.length, sites: sites.length, difference, ci95: [lo, hi], verdict: lo <= 0 && hi >= 0 ? "unresolved" : "detected" };
}

// ---------- Inputs: one record per (provider, core task), already verified by the loader ----------

export const ERROR_CLASSES = ["timeout", "http-4xx", "http-5xx", "rate-limited", "blocked", "empty", "network", "unsupported", "other"] as const;
export type ErrorClass = (typeof ERROR_CLASSES)[number];

/** The provider's first stored response for the task. Sizes are of the Markdown body alone, without the `URL:` line. */
export type FirstCall =
  | { readonly kind: "ok"; readonly latencyMs: number; readonly markdownChars: number; readonly markdownBytes: number; readonly renderedBytes: number }
  | { readonly kind: "error"; readonly latencyMs: number; readonly errorClass: ErrorClass; readonly httpStatus: number | null; readonly renderedBytes: number };

/** Coverage and noise from the published rows, with the reference text's size. Excluded pages carry the reason. */
export type QualityInput =
  | { readonly kind: "measured"; readonly coverage: number; readonly noiseRatio: number; readonly referenceChars: number; readonly referenceBytes: number }
  | { readonly kind: "excluded"; readonly reason: "fixture-page" | "reference-changed" | "no-probe-sentences" };

export type PageInput = {
  readonly taskId: string;
  readonly url: string;
  readonly site: string;
  readonly family: string;
  readonly firstCall: FirstCall;
  readonly quality: QualityInput;
  readonly agentSuccess: boolean;
  /** Null when retrieval isn't graded for the task. */
  readonly retrievalPass: boolean | null;
  /** Haiku input tokens over the whole replay: system prompt, task, every page it read and every turn. */
  readonly replayInputTokens: number;
  readonly replayOutputTokens: number;
};

export type ProviderInput = {
  readonly id: string;
  readonly label: string;
  readonly cohort: string;
  readonly runId: string;
  readonly pages: readonly PageInput[];
  /** The published build's numbers, carried for cross-checking. */
  readonly published: { readonly coverageMean: number | null; readonly coveragePages: number; readonly medianNoise: number | null; readonly medianBytes: number | null };
};

export type Price = { readonly model: string; readonly inputUsdPerMillionTokens: number; readonly basis: string };

// ---------- Output schema: the public site dataset ----------

const latency = z.object({ calls: z.number().int(), p50Ms: z.number().nullable(), p95Ms: z.number().nullable() });

const pageSchema = z.object({
  provider: z.string(),
  taskId: z.string(),
  url: z.string().url(),
  site: z.string(),
  family: z.string(),
  firstCall: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("ok"), latencyMs: z.number(), markdownChars: z.number().int(), markdownBytes: z.number().int(), renderedBytes: z.number().int(), tokensEstimate: z.number().int() }),
    z.object({ kind: z.literal("error"), latencyMs: z.number(), errorClass: z.enum(ERROR_CLASSES), httpStatus: z.number().int().nullable(), renderedBytes: z.number().int() }),
  ]),
  quality: z.discriminatedUnion("kind", [
    z.object({
      kind: z.literal("measured"),
      coverage: z.number().min(0).max(1),
      noiseRatio: z.number().nonnegative(),
      referenceChars: z.number().int(),
      referenceBytes: z.number().int(),
      referenceTokensEstimate: z.number().int(),
      usefulTokensEstimate: z.number().int(),
    }),
    z.object({ kind: z.literal("excluded"), reason: z.enum(["fixture-page", "reference-changed", "no-probe-sentences"]) }),
  ]),
  agentSuccess: z.boolean(),
  retrievalPass: z.boolean().nullable(),
  replayInputTokens: z.number().int(),
});

const providerSchema = z.object({
  id: z.string(),
  label: z.string(),
  cohort: z.string(),
  runId: z.string(),
  volume: z.object({
    pages: z.number().int(),
    okPages: z.number().int(),
    errorPages: z.number().int(),
    medianTokensEstimate: z.number(),
    medianTokensEstimateOkOnly: z.number().nullable(),
    medianMarkdownChars: z.number(),
    medianMarkdownBytes: z.number(),
    medianRenderedBytes: z.number(),
    totalMarkdownChars: z.number().int(),
    totalMarkdownBytes: z.number().int(),
    totalTokensEstimate: z.number().int(),
    medianInputUsdPerPage: z.number(),
  }),
  quality: z.object({
    pages: z.number().int(),
    coverageMean: z.number(),
    medianNoiseRatio: z.number(),
    medianReturnedTokensEstimate: z.number(),
    medianUsefulTokensEstimate: z.number(),
    medianReferenceTokensEstimate: z.number(),
    /** Median over quality pages of useful over returned token estimates; pages that returned nothing are left out. */
    medianUsefulShare: z.number().nullable(),
    complete: z.boolean(),
    /** The pages `medianUsefulShare` is over: quality pages whose first call returned text. */
    usefulSharePages: z.number().int(),
    /** Coverage on the quality pages whose first call succeeded, so a failed call doesn't read as missing content. */
    okOnly: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("measured"), pages: z.number().int(), coverageMean: z.number(), complete: z.boolean() }),
      z.object({ kind: z.literal("no-ok-pages") }),
    ]),
    /** Quality pages whose first call failed, by class. */
    failedPages: z.array(z.object({ errorClass: z.enum(ERROR_CLASSES), pages: z.number().int() })),
  }),
  accuracy: z.object({ agentSuccesses: z.number().int(), retrievalPasses: z.number().int(), retrievalGraded: z.number().int(), tasks: z.number().int() }),
  modelUsage: z.object({ tasks: z.number().int(), medianInputTokens: z.number(), totalInputTokens: z.number().int(), totalOutputTokens: z.number().int() }),
  latency: z.object({
    all: latency,
    ok: latency,
    errors: z.array(z.object({ errorClass: z.enum(ERROR_CLASSES), calls: z.number().int() })),
    timeouts: z.number().int(),
  }),
  published: z.object({ coverageMean: z.number().nullable(), coveragePages: z.number().int(), medianNoise: z.number().nullable(), medianBytes: z.number().nullable() }),
});

/** The exact leaders on one figure, and every other provider's gap to the first of them. */
const rankingSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("no-data") }),
  z.object({
    kind: z.literal("ranked"),
    leaders: z.tuple([z.string()]).rest(z.string()),
    gaps: z.array(z.object({ provider: z.string(), median: z.number().nullable(), gap: gapSchema })),
  }),
]);

export const efficiencySchema = z.object({
  version: z.literal(1),
  issue: z.string(),
  source: z.object({ description: z.string(), inputs: z.record(z.string(), z.string()) }),
  denominators: z.object({ volumePages: z.number().int(), qualityPages: z.number().int(), excluded: z.record(z.string(), z.number().int()) }),
  tokens: z.object({ method: z.literal("chars/4"), charsPerToken: z.number(), charUnit: z.literal("unicode-code-point"), exact: z.literal(false) }),
  price: z.object({ model: z.string(), inputUsdPerMillionTokens: z.number().positive(), basis: z.string(), excludes: z.array(z.string()) }),
  completeCoverage: z.number(),
  headline: z.object({
    leanestComplete: z.object({ provider: z.string(), medianNoiseRatio: z.number(), coverageMean: z.number() }).nullable(),
    leanestAny: z.object({ provider: z.string(), medianNoiseRatio: z.number(), coverageMean: z.number() }),
    smallestVolume: z.object({ provider: z.string(), medianTokensEstimate: z.number(), coverageMean: z.number(), agentSuccesses: z.number().int(), tasks: z.number().int() }),
    fastestFirstCall: z.object({ provider: z.string(), p50Ms: z.number(), okCalls: z.number().int(), calls: z.number().int() }),
  }),
  providers: z.array(providerSchema),
  uncertainty: z.object({
    method: z.string(),
    estimator: z.literal("difference of medians"),
    seed: z.number().int(),
    draws: z.number().int(),
    interpretation: z.string(),
    /** Successful first calls' latency, lowest first. Pairs are pages where both first calls succeeded. */
    speed: rankingSchema,
    /** Median noise ratio on the quality pages, highest first: the most padded responses. */
    padded: rankingSchema,
  }),
});
export type Efficiency = z.infer<typeof efficiencySchema>;

/** The per-page records, in their own file so the site's client bundle carries only the summary. */
export const efficiencyPagesSchema = z.object({
  version: z.literal(1),
  issue: z.string(),
  denominators: efficiencySchema.shape.denominators,
  tokens: efficiencySchema.shape.tokens,
  pages: z.array(pageSchema),
});
export type EfficiencyPages = z.infer<typeof efficiencyPagesSchema>;
type ProviderSummary = z.infer<typeof providerSchema>;
type PageRecord = z.infer<typeof pageSchema>;

// ---------- Build ----------

const tokensOf = (call: FirstCall): number => (call.kind === "ok" ? estimateTokens(call.markdownChars) : 0);

function pageRecord(provider: string, page: PageInput): PageRecord {
  const call = page.firstCall;
  const returnedTokens = tokensOf(call);
  const firstCall: PageRecord["firstCall"] = call.kind === "ok" ? { ...call, tokensEstimate: returnedTokens } : { ...call };
  const q = page.quality;
  const quality: PageRecord["quality"] =
    q.kind === "measured"
      ? { ...q, referenceTokensEstimate: estimateTokens(q.referenceChars), usefulTokensEstimate: usefulTokens({ referenceTokens: estimateTokens(q.referenceChars), coverage: q.coverage, returnedTokens }) }
      : q;
  return {
    provider,
    taskId: page.taskId,
    url: page.url,
    site: page.site,
    family: page.family,
    firstCall,
    quality,
    agentSuccess: page.agentSuccess,
    retrievalPass: page.retrievalPass,
    replayInputTokens: page.replayInputTokens,
  };
}

const latencyOf = (ms: readonly number[]) => ({ calls: ms.length, p50Ms: median(ms), p95Ms: percentile(ms, 95) });

function summarize(provider: ProviderInput, records: readonly PageRecord[], price: Price): ProviderSummary {
  const pages = provider.pages;
  const calls = pages.map((p) => p.firstCall);
  const ok = calls.flatMap((c) => (c.kind === "ok" ? [c] : []));
  const errors = calls.flatMap((c) => (c.kind === "error" ? [c] : []));
  // A failed first call returned no Markdown, so it counts as zero in the volume medians, as in the published medians.
  const tokens = calls.map(tokensOf);
  const chars = calls.map((c) => (c.kind === "ok" ? c.markdownChars : 0));
  const bytes = calls.map((c) => (c.kind === "ok" ? c.markdownBytes : 0));
  const measured = records.flatMap((r) => (r.quality.kind === "measured" ? [{ returned: r.firstCall.kind === "ok" ? r.firstCall.tokensEstimate : 0, ...r.quality }] : []));
  const coverageMean = measured.length ? sum(measured.map((m) => m.coverage)) / measured.length : 0;
  const measuredCalls = records.flatMap((r) => (r.quality.kind === "measured" ? [r.firstCall] : []));
  const okCoverage = records.flatMap((r) => (r.quality.kind === "measured" && r.firstCall.kind === "ok" ? [r.quality.coverage] : []));
  const medianTokens = median(tokens) ?? 0;
  return {
    id: provider.id,
    label: provider.label,
    cohort: provider.cohort,
    runId: provider.runId,
    volume: {
      pages: pages.length,
      okPages: ok.length,
      errorPages: errors.length,
      medianTokensEstimate: medianTokens,
      medianTokensEstimateOkOnly: median(ok.map((c) => estimateTokens(c.markdownChars))),
      medianMarkdownChars: median(chars) ?? 0,
      medianMarkdownBytes: median(bytes) ?? 0,
      medianRenderedBytes: median(calls.map((c) => c.renderedBytes)) ?? 0,
      totalMarkdownChars: sum(chars),
      totalMarkdownBytes: sum(bytes),
      totalTokensEstimate: sum(tokens),
      medianInputUsdPerPage: (medianTokens * price.inputUsdPerMillionTokens) / 1_000_000,
    },
    quality: {
      pages: measured.length,
      coverageMean,
      medianNoiseRatio: median(measured.map((m) => m.noiseRatio)) ?? 0,
      medianReturnedTokensEstimate: median(measured.map((m) => m.returned)) ?? 0,
      medianUsefulTokensEstimate: median(measured.map((m) => m.usefulTokensEstimate)) ?? 0,
      medianReferenceTokensEstimate: median(measured.map((m) => m.referenceTokensEstimate)) ?? 0,
      medianUsefulShare: median(measured.flatMap((m) => (m.returned ? [m.usefulTokensEstimate / m.returned] : []))),
      complete: coverageMean >= COMPLETE_COVERAGE,
      usefulSharePages: measured.filter((m) => m.returned).length,
      okOnly: okCoverage.length
        ? { kind: "measured", pages: okCoverage.length, coverageMean: sum(okCoverage) / okCoverage.length, complete: sum(okCoverage) / okCoverage.length >= COMPLETE_COVERAGE }
        : { kind: "no-ok-pages" },
      failedPages: ERROR_CLASSES.flatMap((errorClass) => {
        const n = measuredCalls.filter((c) => c.kind === "error" && c.errorClass === errorClass).length;
        return n ? [{ errorClass, pages: n }] : [];
      }),
    },
    accuracy: {
      agentSuccesses: pages.filter((p) => p.agentSuccess).length,
      retrievalPasses: pages.filter((p) => p.retrievalPass === true).length,
      retrievalGraded: pages.filter((p) => p.retrievalPass !== null).length,
      tasks: pages.length,
    },
    modelUsage: {
      tasks: pages.length,
      medianInputTokens: median(pages.map((p) => p.replayInputTokens)) ?? 0,
      totalInputTokens: sum(pages.map((p) => p.replayInputTokens)),
      totalOutputTokens: sum(pages.map((p) => p.replayOutputTokens)),
    },
    latency: {
      all: latencyOf(calls.map((c) => c.latencyMs)),
      ok: latencyOf(ok.map((c) => c.latencyMs)),
      errors: ERROR_CLASSES.flatMap((errorClass) => {
        const n = errors.filter((e) => e.errorClass === errorClass).length;
        return n ? [{ errorClass, calls: n }] : [];
      }),
      timeouts: errors.filter((e) => e.errorClass === "timeout").length,
    },
    published: provider.published,
  };
}

/** Lowest by `key`, ties broken by provider ID so the output never depends on input order. */
function lowest<T extends { id: string }>(items: readonly T[], key: (item: T) => number): T | null {
  return [...items].sort((a, b) => key(a) - key(b) || a.id.localeCompare(b.id))[0] ?? null;
}

type Ranking = z.infer<typeof rankingSchema>;

/** Exact leaders on `medianOf` (lowest or highest), then each other provider's paired gap to the first leader. */
function rank({ summaries, records, medianOf, valueOf, best }: {
  summaries: readonly ProviderSummary[];
  records: readonly PageRecord[];
  medianOf: (s: ProviderSummary) => number | null;
  valueOf: (r: PageRecord) => number | null;
  best: "lowest" | "highest";
}): Ranking {
  const scored = summaries.flatMap((s) => {
    const m = medianOf(s);
    return m === null ? [] : [{ id: s.id, median: m }];
  });
  const sign = best === "lowest" ? 1 : -1;
  const top = [...scored].sort((a, b) => sign * (a.median - b.median) || a.id.localeCompare(b.id))[0];
  if (!top) return { kind: "no-data" };
  const [leader, ...others] = scored.filter((s) => s.median === top.median).map((s) => s.id).sort();
  if (!leader) return { kind: "no-data" };
  const leaders: [string, ...string[]] = [leader, ...others];
  const valuesOf = (id: string): GapValue[] =>
    records.flatMap((r) => {
      const value = r.provider === id ? valueOf(r) : null;
      return value === null ? [] : [{ taskId: r.taskId, site: r.site, value }];
    });
  const reference = valuesOf(leader);
  const gaps = summaries
    .filter((s) => !leaders.includes(s.id))
    .map((s) => ({ provider: s.id, median: medianOf(s), gap: medianGap({ values: valuesOf(s.id), reference, ...BOOTSTRAP }) }))
    .sort((a, b) => a.provider.localeCompare(b.provider));
  return { kind: "ranked", leaders, gaps };
}

export type BuildInput = {
  readonly providers: readonly ProviderInput[];
  readonly price: Price;
  readonly inputs: Readonly<Record<string, string>>;
};

/**
 * Builds the dataset. Every provider must cover the same task IDs, and the same pages must be measured for quality,
 * so no provider's medians come from an easier subset.
 */
export function buildEfficiency({ providers, price, inputs }: BuildInput): { summary: Efficiency; pages: EfficiencyPages } {
  const first = providers[0];
  if (!first) throw new Error("No providers");
  const ids = (p: ProviderInput, f: (page: PageInput) => boolean) => p.pages.filter(f).map((x) => x.taskId).sort().join("\n");
  for (const p of providers) {
    if (ids(p, () => true) !== ids(first, () => true)) throw new Error(`${p.id} covers different tasks from ${first.id}`);
    if (ids(p, (x) => x.quality.kind === "measured") !== ids(first, (x) => x.quality.kind === "measured")) throw new Error(`${p.id} has different quality pages from ${first.id}`);
  }
  const records = providers.flatMap((p) => [...p.pages].sort((a, b) => a.taskId.localeCompare(b.taskId)).map((page) => pageRecord(p.id, page)));
  const summaries = providers.map((p) => summarize(p, records.filter((r) => r.provider === p.id), price));
  const excluded: Record<string, number> = {};
  for (const page of first.pages) if (page.quality.kind === "excluded") excluded[page.quality.reason] = (excluded[page.quality.reason] ?? 0) + 1;

  const pick = (s: ProviderSummary | null) => (s ? { provider: s.id, medianNoiseRatio: s.quality.medianNoiseRatio, coverageMean: s.quality.coverageMean } : null);
  const leanestAny = pick(lowest(summaries, (s) => s.quality.medianNoiseRatio));
  const smallest = lowest(summaries, (s) => s.volume.medianTokensEstimate);
  const fastest = lowest(
    summaries.filter((s) => s.latency.ok.p50Ms !== null),
    (s) => s.latency.ok.p50Ms ?? Infinity,
  );
  if (!leanestAny || !smallest || !fastest) throw new Error("No provider to rank");
  const denominators = { volumePages: first.pages.length, qualityPages: first.pages.filter((p) => p.quality.kind === "measured").length, excluded };
  const tokens = { method: "chars/4", charsPerToken: CHARS_PER_TOKEN, charUnit: "unicode-code-point", exact: false } as const;
  const summary = efficiencySchema.parse({
    version: 1,
    issue: "SCB-14",
    source: {
      description:
        "First stored provider response per core scrape task in the v2 runs, each checked against its recorded SHA-256. Coverage and noise are the published per-page values from the SCB-8 build with String. No provider was called again.",
      inputs,
    },
    denominators,
    tokens,
    price: {
      ...price,
      excludes: ["output tokens", "system prompt and task text", "repeated reads and extra turns", "provider API fees", "prompt caching discounts"],
    },
    completeCoverage: COMPLETE_COVERAGE,
    headline: {
      leanestComplete: pick(lowest(summaries.filter((s) => s.quality.complete), (s) => s.quality.medianNoiseRatio)),
      leanestAny,
      smallestVolume: { provider: smallest.id, medianTokensEstimate: smallest.volume.medianTokensEstimate, coverageMean: smallest.quality.coverageMean, agentSuccesses: smallest.accuracy.agentSuccesses, tasks: smallest.accuracy.tasks },
      fastestFirstCall: { provider: fastest.id, p50Ms: fastest.latency.ok.p50Ms ?? 0, okCalls: fastest.latency.ok.calls, calls: fastest.latency.all.calls },
    },
    providers: summaries,
    uncertainty: {
      method:
        "Paired site-clustered percentile bootstrap, as in src/stats pairedDifference: pages pair by task ID within a site, sites are resampled with replacement keeping all their pairs, and the 95% interval is the 2.5th to 97.5th percentile of the draws.",
      estimator: "difference of medians",
      ...BOOTSTRAP,
      interpretation: "Exploratory unadjusted 95% intervals against the leader. An interval that includes zero is an unresolved gap, not a tie.",
      speed: rank({ summaries, records, medianOf: (s) => s.latency.ok.p50Ms, valueOf: (r) => (r.firstCall.kind === "ok" ? r.firstCall.latencyMs : null), best: "lowest" }),
      padded: rank({ summaries, records, medianOf: (s) => (s.quality.pages ? s.quality.medianNoiseRatio : null), valueOf: (r) => (r.quality.kind === "measured" ? r.quality.noiseRatio : null), best: "highest" }),
    },
  });
  return { summary, pages: efficiencyPagesSchema.parse({ version: 1, issue: "SCB-14", denominators, tokens, pages: records }) };
}
