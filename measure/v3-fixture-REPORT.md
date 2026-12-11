# scraping-bench v3: fixture (fake rows)

Every score measures each provider's default extraction (US location and cache off where the API allows), not its best configuration. Every interval is a pairwise, unadjusted 95% cluster bootstrap interval and is exploratory: gaps compare each provider with the observed leader, so leader selection and multiplicity bias apply. No ranking here is a confirmatory claim.

## Gates

| Gate | Result | Detail |
|---|---|---|
| Eligible share of the frozen core at least 85% | PASS | 29/34 (85%) |
| No-tool control at most 10% | PASS | 1/33 3% on the tasks with a valid result from both controls; 34 valid of 34 admitted |
| Correct-page control at least 95% | PASS | 32/33 97% on the tasks with a valid result from both controls; 33 valid of 34 admitted; tasks without both valid results leave the core |

## Headline: all 3 fields right

29 eligible core tasks from 17 operator clusters and 10 platform clusters. Operator clusters treat each Shopify store and each Mastodon server as its own cluster; platform clusters put every Shopify store in one cluster and every Mastodon server in one cluster. Tiers and gaps are exploratory.

Answer in response: tasks where the provider's initial response to the task's page URL contains all 3 key values (the raw check, no model), over the tasks whose response can establish every field. Agents can also fetch an allowed redirect target, so this is initial-response evidence, not a bound on what the agent read; it is a diagnostic, not a score.

| Provider | Tier | All 3 fields | Answer in response | 95% interval, operator clusters | 95% interval, platform clusters | Gap to leader, operator clusters | Gap to leader, platform clusters |
|---|---|---|---|---|---|---|---|
| alpha | top (exploratory) | 26/29 90% | 28/29 97% | 75 to 100 | 77 to 100 | leader | leader |
| gamma | top (exploratory) | 22/29 76% | 26/29 90% | 54 to 92 | 58 to 92 | -14 (-33 to 4), exploratory, unresolved difference | -14 (-27 to 0), exploratory, unresolved difference |
| beta | top (exploratory) | 21/29 72% | 26/29 90% | 50 to 89 | 52 to 88 | -17 (-36 to 0), exploratory, unresolved difference | -17 (-29 to -7), exploratory |
| delta | below (exploratory) | 9/29 31% | 18/29 62% | 8 to 50 | 8 to 56 | -59 (-79 to -41), exploratory | -59 (-78 to -36), exploratory |

Outside the identical provider set (did not run the full eligible core), not ranked: epsilon (15 of 29).

## Per-field accuracy

Share of the 3 fields right per task, over the eligible core; by-kind columns are descriptive.

| Provider | Fields right | Fields in response | 95% interval, operator clusters | 95% interval, platform clusters | text | identifier | date | text-set | Stale-content failures |
|---|---|---|---|---|---|---|---|---|---|
| alpha | 97% | 86/87 99% | 92 to 100 | 92 to 100 | 44/44 100% | 28/31 90% | 8/8 100% | 4/4 100% | 0 |
| gamma | 89% | 84/87 97% | 72 to 98 | 71 to 99 | 39/44 89% | 26/31 84% | 8/8 100% | 4/4 100% | 0 |
| beta | 86% | 83/87 95% | 73 to 95 | 74 to 95 | 41/44 93% | 24/31 77% | 6/8 75% | 4/4 100% | 1 |
| delta | 69% | 70/87 80% | 53 to 80 | 53 to 82 | 32/44 73% | 20/31 65% | 4/8 50% | 4/4 100% | 1 |

## Difficulty labels

After exclusions, with label-drift tasks left out. A label gets intervals and a ranking only if it has at least 10 tasks from at least 6 operator clusters and 3 platform stacks, with no operator above 30% of its tasks. Spread is the highest minus the lowest score over the identical provider set. Comparisons across labels are descriptive and confounded by source, even when every label passes.

| Label | Tasks | Operator clusters | Platform stacks | Largest operator | Label-drift left out | Rule |
|---|---|---|---|---|---|---|
| static | 15 | 6 | 5 | appstore:apple 27% | 0 | passes |
| js | 11 | 10 | 5 | bluesky:bluesky 18% | 1 | passes |
| protected | 2 | 1 | 1 | npm:npm 100% | 0 | counts only |

### static

