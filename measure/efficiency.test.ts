import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { BOOTSTRAP, buildEfficiency, charCount, efficiencyPagesSchema, efficiencySchema, estimateTokens, median, medianGap, percentile, usefulTokens, type PageInput, type ProviderInput } from "./efficiency.ts";

const page = (taskId: string, over: Partial<PageInput> = {}): PageInput => ({
  taskId,
  url: `https://example.com/${taskId}/`,
  site: "example.com",
  family: "docs-heading",
  firstCall: { kind: "ok", latencyMs: 100, markdownChars: 4000, markdownBytes: 4000, renderedBytes: 4030 },
  quality: { kind: "measured", coverage: 1, noiseRatio: 2, referenceChars: 2000, referenceBytes: 2000 },
  agentSuccess: true,
  retrievalPass: true,
  replayInputTokens: 3000,
  replayOutputTokens: 100,
  ...over,
});
const provider = (id: string, pages: PageInput[]): ProviderInput => ({
  id,
  label: id,
  cohort: "content-api",
  runId: `run-${id}`,
  pages,
  published: { coverageMean: null, coveragePages: 0, medianNoise: null, medianBytes: null },
});
const price = { model: "claude-haiku-5-5", inputUsdPerMillionTokens: 1, basis: "list-price-estimate" };

test("characters are code points and tokens are a rounded-up quarter of them", () => {
  assert.equal(charCount("a😀é"), 3);
  assert.equal(estimateTokens(0), 0);
  assert.equal(estimateTokens(1), 1);
  assert.equal(estimateTokens(8), 2);
});

test("useful tokens scale the reference by coverage and never exceed what came back", () => {
  assert.equal(usefulTokens({ referenceTokens: 1000, coverage: 0.5, returnedTokens: 5000 }), 500);
  assert.equal(usefulTokens({ referenceTokens: 1000, coverage: 1, returnedTokens: 300 }), 300);
  assert.equal(usefulTokens({ referenceTokens: 1000, coverage: 0.875, returnedTokens: 0 }), 0);
});

test("median averages the middle pair and p95 is nearest-rank", () => {
  assert.equal(median([]), null);
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 3, 2]), 2.5);
  const twenty = Array.from({ length: 20 }, (_, i) => i + 1);
  assert.equal(percentile(twenty, 95), 19);
  assert.equal(percentile([7], 95), 7);
  assert.equal(percentile(Array.from({ length: 40 }, (_, i) => i + 1), 95), 38);
});

test("a failed first call counts as zero returned text and shows in the latency outcomes", () => {
  const failed = page("b", { firstCall: { kind: "error", latencyMs: 50, errorClass: "rate-limited", httpStatus: 429, renderedBytes: 60 }, quality: { kind: "measured", coverage: 0, noiseRatio: 0.03, referenceChars: 2000, referenceBytes: 2000 }, agentSuccess: false });
  const data = buildEfficiency({ providers: [provider("x", [page("a"), failed, page("c")])], price, inputs: {} }).summary;
  const x = data.providers[0];
  assert.ok(x);
  assert.equal(x.volume.okPages, 2);
  assert.equal(x.volume.medianTokensEstimate, 1000);
  assert.equal(x.volume.totalTokensEstimate, 2000);
  assert.equal(x.volume.medianTokensEstimateOkOnly, 1000);
  assert.equal(x.volume.medianInputUsdPerPage, 0.001);
  assert.deepEqual(x.latency.errors, [{ errorClass: "rate-limited", calls: 1 }]);
  assert.equal(x.latency.ok.calls, 2);
  assert.equal(x.latency.all.p50Ms, 100);
  assert.equal(x.quality.pages, 3);
  assert.equal(x.quality.medianUsefulTokensEstimate, 500);
  assert.equal(x.quality.medianUsefulShare, 0.5, "the page that returned nothing has no share");
  assert.equal(x.accuracy.agentSuccesses, 2);
});

test("the leanest provider overall isn't the headline when its coverage is incomplete", () => {
  const lean = (taskId: string) => page(taskId, { quality: { kind: "measured", coverage: 0.5, noiseRatio: 1.1, referenceChars: 2000, referenceBytes: 2000 }, firstCall: { kind: "ok", latencyMs: 90, markdownChars: 1000, markdownBytes: 1000, renderedBytes: 1030 } });
  const data = buildEfficiency({ providers: [provider("full", [page("a"), page("b")]), provider("thin", [lean("a"), lean("b")])], price, inputs: {} }).summary;
  assert.equal(data.headline.leanestAny.provider, "thin");
  assert.equal(data.headline.leanestComplete?.provider, "full");
  assert.equal(data.headline.smallestVolume.provider, "thin");
  assert.equal(data.headline.fastestFirstCall.provider, "thin");
});

test("providers must share task IDs and quality pages", () => {
  assert.throws(() => buildEfficiency({ providers: [provider("x", [page("a")]), provider("y", [page("b")])], price, inputs: {} }), /different tasks/);
  const excluded = page("a", { quality: { kind: "excluded", reason: "fixture-page" } });
  assert.throws(() => buildEfficiency({ providers: [provider("x", [page("a")]), provider("y", [excluded])], price, inputs: {} }), /different quality pages/);
});

