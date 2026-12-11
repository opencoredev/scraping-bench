# scraping-bench v3: 20261125c

Every score measures each provider's default extraction (US location and cache off where the API allows), not its best configuration. Every interval is a pairwise, unadjusted 95% cluster bootstrap interval and is exploratory: gaps compare each provider with the observed leader, so leader selection and multiplicity bias apply. No ranking here is a confirmatory claim.

## Headline: raw output, no model

Raw mode is the harness calling each provider on the task's page URL itself, with no agent, and checking that the response contains all 3 live key values (src/raw's v3 rules). It is the scrape headline. Agent mode gives Claude Haiku 5.5 the provider as its only tool; its runs replay the raw call's response, so the agent rows measure the model's reading of the same output.

Raw mode scores the 59 of 59 eligible tasks whose live key raw page text can establish (the same tasks for every provider); a provider error or empty response on one of them is a miss.

Harness settings in this campaign's frozen settings matrix that differ from US location and cache off:

- browserbase follows redirects: Fetch's allowRedirects defaults to false, so a redirecting page comes back as a blank 3xx. Every other API follows redirects on its own, so v3.2 sends allowRedirects: true, the same Fetch request at the same price. It was added after 6 of 59 Browserbase raw calls in campaign 20261125 came back as unfollowed redirects, so it is a post-hoc protocol change. The two runs happen on different days, so a score change against 20261125 mixes this setting with changes in the pages themselves; it is not a controlled comparison and is not evidence that Browserbase changed.

### Raw mode, default lane (settings matrix)

| Provider | Tier | All 3 fields in the response | 95% interval, operator clusters | 95% interval, platform clusters | Gap to leader, operator clusters |
|---|---|---|---|---|---|
| browserbase | top (exploratory) | 21/59 36% | 10 to 62 | 10 to 69 | leader |

### Agent mode, default lane (settings matrix)

Score is the mean of the 3 agent runs per task; the spread columns are each run's own score. Both count a missing run as a failure, and only a provider with every run on every eligible task is ranked.

| Provider | Tier | All 3 fields right, mean of runs | 95% interval, operator clusters | 95% interval, platform clusters | Gap to leader, operator clusters |
|---|---|---|---|---|---|
| browserbase | top (exploratory) | 21/59 36% | 10 to 62 | 10 to 69 | leader |

| Provider | Runs | Each run | Lowest to highest | SD |
|---|---|---|---|---|
| browserbase | 3 | 36%, 36%, 36% | 36% to 36% | 0.0 points |

## Speed, reliability and cost

Latency and errors are the raw call's, over the eligible tasks. Raw spend is the raw calls on the eligible tasks, divided by raw solves. Run spend is every physical provider call in the eligible tasks' final windows (the raw call, agent calls to an allowed redirect target, and any unfinished call at the reservation it keeps); spend in excluded windows is left out. It is divided by agent solves (mean of runs). Unknown means the rows carry no spend record. Model cost is not included (the model runs on a subscription pool).

| Provider | Lane | Raw status | Agent status | p50 latency | p95 latency | Error rate | Raw solved | Agent solved (mean) | Raw spend | Cost per raw solve | Run spend | Cost per agent solve |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| browserbase | default | complete | complete | 663 ms | 1.5 s | 54% (32/59) | 21/59 36% | 36% | $0.236 | $0.011 | $0.236 | $0.011 |

## Answer-key drift since the freeze

Keys are fetched from each source's official API in every task window, so drift never fails a provider. 13 fields on 12 tasks of the 59 compared had moved since screening.

| Task | Field | Frozen key | Live key on run day |
|---|---|---|---|
| mastodon/infosec.exchange/117586958861059725 | display-name | nyan | nyan (Head of AI transformation at CyberCrime Ltd.) |
| appstore/1375031369 | version | 5.56.0 | 5.57 |
| appstore/6830004679 | version | 26.45.1 | 26.46.4 |
| appstore/6830004679 | seller | seokyong kim | Trappist |
| appstore/650684932 | version | 7.4.0 | 7.5.0 |
| appstore/333903271 | version | 12.42 | 12.46.1 |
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
| No-tool control at most 10% | PASS | 0/59 0% on the tasks with a valid result from both controls; 59 valid of 59 admitted |
| Correct-page control at least 95% | PASS | 58/59 98% on the tasks with a valid result from both controls; 59 valid of 59 admitted |

## Headline: all 3 fields right

59 eligible core tasks from 21 operator clusters and 10 platform clusters. Operator clusters treat each Shopify store and each Mastodon server as its own cluster; platform clusters put every Shopify store in one cluster and every Mastodon server in one cluster. Tiers and gaps are exploratory.

