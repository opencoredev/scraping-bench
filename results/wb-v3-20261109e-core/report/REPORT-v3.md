# scraping-bench v3: 20261109e

Every score measures each provider's default extraction (US location and cache off where the API allows), not its best configuration. Every interval is a pairwise, unadjusted 95% cluster bootstrap interval and is exploratory: gaps compare each provider with the observed leader, so leader selection and multiplicity bias apply. No ranking here is a confirmatory claim.

## Gates

| Gate | Result | Detail |
|---|---|---|
| Eligible share of the frozen core at least 85% | PASS | 58/60 (97%) |
| No-tool control at most 10% | PASS | 0/60 0% on the tasks with a valid result from both controls; 60 valid of 60 admitted |
| Correct-page control at least 95% | PASS | 57/60 95% on the tasks with a valid result from both controls; 60 valid of 60 admitted |

## Headline: all 3 fields right

58 eligible core tasks from 21 operator clusters and 10 platform clusters. Operator clusters treat each Shopify store and each Mastodon server as its own cluster; platform clusters put every Shopify store in one cluster and every Mastodon server in one cluster. Tiers and gaps are exploratory.

Answer in response: tasks where the provider's first response contains all 3 key values (the raw check, no model), over the tasks whose response can establish every field. It bounds what the agent could have read; it is a diagnostic, not a score.

| Provider | Tier | All 3 fields | Answer in response | 95% interval, operator clusters | 95% interval, platform clusters | Gap to leader, operator clusters | Gap to leader, platform clusters |
|---|---|---|---|---|---|---|---|
| contextdev | top (exploratory) | 53/58 91% | 54/58 93% | 80 to 100 | 81 to 100 | leader | leader |
| string | top (exploratory) | 50/58 86% | 45/58 78% | 64 to 100 | 66 to 100 | -5 (-27 to 13), exploratory, unresolved difference | -5 (-27 to 13), exploratory, unresolved difference |
| firecrawl | top (exploratory) | 41/58 71% | 38/58 66% | 46 to 95 | 42 to 93 | -21 (-50 to 8), exploratory, unresolved difference | -21 (-55 to 6), exploratory, unresolved difference |
| tinyfish | below (exploratory) | 28/58 48% | 27/58 47% | 25 to 74 | 24 to 73 | -43 (-70 to -11), exploratory | -43 (-72 to -13), exploratory |
| linkup | below (exploratory) | 24/58 41% | 24/58 41% | 14 to 68 | 14 to 75 | -50 (-75 to -27), exploratory | -50 (-75 to -20), exploratory |

## Not ranked

None of these providers appears in any score, interval, gap, spread or exclusion count in this report. A provider whose run hit a billing or quota refusal is a billing stop: as with a native API budget stop in v2, its unfinished core disqualifies it, and its attempts stay in the rows file without counting.

| Provider | Status | Reason |
|---|---|---|
| browserbase | billing stop | HTTP 402 Payment Required from 2026-11-09T21:08:55Z on; 102 refused calls; finished 7 of the 58 eligible tasks before the stop |
| spider | not run | balance (about 5 worst-case calls) |
| scrapfly | not run | balance (0 worst-case calls) |
| jina | not run | balance |
| you | not run | further calls not authorized since v2 |

## Per-field accuracy

Share of the 3 fields right per task, over the eligible core; by-kind columns are descriptive.

| Provider | Fields right | Fields in response | 95% interval, operator clusters | 95% interval, platform clusters | text | identifier | date | text-set | Stale-content failures |
|---|---|---|---|---|---|---|---|---|---|
| contextdev | 92% | 162/174 93% | 81 to 100 | 82 to 100 | 83/90 92% | 63/68 93% | 12/14 86% | 2/2 100% | 0 |
| string | 92% | 158/174 91% | 79 to 100 | 80 to 100 | 84/90 93% | 62/68 91% | 12/14 86% | 2/2 100% | 0 |
| firecrawl | 82% | 142/174 82% | 67 to 96 | 64 to 96 | 80/90 89% | 48/68 71% | 14/14 100% | 1/2 50% | 0 |
| tinyfish | 65% | 118/174 68% | 46 to 85 | 45 to 84 | 62/90 69% | 38/68 56% | 11/14 79% | 2/2 100% | 0 |
| linkup | 56% | 108/174 62% | 36 to 76 | 36 to 81 | 59/90 66% | 31/68 46% | 6/14 43% | 2/2 100% | 0 |

## Difficulty labels

After exclusions, with label-drift tasks left out. A label gets intervals and a ranking only if it has at least 10 tasks from at least 6 operator clusters and 3 platform stacks, with no operator above 30% of its tasks. Spread is the highest minus the lowest score over the identical provider set. Comparisons across labels are descriptive and confounded by source, even when every label passes.

| Label | Tasks | Operator clusters | Platform stacks | Largest operator | Label-drift left out | Rule |
|---|---|---|---|---|---|---|
| static | 27 | 6 | 6 | hn:ycombinator 22% | 0 | passes |
| js | 26 | 15 | 5 | github:github 23% | 0 | passes |
| protected | 5 | 1 | 1 | npm:npm 100% | 0 | counts only |