const failedCall = (latencyMs = 50): PageInput["firstCall"] => ({ kind: "error", latencyMs, errorClass: "rate-limited", httpStatus: 429, renderedBytes: 60 });
const measured = (coverage: number, noiseRatio = 2): PageInput["quality"] => ({ kind: "measured", coverage, noiseRatio, referenceChars: 2000, referenceBytes: 2000 });
const okCall = (latencyMs: number): PageInput["firstCall"] => ({ kind: "ok", latencyMs, markdownChars: 4000, markdownBytes: 4000, renderedBytes: 4030 });
/** Three sites with three tasks each, so site clusters hold several pages. */
const clustered = (latency: (site: number, task: number) => number, noise: (site: number, task: number) => number = () => 2): PageInput[] =>
  [0, 1, 2].flatMap((s) => [0, 1, 2].map((t) => page(`s${s}-t${t}`, { site: `site-${s}.example`, firstCall: okCall(latency(s, t)), quality: measured(1, noise(s, t)) })));

test("OK-only coverage and the share's page count leave failed calls out, while the historical fields keep them", () => {
  const pages = [page("a"), page("b", { firstCall: failedCall(), quality: measured(0, 0.03) }), page("c", { quality: measured(0.9) })];
  const x = buildEfficiency({ providers: [provider("x", pages)], price, inputs: {} }).summary.providers[0];
  assert.ok(x);
  assert.equal(x.quality.pages, 3);
  assert.ok(Math.abs(x.quality.coverageMean - 1.9 / 3) < 1e-12, "the historical mean still counts the failed call as zero");
  assert.equal(x.quality.complete, false);
  assert.equal(x.quality.usefulSharePages, 2);
  assert.deepEqual(x.quality.okOnly, { kind: "measured", pages: 2, coverageMean: 0.95, complete: true });
  assert.deepEqual(x.quality.failedPages, [{ errorClass: "rate-limited", pages: 1 }]);
});

test("a provider with no successful first call has no OK-only coverage, no share and no speed pairs", () => {
  const dead = provider("dead", [page("a", { firstCall: failedCall(), quality: measured(0, 0.03) }), page("b", { firstCall: failedCall(), quality: measured(0, 0.03) })]);
  const data = buildEfficiency({ providers: [provider("live", [page("a"), page("b")]), dead], price, inputs: {} }).summary;
  const d = data.providers.find((p) => p.id === "dead");
  assert.ok(d);
  assert.deepEqual(d.quality.okOnly, { kind: "no-ok-pages" });
  assert.equal(d.quality.usefulSharePages, 0);
  assert.equal(d.quality.medianUsefulShare, null);
  assert.deepEqual(d.quality.failedPages, [{ errorClass: "rate-limited", pages: 2 }]);
  const speed = data.uncertainty.speed;
  assert.equal(speed.kind, "ranked");
  if (speed.kind !== "ranked") return;
  assert.deepEqual(speed.leaders, ["live"]);
  assert.deepEqual(speed.gaps, [{ provider: "dead", median: null, gap: { kind: "no-pairs" } }]);
});

test("speed gaps use successful first calls only, resample whole sites and keep exact leaders apart from unresolved gaps", () => {
  const fast = provider("fast", clustered(() => 100));
  const twin = provider("twin", clustered(() => 100));
  // Slower overall by 10 ms, but one site is faster, so some resamples put it ahead.
  const close = provider("close", clustered((s) => [80, 110, 120][s] ?? 0));
  const slow = provider("slow", clustered((s, t) => 200 + s * 10 + t));
  // One failed call: it drops out of slow's pairs instead of counting as a fast zero.
  const flaky = provider("flaky", clustered(() => 300).map((p, i) => (i === 0 ? { ...p, firstCall: failedCall(1) } : p)));
  const { summary } = buildEfficiency({ providers: [slow, close, twin, fast, flaky], price, inputs: {} });
  const speed = summary.uncertainty.speed;
  assert.equal(speed.kind, "ranked");
  if (speed.kind !== "ranked") return;
  assert.deepEqual(speed.leaders, ["fast", "twin"], "an exact tie on the median shares the lead");
  const gap = (id: string) => speed.gaps.find((g) => g.provider === id)?.gap;
  const closeGap = gap("close");
  assert.equal(closeGap?.kind, "estimated");
  if (closeGap?.kind !== "estimated") return;
  assert.equal(closeGap.verdict, "unresolved");
  assert.equal(closeGap.pairedPages, 9);
  assert.equal(closeGap.sites, 3);
  assert.equal(closeGap.difference, 10);
  assert.ok((closeGap.ci95[0] ?? 1) <= 0 && (closeGap.ci95[1] ?? -1) >= 0);
  const slowGap = gap("slow");
  assert.equal(slowGap?.kind === "estimated" ? slowGap.verdict : null, "detected");
  const flakyGap = gap("flaky");
  assert.equal(flakyGap?.kind === "estimated" ? flakyGap.pairedPages : null, 8);
  assert.equal(speed.gaps.find((g) => g.provider === "flaky")?.median, 300);
  assert.equal(summary.headline.fastestFirstCall.provider, "fast", "the historical headline is unchanged");
  assert.deepEqual(buildEfficiency({ providers: [slow, close, twin, fast, flaky], price, inputs: {} }).summary, summary, "fixed seed, same output");
  assert.deepEqual({ seed: summary.uncertainty.seed, draws: summary.uncertainty.draws, estimator: summary.uncertainty.estimator }, { seed: BOOTSTRAP.seed, draws: BOOTSTRAP.draws, estimator: "difference of medians" });
});

