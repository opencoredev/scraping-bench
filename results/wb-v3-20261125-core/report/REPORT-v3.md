# scraping-bench v3: 20261125

Scores on the default lane measure each provider's default extraction (US location and cache off where the API allows); the recommended lane adds each provider's own documented settings. Every interval is a pairwise, unadjusted 95% cluster bootstrap interval and is exploratory: gaps compare each provider with the observed leader, so leader selection and multiplicity bias apply. No ranking here is a confirmatory claim.

## Headline: raw output, no model

Raw mode is the harness calling each provider on the task's page URL itself, with no agent, and checking that the response contains all 3 live key values (src/raw's v3 rules). It is the scrape headline. Agent mode gives Claude Haiku 5.5 the provider as its only tool; its runs replay the raw call's response, so the agent rows measure the model's reading of the same output.

Raw mode scores the 59 of 59 eligible tasks whose live key raw page text can establish (the same tasks for every provider); a provider error or empty response on one of them is a miss.

The recommended-lane settings were chosen after earlier campaigns ran on tasks this core shares (54 with 20261109e); String's executeJS, for one, was picked after two JS pages failed there. On those tasks the recommended lane is a post-hoc rerun, not a held-out comparison.

### Raw mode, default lane (settings matrix)

| Provider | Tier | All 3 fields in the response | 95% interval, operator clusters | 95% interval, platform clusters | Gap to leader, operator clusters |
|---|---|---|---|---|---|
| contextdev | top (exploratory) | 59/59 100% | 100 to 100 | 100 to 100 | leader |
| string | below (exploratory) | 46/59 78% | 56 to 95 | 56 to 100 | -22 (-44 to -5), exploratory |
| firecrawl | below (exploratory) | 37/59 63% | 39 to 88 | 34 to 87 | -37 (-61 to -12), exploratory |
| tinyfish | below (exploratory) | 28/59 47% | 25 to 73 | 24 to 72 | -53 (-75 to -27), exploratory |
| linkup | below (exploratory) | 22/59 37% | 12 to 63 | 12 to 70 | -63 (-88 to -37), exploratory |
| browserbase | below (exploratory) | 18/59 31% | 6 to 55 | 7 to 60 | -69 (-94 to -45), exploratory |

### Raw mode, recommended lane (each provider's documented config)

| Provider | Tier | All 3 fields in the response | 95% interval, operator clusters | 95% interval, platform clusters | Gap to leader, operator clusters |
|---|---|---|---|---|---|
| string | top (exploratory) | 59/59 100% | 100 to 100 | 100 to 100 | leader |
| contextdev | top (exploratory) | 55/59 93% | 79 to 100 | 79 to 100 | -7 (-21 to 0), exploratory, unresolved difference |
| linkup | below (exploratory) | 20/59 34% | 8 to 61 | 8 to 67 | -66 (-92 to -39), exploratory |

### Agent mode, default lane (settings matrix)

Score is the mean of the 3 agent runs per task; the spread columns are each run's own score. Both count a missing run as a failure, and only a provider with every run on every eligible task is ranked.

| Provider | Tier | All 3 fields right, mean of runs | 95% interval, operator clusters | 95% interval, platform clusters | Gap to leader, operator clusters |
|---|---|---|---|---|---|
| contextdev | top (exploratory) | 58.7/59 99% | 98 to 100 | 98 to 100 | leader |
| string | top (exploratory) | 51/59 86% | 65 to 100 | 66 to 100 | -13 (-35 to 0), exploratory, unresolved difference |
| firecrawl | below (exploratory) | 41/59 69% | 46 to 92 | 43 to 91 | -30 (-53 to -8), exploratory |
| tinyfish | below (exploratory) | 25.7/59 44% | 22 to 67 | 21 to 66 | -56 (-77 to -32), exploratory |
| linkup | below (exploratory) | 22/59 37% | 12 to 63 | 12 to 70 | -62 (-87 to -37), exploratory |
| browserbase | below (exploratory) | 21/59 36% | 12 to 59 | 12 to 64 | -64 (-88 to -41), exploratory |