### static

| Provider | Tier | Score | 95% interval, operator clusters | 95% interval, platform clusters | Gap to label leader, operator clusters | Gap to label leader, platform clusters |
|---|---|---|---|---|---|---|
| string | top (exploratory) | 27/27 100% | 100 to 100 | 100 to 100 | leader | leader |
| contextdev | top (exploratory) | 26/27 96% | 86 to 100 | 86 to 100 | -4 (-14 to 0), exploratory, unresolved difference | -4 (-14 to 0), exploratory, unresolved difference |
| firecrawl | top (exploratory) | 21/27 78% | 38 to 100 | 38 to 100 | -22 (-62 to 0), exploratory, unresolved difference | -22 (-62 to 0), exploratory, unresolved difference |
| linkup | top (exploratory) | 18/27 67% | 23 to 100 | 23 to 100 | -33 (-77 to 0), exploratory, unresolved difference | -33 (-77 to 0), exploratory, unresolved difference |
| tinyfish | below (exploratory) | 15/27 56% | 20 to 96 | 20 to 96 | -44 (-80 to -4), exploratory | -44 (-80 to -4), exploratory |

Spread: 44 points (operator clusters 12 to 83; platform clusters 12 to 83), exploratory.

### js

| Provider | Tier | Score | 95% interval, operator clusters | 95% interval, platform clusters | Gap to label leader, operator clusters | Gap to label leader, platform clusters |
|---|---|---|---|---|---|---|
| contextdev | top (exploratory) | 22/26 85% | 68 to 100 | 65 to 96 | leader | leader |
| firecrawl | top (exploratory) | 19/26 73% | 44 to 100 | 26 to 97 | -12 (-48 to 26), exploratory, unresolved difference | -12 (-70 to 28), exploratory, unresolved difference |
| string | top (exploratory) | 18/26 69% | 37 to 100 | 28 to 100 | -15 (-50 to 22), exploratory, unresolved difference | -15 (-56 to 27), exploratory, unresolved difference |
| tinyfish | top (exploratory) | 11/26 42% | 18 to 82 | 8 to 80 | -42 (-75 to 7), exploratory, unresolved difference | -42 (-83 to 6), exploratory, unresolved difference |
| linkup | below (exploratory) | 2/26 8% | 0 to 24 | 0 to 38 | -77 (-93 to -57), exploratory | -77 (-92 to -43), exploratory |

Spread: 77 points (operator clusters 65 to 96; platform clusters 56 to 97), exploratory.

### protected, counts only

Fails the per-label rule, so scores are descriptive, with no intervals or ranking, and its difference from other labels is confounded by source.

Providers are listed alphabetically, not ranked.

| Provider | Score |
|---|---|
| contextdev | 5/5 100% |
| firecrawl | 1/5 20% |
| linkup | 4/5 80% |
| string | 5/5 100% |
| tinyfish | 2/5 40% |

Spread: 80 points, descriptive only.

## Exclusions

Every excluded task stays in the rows. Window exclusions are symmetric (every provider loses the task) and count against the 85% gate. Label-drift tasks stay in the headline but leave label inference. Stale-content attempts are provider failures, not exclusions.

| Category | Tasks | By source | By label |
|---|---|---|---|
| unstable | 0 | none | none |
| page-lag | 0 | none | none |
| reference-unavailable | 0 | none | none |
| oracle-unavailable | 1 | mastodon 1 | js 1 |
| window-interrupted | 1 | npm 1 | protected 1 |
| label-drift (kept in headline) | 0 | none | none |
| stale-content (attempts, counted as failures) | 0 | none | none |

Stale-content attempts by provider: none.

## Controls

Each control has its own task windows. Admitted counts every task in the control round that decided. Scores are on the control's own valid windows, on the tasks with a valid result from both controls (what the gates use), and on the final provider-eligible subset.

| Control | Admitted | Valid | Excluded | Missing | Score on valid | Score on both valid | Gate (both valid) | Score on eligible subset |
|---|---|---|---|---|---|---|---|---|
| no-tool | 60 | 60 | none | 0 | 0/60 0% | 0/60 0% | <= 10%: met | 0/58 0% |
| correct-page | 60 | 60 | none | 0 | 57/60 95% | 57/60 95% | >= 95%: met | 56/58 97% |

Window exclusion categories: unstable, page-lag, reference-unavailable, oracle-unavailable, window-interrupted.

## Freeze replacements

Entities the freeze drew but could not use, each replaced by the next usable entity in its stratum by the same seed, and fields the gradability rule replaced.

| Set | Stratum | Drawn entity | Reason | Replaced by |
|---|---|---|---|---|
| core | mastodon/js | mastodon:syzito.xyz/117585748858468265 | field display-name fails the gradability gate and no visible, gradable replacement with a saved key is left | mastodon:mastodon.la/117586844244409252 (task mastodon/mastodon.la/117586844244409252) |

No field was replaced.