test("the most padded provider is the exact highest median noise, with unresolved gaps named apart", () => {
  const padded = provider("padded", clustered(() => 100, () => 2.5));
  const near = provider("near", clustered(() => 100, (s, t) => (s === 0 ? 2.6 : t === 0 ? 2.1 : 2.4)));
  const lean = provider("lean", clustered(() => 100, () => 1.1));
  const noise = buildEfficiency({ providers: [lean, near, padded], price, inputs: {} }).summary.uncertainty.padded;
  assert.equal(noise.kind, "ranked");
  if (noise.kind !== "ranked") return;
  assert.deepEqual(noise.leaders, ["padded"]);
  const verdict = (id: string) => {
    const g = noise.gaps.find((x) => x.provider === id)?.gap;
    return g?.kind === "estimated" ? g.verdict : g?.kind;
  };
  assert.equal(verdict("near"), "unresolved");
  assert.equal(verdict("lean"), "detected");
});

test("the paired bootstrap resamples sites, not pages, and reports no pairs when none line up", () => {
  const ref = [1, 2, 3, 4].map((i) => ({ taskId: `t${i}`, site: "one.example", value: 0 }));
  const values = [1, 2, 3, 40].map((v, i) => ({ taskId: `t${i + 1}`, site: "one.example", value: v }));
  // A single site is always drawn whole, so every resample gives the observed gap; a page bootstrap would spread.
  assert.deepEqual(medianGap({ values, reference: ref, ...BOOTSTRAP }), { kind: "estimated", pairedPages: 4, sites: 1, difference: 2.5, ci95: [2.5, 2.5], verdict: "detected" });
  assert.deepEqual(medianGap({ values: [], reference: ref, ...BOOTSTRAP }), { kind: "no-pairs" });
  const elsewhere = values.map((v) => ({ ...v, site: "two.example" }));
  assert.deepEqual(medianGap({ values: elsewhere, reference: ref, ...BOOTSTRAP }), { kind: "no-pairs" }, "a task on a different site doesn't pair");
});

test("the committed site datasets parse, cover all ten providers on identical pages and hold no private data", async () => {
  const text = await readFile(new URL("../site/src/data/scrape-efficiency.json", import.meta.url), "utf8");
  const pagesText = await readFile(new URL("../site/src/data/scrape-efficiency-pages.json", import.meta.url), "utf8");
  const data = efficiencySchema.parse(JSON.parse(text));
  const { pages } = efficiencyPagesSchema.parse(JSON.parse(pagesText));
  assert.equal(data.providers.length, 10);
  assert.equal(data.denominators.volumePages, 40);
  assert.equal(data.denominators.qualityPages, 34);
  assert.equal(data.tokens.exact, false);
  for (const p of data.providers) {
    assert.equal(p.volume.pages, 40);
    assert.equal(p.quality.pages, 34);
    assert.equal(pages.filter((r) => r.provider === p.id).length, 40);
    assert.equal(pages.filter((r) => r.provider === p.id && r.quality.kind === "measured").length, 34);
  }
  for (const t of [text, pagesText]) assert.doesNotMatch(t, /\/home\/|raw-private|privatePath|"markdown"|nativeErrorBody/);
});

test("the committed summary separates failed calls from missing content and names unresolved speed gaps", async () => {
  const data = efficiencySchema.parse(JSON.parse(await readFile(new URL("../site/src/data/scrape-efficiency.json", import.meta.url), "utf8")));
  const by = new Map(data.providers.map((p) => [p.id, p]));
  assert.equal(by.get("jina")?.quality.usefulSharePages, 27);
  for (const id of ["scrapfly", "browserbase"]) {
    const q = by.get(id)?.quality;
    assert.equal(q?.complete, false, `${id} keeps its historical flag`);
    assert.equal(q?.okOnly.kind === "measured" ? q.okOnly.complete : null, true, `${id} returns the whole page when its call succeeds`);
  }
  assert.deepEqual(by.get("scrapfly")?.quality.failedPages, [{ errorClass: "rate-limited", pages: 1 }]);
  const speed = data.uncertainty.speed;
  assert.equal(speed.kind, "ranked");
  if (speed.kind !== "ranked") return;
  assert.deepEqual(speed.leaders, ["you"]);
  const verdict = (id: string) => {
    const g = speed.gaps.find((x) => x.provider === id)?.gap;
    return g?.kind === "estimated" ? g.verdict : g?.kind;
  };
  assert.equal(verdict("string"), "unresolved");
  assert.equal(verdict("browserbase"), "detected");
});