| Provider | Runs | Each run | Lowest to highest | SD |
|---|---|---|---|---|
| contextdev | 3 | 100%, 100%, 98% | 98% to 100% | 1.0 points |
| string | 3 | 86%, 86%, 86% | 86% to 86% | 0.0 points |
| firecrawl | 3 | 69%, 69%, 69% | 69% to 69% | 0.0 points |
| tinyfish | 3 | 44%, 42%, 44% | 42% to 44% | 1.0 points |
| linkup | 3 | 37%, 37%, 37% | 37% to 37% | 0.0 points |
| browserbase | 3 | 37%, 34%, 36% | 34% to 37% | 1.7 points |

### Agent mode, recommended lane (each provider's documented config)

Score is the mean of the 3 agent runs per task; the spread columns are each run's own score. Both count a missing run as a failure, and only a provider with every run on every eligible task is ranked.

| Provider | Tier | All 3 fields right, mean of runs | 95% interval, operator clusters | 95% interval, platform clusters | Gap to leader, operator clusters |
|---|---|---|---|---|---|
| string | top (exploratory) | 59/59 100% | 100 to 100 | 100 to 100 | leader |
| contextdev | top (exploratory) | 54.3/59 92% | 78 to 100 | 77 to 100 | -8 (-22 to 0), exploratory, unresolved difference |
| linkup | below (exploratory) | 20/59 34% | 8 to 61 | 8 to 67 | -66 (-92 to -39), exploratory |

| Provider | Runs | Each run | Lowest to highest | SD |
|---|---|---|---|---|
| string | 3 | 100%, 100%, 100% | 100% to 100% | 0.0 points |
| contextdev | 3 | 93%, 92%, 92% | 92% to 93% | 1.0 points |
| linkup | 3 | 34%, 34%, 34% | 34% to 34% | 0.0 points |

## Speed, reliability and cost

Latency and errors are the raw call's, over the eligible tasks. Raw spend is the raw calls on the eligible tasks, divided by raw solves. Run spend is every physical provider call in the eligible tasks' final windows (the raw call, agent calls to an allowed redirect target, and any unfinished call at the reservation it keeps); spend in excluded windows is left out. It is divided by agent solves (mean of runs). Unknown means the rows carry no spend record. Model cost is not included (the model runs on a subscription pool).

| Provider | Lane | Raw status | Agent status | p50 latency | p95 latency | Error rate | Raw solved | Agent solved (mean) | Raw spend | Cost per raw solve | Run spend | Cost per agent solve |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| browserbase | default | complete | complete | 651 ms | 1.2 s | 59% (35/59) | 18/59 31% | 36% | $0.236 | $0.013 | $0.252 | $0.012 |
| contextdev | default | complete | complete | 2.6 s | 6.6 s | 0% (0/59) | 59/59 100% | 99% | $0.130 | $0.0022 | $0.130 | $0.0022 |
| contextdev | recommended | complete | complete | 2.5 s | 6.4 s | 0% (0/59) | 55/59 93% | 92% | $0.130 | $0.0024 | $0.130 | $0.0024 |
| firecrawl | default | complete | complete | 2.6 s | 4.8 s | 2% (1/59) | 37/59 63% | 69% | $0.315 | $0.0085 | $0.315 | $0.0077 |
| linkup | default | complete | complete | 741 ms | 5.9 s | 15% (9/59) | 22/59 37% | 37% | $0.095 | $0.0043 | $0.095 | $0.0043 |
| linkup | recommended | complete | complete | 1.4 s | 20.4 s | 19% (11/59) | 20/59 34% | 34% | $0.295 | $0.015 | $0.295 | $0.015 |
| string | default | complete | complete | 570 ms | 1.8 s | 0% (0/59) | 46/59 78% | 86% | $0.040 | $0.0009 | $0.040 | $0.0008 |
| string | recommended | complete | complete | 2.5 s | 11.1 s | 0% (0/59) | 59/59 100% | 100% | $0.116 | $0.0020 | $0.116 | $0.0020 |
| tinyfish | default | complete | complete | 2.9 s | 14.1 s | 8% (5/59) | 28/59 47% | 44% | $0.0000 | $0.0000 | $0.0000 | $0.0000 |

