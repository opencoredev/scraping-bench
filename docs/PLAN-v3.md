# Plan: scraping-bench v3

Repo: /home/leo/.t3/worktrees/web-bench/t3-3893e4c8 (read README.md, docs/MEASURE-v2.md, docs/TASKS.md, results/campaign-v2/budget-worksheet.md, results/campaign-v2/core-scrape.json for the current state).

## Status, 2026-11-09

Leo chose v3 (a new campaign, not a side track) and approved the plan. No Linear issue, at Leo's instruction.

Phase 0 and the phase 1a checkpoint are done. No provider was called except the read-only balance probes (one Context.dev credit).

- Base: v3 builds on the unmerged v2.1 branch (`v2.1-methodology-and-hydration`, live campaign of 2026-10-30), which already has the live driver (`src/expansion/live.ts`), tuned-lane settings (`src/adapters/lanes.ts`), registry-aware version checks and a browser-validated client-rendered track. Phase 2 merges it into the v3 branch first.
- Physical calls: 2 per task, not 3. The URL allowlist means the response check always reuses the agent's first call.
- Providers: Firecrawl, Context.dev, Linkup, TinyFish, Browserbase and String can fund v3. Spider (1,133 credits against a 200-credit worst case), Scrapfly (41 credits) and Jina (signed allowance) can't, and You.com stays off. See `results/campaign-v3/budget-worksheet.md`.
- Checkpoint (`results/campaign-v3/feasibility.json`, 14 candidates per source, seed `v3-feasibility-20261109`, Shopify screened separately): fields count only when a visible element's complete text equals the key or one of its preregistered display forms, with hidden descendants excluded and every document request checked against robots.txt before it is sent. `js` was observed on 48 pages from 16 operators and is projected at 34.9 tasks, 17.9 operators and 4 stacks (crates.io, GitHub, Bluesky, Mastodon), largest operator 23%, so it passes the per-label rule and the full track goes ahead, not the narrowed one. `protected` comes only from npm (3 of 14 pages, 1 operator), so it is reported with counts only. `static` has plenty (App Store, Steam, HN, Bluesky, Hugging Face). Three Sol reviews of the screen are addressed in commits 5060322, b7aba6e, d05f3bc and the commit after it.
- Mastodon's core cap is 16 distinct servers, one task each, like Shopify's per-store rule, because every Mastodon task has its own operator. Before this change GitHub would have held 29% of `js` tasks, against the 30% ceiling.
- Dropped: Stack Exchange. All five pages challenged the harness's own headless browser, so no reference render is possible from ms-a2 (`reference-unavailable`), and the Stack Exchange app key is no longer needed. Hugging Face is kept but weak (1 of 5 pages showed three fields).
- Shopify: the first 3,000 Tranco domains held only 2 detectable stores, and neither screened. Phase 1b walks deeper (up to the top 30,000) and keeps Shopify only if it reaches 8 stores; the other eight sources at up to 8 tasks each already fill a 60-task core.
- Mastodon: phase 1b skips statuses marked `sensitive` or with a content warning.
- Phase 1b is done (commits 9f27ca6, 455b6d5, f28edf9, corrected in bc0f862; `results/campaign-v3/split.json`, `candidates.jsonl`, `pool.json`): 115 core and 22 dev entities across ten sources, Stack Exchange dropped. Each screening cap counts what its recipe counts, so Mastodon's 30 servers include those whose public timeline is unavailable; the first run walked 39, and the pool was rebuilt offline from the saved rows of its first 30 attempts, nothing re-fetched. Mastodon reached 18 core tasks, not 24, and npm 8, not 12. On the actual core pool `static` (55 tasks, 7 operators, 6 stacks, largest 21.8%) and `js` (52 tasks, 24 operators, 5 stacks, largest 23.1%) pass the per-label rule; `protected` (8 npm tasks, 1 operator) is counts only. The planned draw (Mastodon 11, Shopify 3, Steam 5, HN 5, the other six sources 6 each) also passes for `static` (26 tasks, 6 operators, 6 stacks, largest 23.1%) and `js` (28 tasks, 16 operators, 5 stacks, largest 21.4%); `protected` is 6 npm tasks. Shopify admitted 9 stores in 22,980 Tranco domains (5 core, 4 dev), short of 30 because most stores don't show vendor, options or SKU as their own element. Shopify's fields are not changed after seeing this, since that would tune the task set to the screen. The screen honors robots.txt `Crawl-delay` (HN asks for 30 s); renders now pace redirect hops and later document requests through the same per-host gate, which the first run did not.
- Phase 3, dev pilot (campaign 20261109c, 19 eligible windows, 2026-11-09): of 116 failed fields, 92 are provider results under default settings, 10 model misses, 7 Bluesky posts graded wrong, 6 Browserbase redirects the adapter hid and 1 null caused by asking for a post date "in UTC" ([pilot-diagnosis.md](../results/campaign-v3/pilot-diagnosis.md)). Fixed with regression tests; no deadline hits, so the 120 s deadline stays. Measured per-call costs and the post-pilot budget are in the worksheet: the 60-task core plus the repair allowance fits every eligible provider. Re-frozen as campaign 20261109d with the same seed and draws; only the two `posted` instructions differ.

