# scraping-bench v3: 20261109c

Every score measures each provider's default extraction (US location and cache off where the API allows), not its best configuration. Every interval is a pairwise, unadjusted 95% cluster bootstrap interval and is exploratory: gaps compare each provider with the observed leader, so leader selection and multiplicity bias apply. No ranking here is a confirmatory claim.

## Gates

| Gate | Result | Detail |
|---|---|---|
| Eligible share of the frozen core at least 85% | PASS | 19/20 (95%) |
| No-tool control at most 10% | FAIL | 0/0 n/a on the tasks with a valid result from both controls; 0 valid of 0 admitted |
| Correct-page control at least 95% | FAIL | 0/0 n/a on the tasks with a valid result from both controls; 0 valid of 0 admitted |

## Headline: all 3 fields right

19 eligible core tasks from 12 operator clusters and 10 platform clusters. Operator clusters treat each Shopify store and each Mastodon server as its own cluster; platform clusters put every Shopify store in one cluster and every Mastodon server in one cluster. Tiers and gaps are exploratory.

Answer in response: tasks where the provider's first response contains all 3 key values (the raw check, no model), over the tasks whose response can establish every field. It bounds what the agent could have read; it is a diagnostic, not a score.

| Provider | Tier | All 3 fields | Answer in response | 95% interval, operator clusters | 95% interval, platform clusters | Gap to leader, operator clusters | Gap to leader, platform clusters |
|---|---|---|---|---|---|---|---|
| contextdev | top (exploratory) | 16/19 84% | 13/19 68% | 67 to 100 | 68 to 100 | leader | leader |
| string | top (exploratory) | 14/19 74% | 11/19 58% | 45 to 100 | 45 to 100 | -11 (-40 to 17), exploratory, unresolved difference | -11 (-40 to 17), exploratory, unresolved difference |
| firecrawl | top (exploratory) | 10/19 53% | 10/19 53% | 25 to 80 | 26 to 79 | -32 (-67 to 5), exploratory, unresolved difference | -32 (-68 to 5), exploratory, unresolved difference |
| linkup | below (exploratory) | 8/19 42% | 7/19 37% | 14 to 72 | 15 to 72 | -42 (-74 to -10), exploratory | -42 (-75 to -6), exploratory |
| browserbase | below (exploratory) | 6/19 32% | 7/19 37% | 0 to 60 | 0 to 63 | -53 (-84 to -20), exploratory | -53 (-84 to -20), exploratory |
| tinyfish | below (exploratory) | 5/19 26% | 8/19 42% | 5 to 52 | 5 to 50 | -58 (-84 to -30), exploratory | -58 (-85 to -26), exploratory |

## Per-field accuracy

Share of the 3 fields right per task, over the eligible core; by-kind columns are descriptive.

| Provider | Fields right | Fields in response | 95% interval, operator clusters | 95% interval, platform clusters | text | identifier | date | text-set | Stale-content failures |
|---|---|---|---|---|---|---|---|---|---|
| contextdev | 89% | 45/57 79% | 77 to 100 | 77 to 100 | 26/30 87% | 20/22 91% | 4/4 100% | 1/1 100% | 0 |
| string | 88% | 48/57 84% | 75 to 100 | 75 to 100 | 26/30 87% | 20/22 91% | 3/4 75% | 1/1 100% | 0 |
| firecrawl | 74% | 45/57 79% | 57 to 90 | 58 to 89 | 25/30 83% | 13/22 59% | 3/4 75% | 1/1 100% | 0 |
| linkup | 54% | 35/57 61% | 30 to 78 | 30 to 80 | 18/30 60% | 10/22 45% | 2/4 50% | 1/1 100% | 0 |
| browserbase | 40% | 23/57 40% | 13 to 67 | 14 to 68 | 15/30 50% | 6/22 27% | 2/4 50% | 0/1 0% | 0 |
| tinyfish | 51% | 34/57 60% | 32 to 69 | 32 to 70 | 19/30 63% | 7/22 32% | 2/4 50% | 1/1 100% | 0 |