## Answer-key drift since the freeze

Keys are fetched from each source's official API in every task window, so drift never fails a provider. 13 fields on 12 tasks of the 59 compared had moved since screening.

| Task | Field | Frozen key | Live key on run day |
|---|---|---|---|
| mastodon/infosec.exchange/117586958861059725 | display-name | nyan | nyan (Head of AI transformation at CyberCrime Ltd.) |
| appstore/1375031369 | version | 5.56.0 | 5.57 |
| appstore/6830004679 | version | 26.45.1 | 26.46.4 |
| appstore/6830004679 | seller | seokyong kim | Trappist |
| appstore/650684932 | version | 7.4.0 | 7.5.0 |
| appstore/333903271 | version | 12.42 | 12.46 |
| github/team-spotube/spotube | release | v6.0.0-beta.0 | v6.0.0 |
| github/huginn/huginn | release | v2026.11.09 | v2026.11.19 |
| github/ocrmypdf/OCRmyPDF | release | v17.14.0 | v17.14.2 |
| github/chartjs/Chart.js | release | v4.6.1 | v4.6.2 |
| crates/nix | version | 0.31.3 | 0.32.0 |
| npm/typescript-eslint | version | 8.72.1 | 8.74.0 |
| npm/inquirer | version | 14.2.5 | 14.3.1 |


## Gates

| Gate | Result | Detail |
|---|---|---|
| Eligible share of the frozen core at least 85% | PASS | 59/59 (100%) |
| No-tool control at most 10% | PASS | 2/59 3% on the tasks with a valid result from both controls; 59 valid of 60 admitted; tasks without both valid results leave the core |
| Correct-page control at least 95% | PASS | 58/59 98% on the tasks with a valid result from both controls; 59 valid of 60 admitted; tasks without both valid results leave the core |

## Headline: all 3 fields right

59 eligible core tasks from 21 operator clusters and 10 platform clusters. Operator clusters treat each Shopify store and each Mastodon server as its own cluster; platform clusters put every Shopify store in one cluster and every Mastodon server in one cluster. Tiers and gaps are exploratory.

Answer in response: tasks where the provider's initial response to the task's page URL contains all 3 key values (the raw check, no model), over the tasks whose response can establish every field. Agents can also fetch an allowed redirect target, so this is initial-response evidence, not a bound on what the agent read; it is a diagnostic, not a score.

| Provider | Tier | All 3 fields | Answer in response | 95% interval, operator clusters | 95% interval, platform clusters | Gap to leader, operator clusters | Gap to leader, platform clusters |
|---|---|---|---|---|---|---|---|
| contextdev | top (exploratory) | 58.7/59 99% | 59/59 100% | 98 to 100 | 98 to 100 | leader | leader |
| string | top (exploratory) | 51/59 86% | 46/59 78% | 65 to 100 | 66 to 100 | -13 (-35 to 0), exploratory, unresolved difference | -13 (-33 to 0), exploratory, unresolved difference |
| firecrawl | below (exploratory) | 41/59 69% | 37/59 63% | 46 to 92 | 43 to 91 | -30 (-53 to -8), exploratory | -30 (-57 to -8), exploratory |
| tinyfish | below (exploratory) | 25.7/59 44% | 28/59 47% | 22 to 67 | 21 to 66 | -56 (-77 to -32), exploratory | -56 (-79 to -33), exploratory |
| linkup | below (exploratory) | 22/59 37% | 22/59 37% | 12 to 63 | 12 to 70 | -62 (-87 to -37), exploratory | -62 (-87 to -30), exploratory |
| browserbase | below (exploratory) | 21/59 36% | 18/59 31% | 12 to 59 | 12 to 64 | -64 (-88 to -41), exploratory | -64 (-87 to -36), exploratory |

## Not ranked

None of these providers appears in any score, interval, gap, spread or exclusion count in this report. A provider whose run hit a billing or quota refusal is incomplete: the harness stopped calling it at the first refusal, its unfinished core disqualifies it, and its attempts stay in the rows file without counting.

