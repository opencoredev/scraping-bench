# How much of a scrape response is the page (v2)

Status: computed 2026-10-27 from stored v2 responses. Tracked in SCB-14, under SCB-10. No provider was called again.

When an agent scrapes a docs page, it pays to read everything the provider sends back. Some providers send roughly the article. Others add the site's navigation, sidebar and footer, and a page costs two to three times as many tokens. This page measures that for the 10 v2 scrape providers. It keeps those numbers next to coverage and accuracy, because a provider can look lean just by dropping part of the article.

## Results

On the same 40 core scrape tasks for every provider. Quality columns use the 34 of those pages that have a usable reference text (see [Denominators](#denominators)). Sorted by median noise ratio. "Est." marks token estimates; see [Tokens are estimates](#tokens-are-estimates).

| Provider | Median tokens per page (est.) | Useful of returned, median (est.) | Coverage | Median noise | Input cost per page (est.) | Agent tasks done |
|---|--:|--:|--:|--:|--:|--:|
| TinyFish | 1,423 | 1,268 of 1,505 | 92.3% | 1.08x | $0.0014 | 31/40 |
| You.com | 1,625 | 907 of 1,625 | 84.9% | 1.14x | $0.0016 | 29/40 |
| Jina Reader | 1,264 | 728 of 1,442 | 72.8% | 1.18x | $0.0013 | 6/40 |
| Spider | 1,673 | 1,325 of 1,549 | 99.3% | 1.39x | $0.0017 | 37/40 |
| Firecrawl | 2,313 | 1,268 of 2,147 | 97.8% | 1.54x | $0.0023 | 32/40 |
| Linkup | 2,865 | 1,325 of 2,865 | 99.6% | 2.15x | $0.0029 | 34/40 |
| String | 3,552 | 1,325 of 3,734 | 98.2% | 2.40x | $0.0036 | 35/40 |
| Browserbase | 3,373 | 1,268 of 3,568 | 82.0% | 2.47x | $0.0034 | 30/40 |
| Scrapfly | 3,566 | 1,325 of 3,737 | 93.4% | 2.51x | $0.0036 | 36/40 |
| Context.dev | 3,678 | 1,325 of 3,758 | 98.5% | 2.52x | $0.0037 | 38/40 |

What the table says:

- By construction, the useful part is about the reference text's size, around 1,300 estimated tokens on the median page, for every provider whose coverage is near complete: useful tokens are the reference text's tokens times coverage. The providers differ in how much they add on top of it.
- Spider is the leanest provider that returns nearly the whole page: 1.39x noise at 99.3% coverage, and 37 of 40 agent tasks done.
- TinyFish, You.com and Jina Reader send less than Spider but miss more of the page: 92.3%, 84.9% and 72.8% coverage. 9 of Jina Reader's 40 first calls failed with HTTP 409 (plausibly its 5,000-token budget; the stored responses can't confirm it). Counting those as zero gives it the smallest median, 1,264 tokens. Over its 31 successful calls the median is 1,847, more than TinyFish (1,423) and You.com (1,625), and on those calls it found 91.7% of the page. Its agent finished 6 of 40 tasks. It isn't the most efficient provider.
- Context.dev finished the most agent tasks (38 of 40) and had the highest median noise, 2.52x, but its gap to Scrapfly (2.51x), Browserbase (2.47x) and String (2.40x) is unresolved (see [Uncertainty](#uncertainty)). Counting failed calls as zero, it also sent the largest median response, 3,678 tokens. Over successful calls only, Browserbase's median is larger: 4,371 tokens. Context.dev had the highest observed task score despite its larger responses. This benchmark does not isolate how extra text affects accuracy.

The input cost column is the median page's estimated tokens at $1 per million. A full agent run costs more: see [What the cost covers](#what-the-cost-covers).

## Definitions

Each value below comes from the provider's **first stored response** for the task: the first `kind: "provider"`, `mode: "agent"` event in the run's `calls.jsonl`, in file order. `provider-reuse` events don't count. Every response file is checked against that event's `responseHash`.

- **Returned text.** The Markdown body of the response (`data.markdown`). Characters are Unicode code points; bytes are UTF-8. A first call that failed returned no Markdown and counts as 0.
- **Rendered bytes.** What the agent read: `URL: <finalUrl>`, a blank line, then the Markdown, as in `measure/render.ts`. A failed call renders as `Provider error: <class>: <message>`. This is the published `bytes` and is a few dozen bytes larger than the body. The build stops unless it matches the published row for every page.
- **Reference text.** The page's main text, fetched once from the public page on 2026-10-20, with `nav`, `header`, `footer`, `aside` and scripts removed (`mainText` in `measure/coverage.ts`).
- **Coverage.** Unchanged from [MEASURE-v2](MEASURE-v2.md): the share of up to eight sentences, spread across the page's reference text with sitewide boilerplate removed, that appear in the rendered response. It samples the page. It isn't the exact share of all words that came through.
- **Noise ratio.** Unchanged from MEASURE-v2: rendered bytes divided by reference text bytes. 1.0x means the response is the size of the article. The extra isn't all navigation and footer. It also counts Markdown syntax, link URLs and image URLs that the plain reference text doesn't have, so a link-heavy page reads above 1.0x even with no boilerplate. A ratio below 1.0x means content is missing.
- **Useful tokens (est.).** Reference text tokens times the page's coverage, capped at the response's own tokens. Coverage is a sample, so this is an estimate of how much article text arrived, not a count.
- **Useful of returned.** Median useful tokens over median returned tokens on the 34 quality pages. The two medians usually come from different pages, so they don't give a share. The site's split bar uses the median per-page share, `medianUsefulShare`, over the quality pages whose first call returned text (`usefulSharePages`): 34 for most providers, 33 for Scrapfly, 29 for Browserbase and 27 for Jina Reader.
- **Coverage on successful calls.** Mean coverage over the quality pages whose first call succeeded (`quality.okOnly`). The site's "misses part of the page" label uses it, with the same 95% threshold, and shows failed calls as their own note, such as "1 of 34 rate-limited" (`quality.failedPages`). The Coverage column and `quality.complete` keep the published definition, where a failed call counts as zero coverage. Scrapfly (96.2% on 33 pages) and Browserbase (96.1% on 29) fall below 95% only because of rate-limited calls.
- **Input cost per page (est.).** Median estimated tokens per page times the input price.
- **Agent tasks done.** The published v2 headline: Claude Haiku 5.5 finished the task when it could read every page of the stored responses.

### Tokens are estimates

No Claude Haiku 5.5 tokenizer ships with this repo, and the local tools have no exact one. Every token count here is characters divided by 4, rounded up. Real counts vary with the text: code, URLs and non-English text often use more tokens per character. The dataset records the method as `"chars/4"` with `"exact": false`. Compare providers with it, but don't read it as a bill.

### Denominators

- **40 pages for volume and speed.** Every provider has a first call for the same 40 core task IDs. The build checks that the ID sets are identical. Rows from the full 298-task set are left out: only Context.dev, Linkup and You.com ran it, and mixing it in would compare providers on different pages.
- **34 pages for quality.** Coverage, noise and useful tokens need a reference text with probe sentences. Six core pages don't have one, the same six for every provider:
  - 2 pages on the JavaScript fixture site, which has no public reference fetch.
  - 2 pages that changed between the run and the reference fetch (PyPI's pydantic-settings and typer).
  - 2 pages whose reference text had no eligible probe sentences after boilerplate removal (aiohttp 3.13.1 and attrs 26.1.0).

Pages without a quality value are left out of the quality columns. They aren't counted as zero.

The published `summary.json` median noise uses 38 pages, the 34 plus the 2 fixture pages and the 2 pages without probes. This page uses the 34 so every quality column shares one denominator. Both values are in the dataset (`quality.medianNoiseRatio` and `published.medianNoise`):

| Provider | Median noise, 34 pages | Published, 38 pages |
|---|--:|--:|
| TinyFish | 1.08x | 1.07x |
| You.com | 1.14x | 1.14x |
| Jina Reader | 1.18x | 1.24x |
| Spider | 1.39x | 1.39x |
| Firecrawl | 1.54x | 1.54x |
| Linkup | 2.15x | 2.14x |
| String | 2.40x | 2.42x |
| Browserbase | 2.47x | 2.47x |
| Scrapfly | 2.51x | 2.59x |
| Context.dev | 2.52x | 2.64x |

The order is the same under both denominators.

### What the cost covers

The price is Claude Haiku 5.5 input at $1 per million tokens, `MODEL_PRICING["claude-haiku-5-5"].input` in `src/model/index.ts`, a list-price estimate. The per-page figure is the model reading one copy of the returned page once. It leaves out:

- output tokens ($5 per million for Haiku 5.5);
- the system prompt and task text;
- repeated reads and later turns, which resend the page each turn;
- provider API fees;
- prompt caching discounts.

The real model use from the replay is in the dataset as `modelUsage`, kept separate from the body sizes. For example, the median replay used 8,136 Haiku input tokens per task for Context.dev and 3,967 for TinyFish. Those totals include the prompt and every turn, so they're larger than the page itself. Pass another price with `--input-usd-per-mtok`.

## First-call speed

Provider time for the first call, from the `ms` the runner logged for that call on one server (ms-a2). It's the API call alone, not the agent's total time. Grouped by outcome. p50 is the median; p95 is nearest-rank.

| Provider | Calls | OK | Failed | p50, all calls | p95, all calls | p50, OK calls | p95, OK calls |
|---|--:|--:|---|--:|--:|--:|--:|
| You.com | 40 | 40 | 0 | 0.31 s | 0.56 s | 0.31 s | 0.56 s |
| String | 40 | 40 | 0 | 0.34 s | 0.62 s | 0.34 s | 0.62 s |
| Browserbase | 40 | 33 | 7 rate-limited | 0.40 s | 0.68 s | 0.40 s | 0.88 s |
| Linkup | 40 | 40 | 0 | 0.41 s | 0.92 s | 0.41 s | 0.92 s |
| TinyFish | 40 | 40 | 0 | 0.77 s | 3.94 s | 0.77 s | 3.94 s |
| Context.dev | 40 | 40 | 0 | 0.79 s | 1.89 s | 0.79 s | 1.89 s |
| Spider | 40 | 38 | 2 blocked | 1.21 s | 2.27 s | 1.23 s | 2.58 s |
| Firecrawl | 40 | 40 | 0 | 1.23 s | 2.11 s | 1.23 s | 2.11 s |
| Scrapfly | 40 | 39 | 1 rate-limited | 2.26 s | 3.51 s | 2.31 s | 4.45 s |
| Jina Reader | 40 | 31 | 9 http-4xx | 2.73 s | 8.13 s | 2.63 s | 13.78 s |

No first call timed out. The site ranks providers by p50 over successful first calls. You.com has the lowest, 0.31 s. String's gap to it is +0.03 s with a 95% interval of −0.01 s to +0.08 s, so it's unresolved: the data can't order the two, which doesn't make them tied. Every other gap to You.com has a 95% interval that excludes zero, including Browserbase (+0.10 s, interval +0.07 to +0.25 s, over its 33 successful calls) and Linkup (+0.10 s, interval +0.04 to +0.19 s). String ran on 2026-10-24 and the other nine providers on 2026-10-19, so the comparison with String also spans different days. The runs record no fetch path, so this page doesn't say whether a provider used plain HTTP or a browser. These are default settings on 40 docs and PyPI pages. They say nothing about protected sites or JavaScript-heavy apps.

## Uncertainty

Gaps to a leader use the procedure `pairedDifference` in `src/stats` uses for the agent scores: a paired, site-clustered percentile bootstrap. Pages pair by task ID when both providers have a value for the same site, whole sites are resampled with replacement with all their pairs, and the 95% interval is the 2.5th to 97.5th percentile of the draws. The estimator is the difference of medians. The seed (17017) and draw count (10,000) match the v2 campaign summary and are recorded in the dataset. A provider with no pairs gets no interval. An interval that includes zero is an unresolved gap, not a tie. The intervals are exploratory and unadjusted for the number of comparisons.

| Figure | Leader | Unresolved gap (95% interval) |
|---|---|---|
| Median successful first-call time, lowest | You.com, 0.31 s | String +0.03 s (−0.01 to +0.08 s) |
| Median noise ratio on 34 pages, highest | Context.dev, 2.52x | Scrapfly −0.002x (−0.34 to +0.09), Browserbase −0.05x (−0.69 to +0.10), String −0.12x (−0.48 to +0.26) |

On both figures, every other provider's estimated gap to the leader has a 95% interval that excludes zero. That separates them in this one run; with an unadjusted interval around a leader picked from the same data, it doesn't establish the gap beyond it. The noise ratio keeps the published per-page values, so a failed call's short error text counts as a very low ratio.

## Rebuild

```sh
npm ci
node --experimental-strip-types measure/efficiency-cli.ts           # writes both dataset files
node --experimental-strip-types measure/efficiency-cli.ts --check   # exits 1 if either file is out of date
```

Options: `--results-root` (default `/home/leo/web-bench/results`, or `WEB_BENCH_RESULTS_ROOT`), `--measure-root` (default `<results-root>/measure-v2-string`), `--string-root` (where String's raw responses live, default `/home/leo/web-bench-wt/v2-string/results`), `--input-usd-per-mtok`, `--out` and `--pages-out`.

The build is offline and deterministic. It stops if any of these fail:

- The run selection, rebuilt from the frozen `selected-runs.json` plus String's three runs, doesn't hash to the value the SCB-8 measure build recorded.
- A `calls.jsonl` or the scrape task file doesn't match its recorded hash.
- A stored response doesn't match its call's `responseHash`.
- A page's rendered bytes, first-call outcome or noise ratio differs from the published row, or a provider's mean coverage differs from the published summary.
- Providers have different task IDs or different quality pages.
- The output contains a private path or response text.

## Dataset

Two files, validated by `efficiencySchema` and `efficiencyPagesSchema` in `measure/efficiency.ts`. They hold public URLs, sizes and timings only, no response text. The site imports only the summary, so the per-page records don't ship in its JavaScript.

`site/src/data/scrape-efficiency.json`, the summary:

- `denominators`: `volumePages` (40), `qualityPages` (34), and excluded-page counts by reason.
- `tokens`, `price`: the estimate method and the price basis, with what the price `excludes`.
- `headline`: `leanestComplete` (lowest median noise among providers with at least 95% coverage), `leanestAny`, `smallestVolume` and `fastestFirstCall` (lowest OK-call p50), each with the coverage or call counts that qualify it.
- `providers[]`: `volume` (40 pages), `quality` (34 pages, with `usefulSharePages`, `okOnly` coverage and `failedPages`), `accuracy`, `modelUsage`, `latency` (`all` and `ok` p50 and p95, `errors` by class, `timeouts`) and `published` cross-check values.
- `uncertainty`: the bootstrap method, `seed` and `draws`, and two rankings, `speed` (successful first-call p50) and `padded` (median noise). Each has its exact `leaders` and every other provider's `gap` to the first leader: `estimated` with the difference, interval and `unresolved` or `detected` verdict, or `no-pairs`.
`site/src/data/scrape-efficiency-pages.json`, with the same `denominators` and `tokens`:

- `pages[]`: one record per provider and task, with `firstCall` as `ok` (sizes, token estimate, latency) or `error` (class, HTTP status, latency), and `quality` as `measured` (coverage, noise, reference size, useful-token estimate) or `excluded` (reason).

## Limits

- One run, on default settings, from one server. String ran on 2026-10-24; the other nine providers ran on 2026-10-19. Some providers strip navigation by default and others don't. Most could be configured differently.
- The 40 pages are docs and PyPI pages. Results for news, shops or app pages may differ.
- Reference text was fetched on 2026-10-20, a day after the nine original providers ran and four days before String ran. Pages that changed are left out.
- Coverage samples eight sentences per page. A provider can miss a table or code block that no probe sentence touches.