## Difficulty labels

After exclusions, with label-drift tasks left out. A label gets intervals and a ranking only if it has at least 10 tasks from at least 6 operator clusters and 3 platform stacks, with no operator above 30% of its tasks. Spread is the highest minus the lowest score over the identical provider set. Comparisons across labels are descriptive and confounded by source, even when every label passes.

| Label | Tasks | Operator clusters | Platform stacks | Largest operator | Label-drift left out | Rule |
|---|---|---|---|---|---|---|
| static | 9 | 6 | 5 | hn:ycombinator 22% | 0 | counts only |
| js | 8 | 5 | 4 | bluesky:bluesky 25% | 0 | counts only |
| protected | 2 | 1 | 1 | npm:npm 100% | 0 | counts only |

### static, counts only

Fails the per-label rule, so scores are descriptive, with no intervals or ranking, and its difference from other labels is confounded by source.

Providers are listed alphabetically, not ranked.

| Provider | Score |
|---|---|
| browserbase | 6/9 67% |
| contextdev | 7/9 78% |
| firecrawl | 6/9 67% |
| linkup | 6/9 67% |
| string | 9/9 100% |
| tinyfish | 5/9 56% |

Spread: 44 points, descriptive only.

### js, counts only

Fails the per-label rule, so scores are descriptive, with no intervals or ranking, and its difference from other labels is confounded by source.

Providers are listed alphabetically, not ranked.

| Provider | Score |
|---|---|
| browserbase | 0/8 0% |
| contextdev | 7/8 88% |
| firecrawl | 4/8 50% |
| linkup | 0/8 0% |
| string | 3/8 38% |
| tinyfish | 0/8 0% |

Spread: 88 points, descriptive only.

### protected, counts only

Fails the per-label rule, so scores are descriptive, with no intervals or ranking, and its difference from other labels is confounded by source.

Providers are listed alphabetically, not ranked.

| Provider | Score |
|---|---|
| browserbase | 0/2 0% |
| contextdev | 2/2 100% |
| firecrawl | 0/2 0% |
| linkup | 2/2 100% |
| string | 2/2 100% |
| tinyfish | 0/2 0% |

Spread: 100 points, descriptive only.

## Exclusions

Every excluded task stays in the rows. Window exclusions are symmetric (every provider loses the task) and count against the 85% gate. Label-drift tasks stay in the headline but leave label inference. Stale-content attempts are provider failures, not exclusions.

| Category | Tasks | By source | By label |
|---|---|---|---|
| unstable | 0 | none | none |
| page-lag | 1 | appstore 1 | static 1 |
| reference-unavailable | 0 | none | none |
| oracle-unavailable | 0 | none | none |
| window-interrupted | 0 | none | none |
| label-drift (kept in headline) | 0 | none | none |
| stale-content (attempts, counted as failures) | 0 | none | none |

Stale-content attempts by provider: none.

## Controls

Each control has its own task windows. Admitted counts every task in the control round that decided. Scores are on the control's own valid windows, on the tasks with a valid result from both controls (what the gates use), and on the final provider-eligible subset.

| Control | Admitted | Valid | Excluded | Missing | Score on valid | Score on both valid | Gate (both valid) | Score on eligible subset |
|---|---|---|---|---|---|---|---|---|
| no-tool | 0 | 0 | none | 0 | 0/0 n/a | 0/0 n/a | <= 10%: not met | 0/0 n/a |
| correct-page | 0 | 0 | none | 0 | 0/0 n/a | 0/0 n/a | >= 95%: not met | 0/0 n/a |

Window exclusion categories: unstable, page-lag, reference-unavailable, oracle-unavailable, window-interrupted.

## Freeze replacements

Entities the freeze drew but could not use, each replaced by the next usable entity in its stratum by the same seed, and fields the gradability rule replaced.

No entity was replaced.

No field was replaced.