| Provider | Status | Reason |
|---|---|---|
| spider | not run | balance (about 5 worst-case calls) and no v3 settings-matrix row |
| scrapfly | not run | balance (36 worst-case calls) and no v3 settings-matrix row |
| jina | not run | balance (77 worst-case calls) and no v3 settings-matrix row |
| you | not run | further calls not authorized since v2, and no v3 settings-matrix row |
| exa | not run | no account (signup blocked by a captcha) |
| tavily | not run | no account (signup blocked by a captcha) |
| brightdata | not run | no account (signup asked for a ZIP-code form) |
| perplexity | not run | no account (signup blocked by a captcha) |

## Per-field accuracy

Share of the 3 fields right per task, over the eligible core; by-kind columns are descriptive.

| Provider | Fields right | Fields in response | 95% interval, operator clusters | 95% interval, platform clusters | text | identifier | date | text-set | Stale-content failures |
|---|---|---|---|---|---|---|---|---|---|
| contextdev | 100% | 177/177 100% | 99 to 100 | 99 to 100 | 275/276 100% | 210/210 100% | 39/39 100% | 6/6 100% | 0 |
| string | 92% | 161/177 91% | 78 to 100 | 79 to 100 | 255/276 92% | 192/210 91% | 33/39 85% | 6/6 100% | 0 |
| firecrawl | 83% | 145/177 82% | 70 to 96 | 69 to 95 | 249/276 90% | 152/210 72% | 36/39 92% | 6/6 100% | 0 |
| tinyfish | 62% | 119/177 67% | 44 to 80 | 44 to 79 | 180/276 65% | 115/210 55% | 33/39 85% | 3/6 50% | 1 |
| linkup | 55% | 103/177 58% | 36 to 74 | 37 to 78 | 177/276 64% | 93/210 44% | 18/39 46% | 6/6 100% | 0 |
| browserbase | 40% | 65/177 37% | 16 to 62 | 17 to 67 | 128/276 46% | 66/210 31% | 16/39 41% | 3/6 50% | 0 |

## Difficulty labels

After exclusions, with label-drift tasks left out. A label gets intervals and a ranking only if it has at least 10 tasks from at least 6 operator clusters and 3 platform stacks, with no operator above 30% of its tasks. Spread is the highest minus the lowest score over the identical provider set. Comparisons across labels are descriptive and confounded by source, even when every label passes.

| Label | Tasks | Operator clusters | Platform stacks | Largest operator | Label-drift left out | Rule |
|---|---|---|---|---|---|---|
| static | 27 | 6 | 6 | hn:ycombinator 22% | 0 | passes |
| js | 25 | 14 | 5 | github:github 24% | 1 | passes |
| protected | 6 | 1 | 1 | npm:npm 100% | 0 | counts only |

### static

| Provider | Tier | Score | 95% interval, operator clusters | 95% interval, platform clusters | Gap to label leader, operator clusters | Gap to label leader, platform clusters |
|---|---|---|---|---|---|---|
| contextdev | top (exploratory) | 27/27 100% | 100 to 100 | 100 to 100 | leader | leader |
| string | top (exploratory) | 27/27 100% | 100 to 100 | 100 to 100 | 0 (0 to 0), exploratory, unresolved difference | 0 (0 to 0), exploratory, unresolved difference |
| firecrawl | top (exploratory) | 20.7/27 77% | 36 to 100 | 36 to 100 | -23 (-64 to 0), exploratory, unresolved difference | -23 (-64 to 0), exploratory, unresolved difference |
| browserbase | below (exploratory) | 20/27 74% | 48 to 92 | 48 to 92 | -26 (-52 to -8), exploratory | -26 (-52 to -8), exploratory |
| linkup | top (exploratory) | 18/27 67% | 23 to 100 | 23 to 100 | -33 (-77 to 0), exploratory, unresolved difference | -33 (-77 to 0), exploratory, unresolved difference |
| tinyfish | below (exploratory) | 14/27 52% | 19 to 90 | 19 to 90 | -48 (-81 to -10), exploratory | -48 (-81 to -10), exploratory |