| Provider | Tier | Score | 95% interval, operator clusters | 95% interval, platform clusters | Gap to label leader, operator clusters | Gap to label leader, platform clusters |
|---|---|---|---|---|---|---|
| alpha | top (exploratory) | 15/15 100% | 100 to 100 | 100 to 100 | leader | leader |
| beta | top (exploratory) | 15/15 100% | 100 to 100 | 100 to 100 | 0 (0 to 0), exploratory, unresolved difference | 0 (0 to 0), exploratory, unresolved difference |
| gamma | top (exploratory) | 14/15 93% | 73 to 100 | 75 to 100 | -7 (-27 to 0), exploratory, unresolved difference | -7 (-25 to 0), exploratory, unresolved difference |
| delta | below (exploratory) | 9/15 60% | 36 to 79 | 33 to 81 | -40 (-64 to -21), exploratory | -40 (-67 to -19), exploratory |

Spread: 40 points (operator clusters 21 to 64; platform clusters 19 to 67), exploratory.

### js

| Provider | Tier | Score | 95% interval, operator clusters | 95% interval, platform clusters | Gap to label leader, operator clusters | Gap to label leader, platform clusters |
|---|---|---|---|---|---|---|
| alpha | top (exploratory) | 9/11 82% | 55 to 100 | 56 to 100 | leader | leader |
| gamma | top (exploratory) | 8/11 73% | 50 to 100 | 60 to 100 | -9 (-45 to 30), exploratory, unresolved difference | -9 (-31 to 33), exploratory, unresolved difference |
| beta | top (exploratory) | 5/11 45% | 18 to 73 | 17 to 56 | -36 (-70 to 0), exploratory, unresolved difference | -36 (-67 to -20), exploratory |
| delta | below (exploratory) | 0/11 0% | 0 to 0 | 0 to 0 | -82 (-100 to -55), exploratory | -82 (-100 to -56), exploratory |

Spread: 82 points (operator clusters 70 to 100; platform clusters 70 to 100), exploratory.

### protected, counts only

Fails the per-label rule, so scores are descriptive, with no intervals or ranking, and its difference from other labels is confounded by source.

Providers are listed alphabetically, not ranked.

| Provider | Score |
|---|---|
| alpha | 1/2 50% |
| beta | 0/2 0% |
| delta | 0/2 0% |
| gamma | 0/2 0% |

Spread: 50 points, descriptive only.

## Exclusions

Every excluded task stays in the rows. Window exclusions are symmetric (every provider loses the task) and count against the 85% gate. Label-drift tasks stay in the headline but leave label inference. Stale-content attempts are provider failures, not exclusions.

| Category | Tasks | By source | By label |
|---|---|---|---|
| unstable | 1 | crates 1 | js 1 |
| page-lag | 1 | steam 1 | static 1 |
| reference-unavailable | 1 | npm 1 | protected 1 |
| oracle-unavailable | 1 | hn 1 | static 1 |
| window-interrupted | 1 | mastodon 1 | js 1 |
| label-drift (kept in headline) | 1 | github 1 | js 1 |
| stale-content (attempts, counted as failures) | 2 | appstore 1, crates 1 | js 1, static 1 |

Stale-content attempts by provider: beta 1, delta 1.

## Controls

Each control has its own task windows. Admitted counts every task in the control round that decided. Scores are on the control's own valid windows, on the tasks with a valid result from both controls (what the gates use), and on the final provider-eligible subset.

| Control | Admitted | Valid | Excluded | Missing | Score on valid | Score on both valid | Gate (both valid) | Score on eligible subset |
|---|---|---|---|---|---|---|---|---|
| no-tool | 34 | 34 | none | 0 | 1/34 3% | 1/33 3% | <= 10%: met | 1/29 3% |
| correct-page | 34 | 33 | page-lag 1 | 0 | 32/33 97% | 32/33 97% | >= 95%: met | 27/28 96% |

Window exclusion categories: unstable, page-lag, reference-unavailable, oracle-unavailable, window-interrupted.

## Freeze replacements

Entities the freeze drew but could not use, each replaced by the next usable entity in its stratum by the same seed, and fields the gradability rule replaced.

| Set | Stratum | Drawn entity | Reason | Replaced by |
|---|---|---|---|---|
| core | mastodon/js | mastodon:example.social/1 | field display-name fails the gradability gate and no visible, gradable replacement with a saved key is left | mastodon:hachyderm.io/1 (task v3-mastodon-m2) |

No field was replaced.