## Why

The v2 scrape core is 40 tasks: 35 ask for the first H1 of a static, server-rendered docs page, 3 for a PyPI version, 2 for a JS field on the project's own fixture site. Every answer is one short string. Four of ten providers sit in the top tier because the pages are easy enough that most providers read them. The benchmark measures "can you read a clean docs page", not the pages agents struggle with: storefronts, bot-protected Q&A and registry sites, JS-heavy app pages.

## Goal

Build v3, a new scrape campaign that keeps everything that makes v2 credible (script grading, keys from an official machine-readable source, frozen preregistration, paired cluster bootstrap) while changing what is measured:

1. Real commercial, community and registry pages, some behind bot protection or rendered by JavaScript.
2. Several fields per task instead of one string.
3. An objective difficulty label on every task, reported separately.

v2 stays published and unchanged until v3 has results; then v3 becomes the scrape headline and v2 an earlier edition, as v1 is now. v2 search, map and crawl stay current until they are redone.

## Evidence so far (2026-11-09, from ms-a2)

Every key API below returned 200. A plain GET with a desktop-browser user agent gave:

| Page | Result |
|---|---|
| stackoverflow.com, superuser.com, askubuntu.com question pages | 403, Cloudflare challenge markers |
| npmjs.com package page | 403, Cloudflare challenge markers |
| etsy.com listing | 403, DataDome (no free key API, so not usable) |
| Two Cloudflare-fronted Shopify stores (Allbirds, Kylie Cosmetics) | 200, no challenge |
| Steam app page, App Store app page, HN item | 200, no challenge |
| crates.io crate page | 200, 5 KB app shell; the API's current version is absent from script-free HTML, so likely `js` |
| App Store, Steam, GitHub release, Docker Hub, Allbirds product page | the keyed value (version, developer, tag, description, product title) is present in script-free HTML, so likely `static` |
| Mastodon instances, Bluesky post pages | inconclusive (one instance's public timeline needs login, one returned 403); candidates for the checkpoint |

These are rough substring checks, not the screening probe. What they suggest: `protected` comes from two operators so far (Stack Exchange network, npm) and `js` from one (crates.io). Being behind Cloudflare doesn't make a Shopify store challenge anyone, and most big commercial pages still server-render their key facts. So the likely outcome of the phase 1a checkpoint is the narrowed track: real commercial, community and registry pages with multi-field answers and live keys, a bot-protected share reported with plain counts, and no per-difficulty rankings. That is still a realism gain over 35 docs headings, but it is smaller than a "hard web" claim, and the report names it by what the evidence supports.

## Task sources (page paired with an official API for the same entity)

| Source (operator) | Page the provider scrapes | Key source | Candidate fields (exactly 3 per task) |
|---|---|---|---|
| Shopify stores (each store is its own operator) | `/products/<handle>` | same store's `/products/<handle>.json` | product title, vendor, option names, variant count, one variant's SKU |
| Apple App Store | `apps.apple.com/us/app/id<N>` | iTunes lookup API (`country=us`) | current version, seller name, release date of current version, price, minimum OS |
| Stack Exchange network | question pages on stackoverflow.com, superuser.com, askubuntu.com, serverfault.com | Stack Exchange API 2.3 | title, tags, asked date, accepted answer's author, answer count |
| npm | `npmjs.com/package/<name>` | `registry.npmjs.org/<name>` | latest version, license, description, repository URL |
| Steam | `store.steampowered.com/app/<id>` | `appdetails?cc=us` | developer, publisher, release date, genres, platforms |
| GitHub | repo root and `/releases/latest` | GitHub REST API | latest release tag, license, default branch, primary language |
| Hacker News | `item?id=<N>` | HN Firebase API | title, author, submission time, linked URL |
| Candidates for the checkpoint only | crates.io, Docker Hub | crates.io API, Docker Hub API | version, license, description |

Every task has exactly 3 fields, chosen at screening by a fixed per-source priority order from the fields that survive. A fixed count keeps "all fields right" equally strict on every task, so field count can't masquerade as difficulty. Tasks with fewer than 3 surviving fields are dropped.

Fields that move by the minute (stars, points, rating counts, downloads) or by visitor location (prices on stores that localize currency, Steam prices outside `cc=us`) are not used unless screening proves they are stable and not geo-dependent.

## Candidate discovery (the sampling frame)

A seeded draw can't fix a handpicked pool, so every source has a fixed discovery recipe. Each list is fetched once, stored with its URL, UTC time and SHA-256, and walked in the stated order until the screening cap is reached. Every candidate seen, admitted or rejected, goes to `results/campaign-v3/candidates.jsonl` with its rejection reason, so another engineer can rebuild the frame.

| Source | Discovery list | Order | Screening cap |
|---|---|---|---|
| Shopify | the Tranco top-1M list, a fixed list ID frozen in the preregistration | rank order; a domain counts as a Shopify store if `/products.json` returns Shopify's product JSON; product = the one whose handle sorts first by SHA-256(seed + handle) among the store's first 250 products | 3,000 domains probed or 60 stores found, whichever comes first |
| App Store | Apple's US top-free and top-paid app RSS feeds (100 each) | SHA-256(seed + app ID) | 60 apps |
| Stack Exchange | API `/questions?sort=votes` with an accepted answer, pages 1 to 5, on stackoverflow, superuser, askubuntu and serverfault | SHA-256(seed + site + question ID) | 60 questions |
| npm | registry search API, `popularity=1.0`, first 250 results | SHA-256(seed + name) | 60 packages |
| Steam | store `featuredcategories` top sellers and new releases | SHA-256(seed + app ID) | 60 apps |
| GitHub | search API `stars:>1000`, sorted by stars, pages 1 to 10, repos with at least one release | SHA-256(seed + full name) | 60 repos |
| Hacker News | Firebase `beststories`, items with a URL | SHA-256(seed + item ID) | 60 items |
| crates.io | API `/crates?sort=downloads`, pages 1 to 4 | SHA-256(seed + name) | 40 crates |
| Docker Hub | API `/v2/repositories/library/`, page size 100 | SHA-256(seed + name) | 40 images |
| Mastodon | `api.joinmastodon.org/servers` English-language servers, then each server's public local timeline; servers whose timeline needs login are rejected | SHA-256(seed + server) for servers, newest public status per server | 30 servers |
| Bluesky | `app.bsky.actor.searchActors` for 10 fixed preregistered queries | SHA-256(seed + DID), newest original post per account | 40 posts |
| Hugging Face | API `/api/models?sort=downloads`, first 200 | SHA-256(seed + model ID) | 40 models |

No candidate is added by hand. Overlap with v2 task entities is checked and removed, to keep cross-track answers isolated.

## Screening (before any provider spend)

For every candidate:

1. `robots.txt` allows the page for a generic crawler; no login or paywall.
2. Page-level agreement: a headless browser render (agent-browser, US locale) of the page visibly shows every keyed field's value. Fields that fail are dropped; the first 3 surviving fields in the source's priority order are kept; tasks with fewer than 3 are dropped.
3. Difficulty label, decided by probes, not judgment. Each field is checked in two browser renders with the same viewport (1280×800), US locale and field locators, each in a fresh context: one with JavaScript disabled and CSS enabled (the no-JS DOM), one with JavaScript enabled (the rendered DOM). Presence means the locator's element is visible to the browser (non-zero box, not `display:none`, `visibility:hidden` or zero opacity) and its value agrees with the key; text in `<script>`, JSON-LD or hydration blobs never counts.

Agreement is typed, never substring: the locator extracts the element's complete text, a preregistered per-source transform turns it into a field value (for example Steam's "Nov 16, 2004" into a date, or the App Store's "Version 586.0.0" into `586.0.0`), and the field's own grader compares that value with the key, so `1.2.3` never matches a visible `1.2.30`. The raw extracted text is kept as evidence. The same typed comparison is used at screening, in the label probes, and in the harness renders around every task window. Phase 1 fixtures prove that equivalent date formats pass and that version-prefix and punctuation collisions fail. Phase 1 tests the probe on fixture pages with a CSS-hidden duplicate of the value, a collapsed `<details>` section and an `aria-hidden` copy before any label is frozen. A value counts as present only where the field's source-specific locator finds it (for example the App Store version in the "Version History" block), not anywhere on the page.
   - Challenge check first: a response is a challenge if it has status 403/429/503 with a vendor marker, or any status (including 200) with a known interstitial: `cf-mitigated: challenge` header, Cloudflare "Just a moment" / `_cf_chl` markers, DataDome `captcha-delivery.com`, PerimeterX `px-captcha`, Akamai sensor pages. The marker list and its tests are part of phase 1.
   - `protected`: the plain GET is a challenge and the browser render shows every field.
   - `js`: the plain GET is not a challenge, every field is in the rendered DOM, and at least one is missing from the no-JS DOM.
   - `static`: every field is in the no-JS DOM.
   - Task label = the hardest field label. Anything the browser render can't load is excluded.
   - Diagnostic, not a label: `embedded-data` records fields missing from visible no-JS text but present in raw HTML script or JSON-LD, since a provider returning raw HTML could still answer them. Reported per provider.
4. Requests at most 1 per second per host, sequential, benchmark user agent with contact email.
5. Redirects are followed and the final URL is recorded for the allowlist below.

## The agent must read the page itself

`src/agent/tools.ts` accepts any URL today, so an agent could skip the hard page and scrape the official JSON endpoint that supplies the key. For this track the scrape tool accepts only the task's preregistered page URL and the redirect targets recorded at screening, after URL normalization (scheme, host case, trailing slash). Any other URL is rejected before dispatch with a fixed message, costs one of the agent's tool calls, makes no provider call, and is logged with the task and provider. The report gives the rejection count per provider.

## Live keys

Versions, tags and answer counts change, so frozen keys drift (v2 already lost a task to `pydantic-settings` 2.16.1). For this track:

- Task-major order: each task runs on every provider back to back, so one task's whole window is minutes, not days. Provider order within a task rotates by a fixed seed.
- Task windows: each window gets a persisted identifier, written before the first oracle fetch, and a completion marker written after the closing render. Resume never mixes windows: the runner today resumes by skipping completed provider rows, so for this profile a window without a completion marker is excluded whole, for every provider, as `window-interrupted`; its rows are kept, and it is never rerun. It counts against the 85% gate.
- The oracle API is fetched before the first provider starts the task and after the last one finishes, plus once before and after each provider's attempt.
- Storage: every oracle request (URL, parameters, headers sent, UTC timestamps) and its complete response body go to the private `results/raw-private/<runId>/oracle/` with 0700/0600 permissions, the same rule as provider responses. Public `calls.jsonl` records the sanitized request and the response SHA-256, so the private copies can be tied to the rows and anyone holding them can rebuild the key. Sanitized means: the GitHub token travels only in an `Authorization` header, the Stack Exchange key only in its `key` query parameter, and public records drop all headers except `Accept` and `User-Agent` and replace credential parameters with `[redacted]`, reusing `redact()` in `src/adapters/http.ts`. A test fails if any configured credential's value appears anywhere under the public results directory.
- Stable task: every oracle fetch in the window returns the same value for every keyed field. Otherwise it is excluded symmetrically as `unstable`.
- Page agreement during the window: the harness renders the task page itself (agent-browser, US locale) immediately before the first provider and immediately after the last, extracts each field with the screening locators, and stores the rendered DOM and extracted values privately with timestamps (hashes public). If both renders load and either disagrees with the oracle, the publisher's page and API were out of step: the task is excluded symmetrically as `page-lag`. If a harness render fails or is challenged, that is not evidence of disagreement: one retry after 30 seconds, then the task is excluded symmetrically as `reference-unavailable`.
- Oracle failure: one retry after 5 seconds (oracle APIs are free and not the system under test). If the pre-task fetch still fails, the task is not dispatched to any provider and is retried once at the end of the campaign; if it fails again it is excluded as `oracle-unavailable`. A failed mid-window fetch makes the task `unstable`.
- Stale provider content is not excluded. When both harness renders match the oracle but a provider's output shows an older value (one seen at screening or earlier in the oracle history), the task counts as that provider's failure and is tagged `stale-content`, since serving old copies is a provider property.
- Label drift: the plain-GET and no-JS probes from screening are repeated immediately before and after each task window. Frozen labels are never changed. A task whose probe result differs from its frozen label is flagged `label-drift`; it stays in the headline but is left out of label-specific inference, and the report counts these per label.
- Every excluded task stays in the rows. Exclusions are reported by category, source and difficulty label, so readers can see whether exclusions removed the hardest tasks.

## Oracle quotas

The live-key protocol makes about 2 + 2 × providers oracle calls per task (22 with ten providers), plus screening:

| Source | Limit without auth | Plan |
|---|---|---|
| Stack Exchange API | about 300 requests/day per IP | a free registered app key (10,000/day); registering it is an account action, so Leo approves it in phase 0 |
| GitHub REST | 60/hour | the existing authenticated `gh` token on ms-a2 (5,000/hour) |
| npm registry | none published for reads | 1 request per second |
| iTunes lookup | about 20/minute, unpublished | 1 request per 3 seconds |
| Steam `appdetails` | about 200 per 5 minutes | 1 request per 2 seconds |
| Shopify `.json` | per-store, unpublished | 1 request per 2 seconds per store |
| HN Firebase | none published | 1 request per second |

The runner paces oracle calls separately from provider calls, and oracle waiting does not count against a provider's task deadline.

Stack Exchange caches responses for about a minute and requires clients to honor a `backoff` value in the response body (https://api.stackexchange.com/docs/throttle). So for that source: identical requests are at least 60 seconds apart; a `backoff` of N seconds pauses every request to that API method for N seconds; the per-provider before/after fetches become fetches at most every 60 seconds across the window, with skipped fetches recorded as skipped, never as freshness checks; and `quota_remaining` and `backoff` are stored with each response. A Stack Exchange window is therefore at least as long as its provider attempts plus 60 seconds, which the runner schedules. The same rule (minimum interval between identical requests, honor any documented backoff or `Retry-After`) applies to every oracle source with its own interval from the table, and the report states that repeated fetches inside a cache lifetime are not independent checks. Phase 0 confirms each limit with one read-only call that reports its headers where the API exposes them.

## Agent limits (frozen before the dev pilot)

| Setting | Value | Why |
|---|---|---|
| Model | Claude Haiku 5.5, temperature 0, same system prompt plus the replay's `read_more` sentence | same as v2 |
| Provider tool calls | 2 per task | v2 scrape limit (`src/run/config.ts`) |
| `read_more` page size | 32,000 bytes | 256,000 / 32,000 = 8 pages, keeps turns low |
| Reading budget | 256,000 bytes of tool text per task | same as the v2 measured headline (`measure/agent.ts`) |
| `read_more` calls | at most 8 | the reading budget in pages |
| Model turns | at most 11 (2 + 8 + 1 final answer) | replaces today's `calls + 1` loop |
| `max_tokens` per turn | 4,096 | same as v2 |
| Task deadline | 120 s, identical for every provider | rendering behind protection is slow; may be changed once after the dev pilot, before the freeze, never after |
| Provider API allowance per task | 2 physical calls × the matrix row's `maxCallUsd` | the URL allowlist means the response check always reuses the agent's first call (Status) |
| Model allowance per task | derived, not assumed: phase 2 builds the worst-case task (11 turns, every page a full 32,000 bytes of JSON-escape-heavy text, every turn 4,096 output tokens) and runs `ModelClient.estimate()` on its actual serialized messages and tools at each turn, multiplied by the number of permitted attempts per turn; the allowance is that sum, rounded up |
| Model retry policy | frozen at the current `ModelClient` default: 2 retries per turn (3 attempts), backoff 250 ms × 2^attempt (`src/model/index.ts`) | the allowance above counts every permitted attempt | `estimate()` measures serialized accumulated messages including escaping and overhead, so only it can bound itself |

Today `src/run/index.ts` reserves one combined task allowance for model and provider spend (around lines 350 to 640). For this campaign the two are separate allowances, checked separately: the provider API allowance against the provider's signed ledger, the model allowance as an accounting bound on a proxy-served model that never blocks a provider call. A test runs the worst-case task end to end with a fake provider and a fake model, including injected model transport failures that use every permitted retry, and proves the task reaches its final answer with no budget stop and that recorded model spend stays under the allowance.

Controls run under the same limits; the correct-page control pages the harness's rendered page through the same `read_more`.

## Grading and analysis

- Fields use the existing field kinds in `src/core/types.ts` and normalizers in `src/grade/`: `text`, `version`, `date`, `number` (tolerance 0 for counts) and `text-set` (genres, tags, option names). `version` is used only when the key matches the normalizer's format (`normalizeVersion` in `src/grade/index.ts` accepts at most three numeric parts plus a prerelease suffix).
- Identifiers need one new kind. `text` grading runs `normalizeText`, which turns punctuation into spaces, so `release-2026-11` would pass against `release-2026.11` and `1.2.3-4` against `1.2.3.4`. Release tags, four-part versions, SKUs and package names are graded with a new `identifier` kind: trim whitespace, Unicode NFKC, exact comparison with punctuation and case preserved (case-insensitive only where the source documents it, such as npm names). Accepted variants are listed per source in the preregistration, for example the tag with and without a leading `v`; nothing else passes.
- URLs (npm repository URL, HN linked URL) are graded as a singleton `url-set` with `minRecall` and `minPrecision` both 1, using `canonicalUrl` in `src/grade/index.ts`, which ignores scheme, `www.`, trailing slash, fragment and tracking parameters but keeps path and query punctuation exact. Registry repository URLs are mapped to the page's form by one preregistered transform (drop `git+` and a trailing `.git`). Gradability tests include a wrong path segment, `-` vs `.` in the path, and a changed query value, all of which must fail.
- Gradability gate, in screening before any sampling or control: every canonical key value, and every preregistered variant, must pass its own grader, and wrong values must fail it: one deliberately wrong value per field, plus for `identifier` fields the punctuation collisions (`.` vs `-`, `-` vs `_`, a dropped separator) of the real key. Fields that fail are dropped like any other screening failure. Phase 2 adds grader tests with real values from each source (App Store date strings, Steam's "Nov 16, 2004" dates, Shopify option names, real release tags).
- Headline: share of eligible core tasks with every field right (same rule as v2). Secondary: per-field accuracy, score by difficulty label.
- "Answer in response" (the provider-output check in `src/raw/index.ts`, no model involved) needs two additions, tested on real page text from each source: `identifier` presence means the exact identifier occurs bounded by a non-identifier character on each side (start, end, whitespace or punctuation other than `.`, `-`, `_`, `+`), so `1.2.3` is not found inside `1.2.30` or `v1.2.3-beta`; URL presence means the canonical target URL is among the canonical URLs extracted from the response, with no precision requirement, because a real page also carries unrelated links. The agent's final answer keeps singleton `url-set` grading with precision and recall both 1.
- Controls, as in v2: model with no tool, and the correct rendered page given directly.
- Clusters for the headline bootstrap are operators: each Shopify store is its own cluster; the Stack Exchange network, npm, App Store, Steam, GitHub and HN are one cluster each, even when they span several hosts. The report states the cluster count.
- Platform sensitivity: Shopify stores share one rendering and protection stack, so every interval is also computed with platform clusters, where all Shopify stores form one cluster. Both are reported. If a difference is resolved only under operator clusters, the report says it rests mainly on Shopify stores.
- Intervals stay exploratory, as in v2 (`docs/HARNESS.md`): pairwise, unadjusted 95% intervals from `measure/stats.ts`, comparing each provider with the observed leader, so multiplicity and leader selection bias apply. The plan, report and site say "exploratory" next to every v3 tier and gap, and use "unresolved difference" when an interval crosses zero. No confirmatory ranking claim is made; simultaneous intervals are out of scope.
- Per-label rule, preregistered and applied after exclusions: a label gets intervals and a ranking only if it has at least 10 eligible tasks from at least 6 operator clusters and at least 3 platform stacks, with no operator above 30% of that label's tasks. Otherwise it gets descriptive counts only, and the report says its difference from other labels is confounded by source. Labels are never reassigned to meet the rule.

## What is measured: the provider settings matrix

The headline measures each provider's default extraction, as v2 did, not its best available capability. The report and the site say this next to every v3 number. It uses defaults plus two harness settings applied to every provider whose API exposes them: US location, and cache off (because keys are live). Nothing else is turned on: no anti-bot mode, no forced JS rendering, no main-content filter. Phase 0 freezes a matrix, one row per provider, committed with the preregistration:

| Column | Example (Scrapfly) |
|---|---|
| lane | `default` |
| JS rendering | off (API default; `render_js` exists but isn't set) |
| anti-bot / proxy tier | off (`asp` not set) |
| cache | off (Scrapfly's `cache` defaults to false; Firecrawl's row would read `maxAge: 0`) |
| location | `country=us` if supported, else "not settable" |
| enforceable max charge per call | from the provider's pricing for exactly these options; the `maxCallUsd` the harness enforces |

Providers that can't set location or cache run as they are, and the matrix says so. Pilot and core reservations come from these exact rows. A "configured" lane (anti-bot and rendering on) would measure capability rather than defaults; it is out of scope because it multiplies cost.

## Size and allocation

Target core: 60 tasks, drawn with a fixed seed, stratified by source and label, at most one task per Shopify store (up to 20) and per Mastodon server (up to 16), and at most 8 per single-operator source. Allocation, fixed 2026-11-09 after phase 1b: each source's effective cap is its cap (Shopify 20, Mastodon 16, single-operator sources 8) limited by its core pool, and its share of the 60 is proportional to that effective cap, rounded down, with the remaining tasks going one each to the largest remainders (ties broken by SHA-256 of seed plus source id). No source gets more than its core pool. With the phase 1b pool (Shopify 5, Mastodon 18, eight single-operator sources with 8 or more each) the effective caps sum to 85, so Mastodon gets 11, Shopify 3, six single-operator sources 6 and two get 5. Proportional rather than even allocation keeps the weight on Mastodon, the source whose every task has its own operator. If the eligible pool can't fill 60, the core is smaller and the preregistration says so before the freeze, down to a floor of 40 tasks, the minimum viable core the budget reserves. The draw is never skewed to hit label quotas.

## Budget

Free credits only, no purchases, keep 5% of every balance. Firecrawl had about 402 credits before the v2 core, which was projected to use about 318, so it may have under 100 left.

Affordability is settled in phase 0, before any harness work. `results/campaign-v3/budget-worksheet.md`, in the format of the v2 worksheet, reserves for each provider, from re-measured balances and its matrix `maxCallUsd`:

- the dev pilot: 2 tasks × admitted sources × 3 physical calls (42 calls with the seven listed sources), plus
- a minimum viable core: 40 tasks × 3 physical calls = 120 calls (40 is the v2 scrape core size).

Phase 0 computes it with the seven listed sources. Phase 1a recomputes it with the sources actually admitted, before phase 2 starts. The worksheet also reserves a repair allowance: a rerun of at most 10 pilot tasks (20 calls), chosen by the failures being fixed. (A full second pilot with all ten phase 1b sources would push Firecrawl to 1,000 worst-case credits against 950 usable; with the 20-task cap the total is 40 + 20 + 120 calls, 900 credits.) A provider that can't fund pilot plus repair allowance plus minimum core above its 5% floor is marked "not run: balance" at that point. Paid pilot calls beyond the repair allowance are not allowed; fixes after that are checked with fake adapters and recorded responses only. If fewer than 4 providers can fund it, or none of the top-tier v2 scrape providers can, Leo decides whether to build at all before phase 2 starts. The worksheet also states the largest core every remaining provider can fund, up to 60.

Sizing rule after the pilot:

1. Re-measure every balance again with read-only probes.
2. Reserve the dev pilot from each provider's matrix `maxCallUsd` (tasks × physical calls × bound), recorded in the existing signed ledger before any pilot call.
3. After the pilot, size the core from worst-case bounds (core tasks × 3 physical calls × per-call bound, the v2 worksheet's rule), not from pilot averages, which are reported only as an expectation.
4. A provider whose remaining allowance can't fund that worst case is listed as "not run: balance", never topped up. The harness's per-call reservation still blocks any call that doesn't fit.

## Held-out split and repair policy

- Screening output is split into disjoint dev and core entity groups by a SHA-256 ordering with a fixed seed, before any provider call. A Shopify store, app, question, package, repo or HN item is in only one group; for Shopify the whole store is the unit.
- The pilot and every adapter or harness fix use dev only. Settings and limits freeze, with a hash in provenance, before any provider sees a core task.

## Gates

Before any provider core call, both controls run on the frozen core. Controls get their own task windows with the same protocol as provider windows: oracle fetches before and after, harness renders before and after, the same `unstable`, `page-lag`, `reference-unavailable` and `oracle-unavailable` rules, and persisted key hashes. Control scores are graded against the keys from the control window; each provider is graded against the keys from its own task window later. The correct-page control is given the opening render from its own window.

Minimum core gate, checked after screening, after the draw and again after control repairs, before any provider dispatch: at least 40 admitted core tasks. Below 40, no provider core call is made. Either Leo approves a revised preregistration (new sources or a new frame, then a fresh freeze), or the work is published only as a feasibility pilot (frame, screening results, labels and control results, no provider comparison).

Control eligibility: every admitted core task needs a valid result (not excluded) from both controls before any provider dispatch. A control window that is excluded is rerun once; a task still without both valid control results is dropped from the core under the pre-provider repair rule. The report gives each control's denominator, and recomputes both control scores on the final provider-eligible subset next to the gate values.

- Correct-page control at least 95%: tasks are fair.
- No-tool control at most 10%: tasks need the page.

If either fails, the core gets exactly one repair round, preregistered: bad tasks are dropped with reasons, replacements are drawn from the frozen candidate pool by the same seed, and both controls rerun on the whole repaired core, not only the replacements. If either control still fails, no provider core call is made and the work is published as a feasibility pilot only. Repair is allowed only here, because no provider has seen the core.

After the run: at least 85% of the original frozen core remains eligible for the paired headline. Every exclusion (`unstable`, `page-lag`, `reference-unavailable`, `oracle-unavailable`, `window-interrupted`) counts against that threshold. If the gate fails, the campaign is still published as run, labeled as failing it, with its full exclusion record. No core task is swapped after provider calls. Any repaired task set is a new version (`v3.1`) with its own freeze and run; the failed campaign's rows and exclusions stay in the repo.

Preregistered hypothesis, reported either way and not a gate: the spread between providers is wider on `protected` and `js` than on `static`. Spread is defined as the highest minus the lowest agent score on that label, computed over the identical provider set: every provider that ran the full eligible core. It gets a cluster bootstrap interval only for labels that pass the per-label rule; other labels get the descriptive spread and their task and cluster counts only. Comparisons across labels are always descriptive and described as source-confounded, even when each label passes the per-label rule, because labels come from different sources.

## Phases

0. Linear issue. Re-measure balances and write the affordability worksheet (Budget above); providers that can't fund the pilot plus the 40-task minimum are out before any build. Confirm oracle quotas; Leo approves the Stack Exchange app key. Write `docs/PREREGISTRATION-v3.md`: sources, field rules, live-key protocol, difficulty probes, per-label rule, agent limits, settings matrix, allocation, seed, exclusions, analysis. Done when Leo approves it.
1. Screening, in two steps. No provider calls. Phase 1a ends by recomputing the affordability worksheet for the admitted sources.
   - 1a, feasibility checkpoint: resolvers and probes for the first 5 candidates per source from its discovery recipe, plus candidate sources that could add `js` or `protected` operators with a free public key API: crates.io, Docker Hub, Mastodon instances (each instance its own operator, one platform stack), Bluesky (`public.api.bsky.app`), Hugging Face model pages (`/api/models`). Write `results/campaign-v3/feasibility.json` with each URL, its surviving fields, the probe evidence (status, markers, no-JS and rendered values) and its label. Project the full pool per label and cluster. Gate: at least one of `js` or `protected` is projected to reach the per-label rule (10 tasks, 6 operators, 3 platform stacks), counting operators and platforms separately in the file. If not, stop and bring Leo a narrowed version: the track is renamed "real pages" (commercial and community pages, multi-field answers, live keys) and the difficulty labels are reported descriptively only. Nothing in phase 2 starts before this decision.
   - 1b, full screening with tests (challenge-marker list, field locators). Done when the dev/core split is written and meets: Shopify core pool 30 distinct stores and 4 dev stores not in core; Mastodon core pool 24 distinct servers and 2 dev servers not in core; every other included source 12 core entities and 2 dev entities; the exclusion log explains every drop. A source that falls short gets fewer core tasks under the allocation rule.
2. Harness, with tests for each, `npm test` passing:
   - Live paging: the live agent in `src/agent/index.ts` cuts each tool result at 12,000 bytes (`truncateOutput`) and loops `calls + 1` turns; the 256,000-byte `read_more` paging exists only in the replay (`measure/agent.ts`). Port `read_more` into the live agent with the frozen limits above.
   - Answer parser: the live agent in `src/agent/index.ts` still rejects correct JSON wrapped in prose, the v2 defect that `measure/parser.ts` fixed. The v3 profile grades with `parseAnswer`: exactly one top-level object with exactly the requested fields counts as the answer; none is `no-object` and more than one is `several-objects`, both failures. `parsesStrictly` is recorded as a diagnostic. Tests cover a bare object, an object wrapped in prose or a code fence, and two candidate objects (must fail as `several-objects`).
   - Campaign profile, not a new track: `Track` in `src/core/types.ts` is a fixed four-value union used by schemas, tool dispatch and the measure loader, so v3 tasks keep `track: "scrape"` and the provider operation stays `scrape`. A new campaign profile identifier (`v3`) selects the frozen limits, task bank, allowlist, settings matrix and output directory (`results/wb-v3-*`). v2's `TRACK_LIMITS.scrape` and v2 output paths are untouched.
   - Isolation proof: `npm run typecheck` and `npm test` pass, and a fake-adapter end-to-end run of the `v3` profile writes only under its own results directory, while a fake v2 scrape run produces byte-identical requests and limits to before the change.
   - Adapter settings: default lanes don't set location or cache, and tuned lanes bundle cache with content filtering (Firecrawl's tuned scrape sets `maxAge: 0` with `onlyMainContent: true`). Add independent `location` and `cache` options per adapter in `src/adapters/`, driven by the matrix, without touching v2 lanes. Request-payload tests per provider prove the v3 request sets exactly its matrix row and leaves rendering, anti-bot and content filtering at defaults.
   - Task-major runner order with persisted task windows and `window-interrupted` handling; oracle fetch, pacing, storage and stability rules; harness renders around each task window.
   - The scrape URL allowlist, with rejection logging.
   - The `identifier` field kind in the grader and in `src/raw/index.ts`, plus URL target membership for raw presence, with the collision tests above.
   - Per-field scoring, operator clusters, the per-label rule and exclusion breakdowns in `measure/` and the report.
3. Dev pilot: 2 tasks per source on every provider. Measure real cost and deadline hits, fix adapter or parsing bugs with regression tests. Paid reruns are limited to the reserved repair allowance (10 pilot tasks). Done when the worst-case budget fixes the core size.
4. Freeze, run both controls (gates), run every provider task-major, write the report, add the track to the site beside v2. Done when every eligible provider ran the identical core or has a documented not-run reason, and the report says which gaps the intervals resolve.

## Risks

- `protected` may come from only two operators. The checkpoint finds this out before the build, and the per-label rule keeps the report from overclaiming.
- Provider proxies in other countries may see different content (currency, language, consent walls). Location-independent fields and `us` storefronts reduce this; geo-attributable failures are reported separately.
- Live keys mean nobody can rerun a run's exact truth later; the evidence is the privately stored oracle responses and renders, tied to public hashes.
- Few operators outside Shopify, so intervals stay wide; 60 tasks will probably resolve the bottom of the table, not the top.
- Changing site numbers affects the SEO comparison pages; keeping v2 unchanged and adding a separate track avoids rewriting them.
- Scraping bot-protected pages: public, robots-allowed pages only, no logins, no captcha solving by the harness, polite rate.

## Out of scope (later candidates)

A configured lane with anti-bot and rendering on, search-then-scrape workflow tasks, a hand-keyed set of real agent queries, weekly reliability and latency runs, a second agent model.

## Decisions for Leo

1. Decided 2026-11-09: v3, a new campaign. v2 stays published until v3 results exist, then becomes an earlier edition like v1.
2. If Firecrawl or Scrapfly can't afford the core: shrink the core to fit them, or run without them.
3. Approve the 120-second deadline. (The Stack Exchange key is no longer needed.)
4. Resolved: the checkpoint passed on `js`, so the full track goes ahead.