Spread: 48 points (operator clusters 23 to 83; platform clusters 23 to 83), exploratory.

### js

| Provider | Tier | Score | 95% interval, operator clusters | 95% interval, platform clusters | Gap to label leader, operator clusters | Gap to label leader, platform clusters |
|---|---|---|---|---|---|---|
| contextdev | top (exploratory) | 24.7/25 99% | 95 to 100 | 97 to 100 | leader | leader |
| firecrawl | top (exploratory) | 17.3/25 69% | 42 to 100 | 24 to 94 | -29 (-58 to 0), exploratory, unresolved difference | -29 (-76 to -4), exploratory |
| string | top (exploratory) | 17/25 68% | 34 to 100 | 25 to 100 | -31 (-65 to 1), exploratory, unresolved difference | -31 (-75 to 0), exploratory, unresolved difference |
| tinyfish | below (exploratory) | 9.7/25 39% | 15 to 79 | 4 to 76 | -60 (-85 to -19), exploratory | -60 (-96 to -22), exploratory |
| linkup | below (exploratory) | 1/25 4% | 0 to 16 | 0 to 23 | -95 (-100 to -82), exploratory | -95 (-100 to -77), exploratory |
| browserbase | below (exploratory) | 0/25 0% | 0 to 0 | 0 to 0 | -99 (-100 to -95), exploratory | -99 (-100 to -97), exploratory |

Spread: 99 points (operator clusters 95 to 100; platform clusters 97 to 100), exploratory.

### protected, counts only

Fails the per-label rule, so scores are descriptive, with no intervals or ranking, and its difference from other labels is confounded by source.

Providers are listed alphabetically, not ranked.

| Provider | Score |
|---|---|
| browserbase | 0/6 0% |
| contextdev | 6/6 100% |
| firecrawl | 2/6 33% |
| linkup | 2/6 33% |
| string | 6/6 100% |
| tinyfish | 2/6 33% |

Spread: 100 points, descriptive only.

## Exclusions

Every excluded task stays in the rows. Window exclusions are symmetric (every provider loses the task) and count against the 85% gate. Label-drift tasks stay in the headline but leave label inference. Stale-content attempts are provider failures, not exclusions.

| Category | Tasks | By source | By label |
|---|---|---|---|
| unstable | 0 | none | none |
| page-lag | 0 | none | none |
| reference-unavailable | 0 | none | none |
| oracle-unavailable | 0 | none | none |
| window-interrupted | 0 | none | none |
| label-drift (kept in headline) | 1 | shopify 1 | js 1 |
| stale-content (attempts, counted as failures) | 1 | mastodon 1 | js 1 |

Stale-content attempts by provider: tinyfish 1.

## Controls

Each control has its own task windows. Admitted counts every task in the control round that decided. Scores are on the control's own valid windows, on the tasks with a valid result from both controls (what the gates use), and on the final provider-eligible subset.

| Control | Admitted | Valid | Excluded | Missing | Score on valid | Score on both valid | Gate (both valid) | Score on eligible subset |
|---|---|---|---|---|---|---|---|---|
| no-tool | 60 | 59 | oracle-unavailable 1 | 0 | 2/59 3% | 2/59 3% | <= 10%: met | 2/59 3% |
| correct-page | 60 | 59 | oracle-unavailable 1 | 0 | 58/59 98% | 58/59 98% | >= 95%: met | 58/59 98% |

Window exclusion categories: unstable, page-lag, reference-unavailable, oracle-unavailable, window-interrupted.

## Freeze replacements

Entities the freeze drew but could not use, each replaced by the next usable entity in its stratum by the same seed, and fields the gradability rule replaced.

| Set | Stratum | Drawn entity | Reason | Replaced by |
|---|---|---|---|---|
| core | mastodon/js | mastodon:syzito.xyz/117585748858468265 | field display-name fails the gradability gate and no visible, gradable replacement with a saved key is left | mastodon:mastodon.la/117586844244409252 (task mastodon/mastodon.la/117586844244409252) |

No field was replaced.