Answer in response: tasks where the provider's initial response to the task's page URL contains all 3 key values (the raw check, no model), over the tasks whose response can establish every field. Agents can also fetch an allowed redirect target, so this is initial-response evidence, not a bound on what the agent read; it is a diagnostic, not a score.

| Provider | Tier | All 3 fields | Answer in response | 95% interval, operator clusters | 95% interval, platform clusters | Gap to leader, operator clusters | Gap to leader, platform clusters |
|---|---|---|---|---|---|---|---|
| browserbase | top (exploratory) | 21/59 36% | 21/59 36% | 10 to 62 | 10 to 69 | leader | leader |

## Not ranked

None of these providers appears in any score, interval, gap, spread or exclusion count in this report. A provider whose run hit a billing or quota refusal is incomplete: the harness stopped calling it at the first refusal, its unfinished core disqualifies it, and its attempts stay in the rows file without counting.

| Provider | Status | Reason |
|---|---|---|
| spider | not run | balance (about 5 worst-case calls); v3.2 matrix row added, Leo is asking Spider for credits |
| scrapfly | not run | balance (36 worst-case calls); v3.2 matrix row added, Leo is asking Scrapfly for credits |
| jina | not run | balance (77 worst-case calls); v3.2 matrix row added, Leo is asking Jina for credits |
| you | not run | further calls not authorized since v2, and no v3 settings-matrix row |
| exa | not run | no account (signup blocked by a captcha) |
| tavily | not run | no account (signup blocked by a captcha) |
| brightdata | not run | no account (signup asked for a ZIP-code form) |
| perplexity | not run | no account (signup blocked by a captcha) |

## Per-field accuracy

Share of the 3 fields right per task, over the eligible core; by-kind columns are descriptive.

| Provider | Fields right | Fields in response | 95% interval, operator clusters | 95% interval, platform clusters | text | identifier | date | text-set | Stale-content failures |
|---|---|---|---|---|---|---|---|---|---|
| browserbase | 39% | 74/177 42% | 15 to 64 | 14 to 71 | 121/276 44% | 63/210 30% | 18/39 46% | 6/6 100% | 0 |

## Difficulty labels

After exclusions, with label-drift tasks left out. A label gets intervals and a ranking only if it has at least 10 tasks from at least 6 operator clusters and 3 platform stacks, with no operator above 30% of its tasks. Spread is the highest minus the lowest score over the identical provider set. Comparisons across labels are descriptive and confounded by source, even when every label passes.

| Label | Tasks | Operator clusters | Platform stacks | Largest operator | Label-drift left out | Rule |
|---|---|---|---|---|---|---|
| static | 27 | 6 | 6 | hn:ycombinator 22% | 0 | passes |
| js | 26 | 15 | 5 | github:github 23% | 0 | passes |
| protected | 6 | 1 | 1 | npm:npm 100% | 0 | counts only |

### static

| Provider | Tier | Score | 95% interval, operator clusters | 95% interval, platform clusters | Gap to label leader, operator clusters | Gap to label leader, platform clusters |
|---|---|---|---|---|---|---|
| browserbase | top (exploratory) | 19/27 70% | 33 to 100 | 33 to 100 | leader | leader |

Spread: n/a points (operator clusters n/a; platform clusters n/a), exploratory.

### js

| Provider | Tier | Score | 95% interval, operator clusters | 95% interval, platform clusters | Gap to label leader, operator clusters | Gap to label leader, platform clusters |
|---|---|---|---|---|---|---|
| browserbase | top (exploratory) | 2/26 8% | 0 to 24 | 0 to 38 | leader | leader |

Spread: n/a points (operator clusters n/a; platform clusters n/a), exploratory.

### protected, counts only

Fails the per-label rule, so scores are descriptive, with no intervals or ranking, and its difference from other labels is confounded by source.

Providers are listed alphabetically, not ranked.

| Provider | Score |
|---|---|
| browserbase | 0/6 0% |

Spread: n/a points, descriptive only.

## Exclusions

Every excluded task stays in the rows. Window exclusions are symmetric (every provider loses the task) and count against the 85% gate. Label-drift tasks stay in the headline but leave label inference. Stale-content attempts are provider failures, not exclusions.

| Category | Tasks | By source | By label |
|---|---|---|---|
| unstable | 0 | none | none |
| page-lag | 0 | none | none |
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
| no-tool | 59 | 59 | none | 0 | 0/59 0% | 0/59 0% | <= 10%: met | 0/59 0% |
| correct-page | 59 | 59 | none | 0 | 58/59 98% | 58/59 98% | >= 95%: met | 58/59 98% |

Window exclusion categories: unstable, page-lag, reference-unavailable, oracle-unavailable, window-interrupted.

## Freeze replacements

Entities the freeze drew but could not use, each replaced by the next usable entity in its stratum by the same seed, and fields the gradability rule replaced.

No entity was replaced.

No field was replaced.
