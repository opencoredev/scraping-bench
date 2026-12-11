# Run the harness

Use Node 24 or later. Install the pinned dependencies with `npm ci`. Set `ANTHROPIC_AUTH_TOKEN` in your shell to the local model proxy credential, without putting it in a command history or tracked file.

```sh
npm run typecheck
npm test
npm run bench -- --tasks tasks/harness/fake.json --providers fake \
  --lane default --mode both --client ms-a2 --sample 4 --seed 17 \
  --concurrency 4 --run-id harness-example
```

This runs four local fake tasks through agent and raw modes. Agent mode makes real proxy requests. Raw mode makes no model requests. Run the same command again to resume: the eight completed `(task, provider, lane, mode)` rows are skipped. Change `--run-id` when changing tasks, seed, lane, mode, client, provider configuration, prompts, model prices, or adapter versions. The manifest rejects incompatible resumes. A dead process's PID lock is reclaimed; a live run cannot share its output directory. Incomplete trailing JSONL records are discarded on resume; malformed committed records are errors.

`--tasks` accepts comma-separated JSON files containing arrays of the shared `Task` type. `--providers` accepts comma-separated registered provider IDs plus `fake`, `none`, and `oracle`. The task sample and provider order for each task are seeded. `--mode` accepts `agent`, `raw`, or `both`; the default is `both`. Lane defaults to `default`, client to `local`, concurrency to 4, and seed to 1. Without a run ID the CLI creates one from the UTC timestamp.

`none` gives the model no tool. Its raw mode is n/a. `oracle` only applies to scrape tasks. It returns a plain fetch body, or the text file passed with `--oracle-text-file`. Supply independently verified evidence to use it as a ceiling; plain fetch alone does not render JavaScript or promise perfect extraction. Oracle tasks in other tracks are n/a.

## Add provider adapters

Provider adapters implement `src/core/types.ts` and are registered in `src/adapters/index.ts`; `src/run/registry.ts` imports that registry. See [adapter smoke results](../providers/RESULTS.md) and [budget](../providers/BUDGET.md) before paid runs. The programmatic `runBenchmark` entry point also accepts `adapterList`. Fake adapters use an internal contract ID of `exa`, but every persisted fake row is explicitly labeled `fake` and excluded from provider comparisons.

Use `--provider-config path/to/config.json` to set provider limits. The file is a partial object keyed by provider ID:

```json
{
  "exa": {
    "concurrency": 2,
    "perSecond": 1,
    "burst": 1,
    "maxUsd": 10,
    "maxCallUsd": 0.01
  }
}
```

The example price is illustrative. Before registering a real adapter, set `maxCallUsd` to a conservative upper bound for its most expensive permitted call, including all pages or retries inside the vendor service. Real providers require this setting; fake and controls use zero. Context.dev is capped at one concurrent task/call for its free plan. Other defaults are two concurrent tasks/calls, one request per second, burst one, and a $10 provider run budget. Provider calls are never retried by the harness. Adapters must also disable SDK retries and honor `CallContext.signal`.

The runner reserves task budgets and checks the call bound before dispatch. A provider is stopped when no safe call fits its remaining allowance. Models count toward that provider's spend. If an adapter violates its configured price bound, the real charge is recorded; no client-side guard can undo a bill already incurred. A timeout or exception after dispatch retains the upper price estimate rather than claiming the call was free. This estimate is conservative and is not a later billing reconciliation. A vendor request may continue remotely after cancellation.

Dispatch records reserve charges before a request starts. Settlement records use a signed `billedUsd` adjustment to replace the reservation with the reported cost. Sum `billedUsd` across all records, including negative adjustments, for total spend. An interrupted request retains its estimate. Rerunning an incomplete task includes earlier attempts in the result's spend and the headline cost per success. Requests start only after the dispatch append succeeds. A process killed during an append can lose the partial last record; records are not an fsync-backed financial ledger.

## Files and outputs

- `src/model/`: OpenAI chat-completions proxy client, usage, estimated prices, global concurrency/rate gate, and transport retry logging.
- `src/agent/`: fixed prompt, neutral tools, tool validation, output truncation, and answer loop.
- `src/raw/` and `src/grade/`: evidence checks and pure field graders.
- `src/run/`: CLI, adapter registry, configuration, scheduling, ledger, and resume storage.
- `src/stats/`: seeded site-clustered bootstrap intervals and paired comparisons within cohorts.
- `src/testing/` and `tasks/harness/`: fake evidence and end-to-end regression tests.

Each run writes `calls.jsonl`, `results.jsonl`, `summary.json`, `RESULTS.md`, `budget.json`, and `manifest.json` under `results/<runId>/`. Requests containing tool evidence and complete model/provider responses are stored only under gitignored `results/raw-private/<runId>/`, with private directories/files created as 0700/0600. Public call records contain sanitized provider arguments, model settings, usage, status, billing, errors, response hashes, and private-file references. Extracted answer values appear in field verdicts. Do not place credentials in task instructions or free-text queries.

Task limits are 60 seconds/$0.10 for search and scrape, 120 seconds/$0.25 for map, and 600 seconds/$2.00 for crawl. Tool-call limits are 3/2/2/1. Each tool output is limited to a conservative 12,000 UTF-8-byte token upper bound, identically for all providers; this is not a model-specific tokenizer. Truncation is recorded in `results.jsonl`. The prompt includes requested field names and kinds, never gold values. JSON answers must contain exactly those names. Headline success uses the script grader only.

Search raw URL checks require the gold URLs to be present at the requested recall; other retrieved hits do not reduce raw search precision. Map and crawl URL checks retain both set thresholds. Raw checks evaluate every expected field against evidence: hit text/URLs, scrape text, map URL sets, or crawl text/URLs. Raw `none` checks and non-URL map fields are n/a for every provider, including on request failure. Raw mode cannot prove a negative from arbitrary text. Text and numeric presence alone do not establish relationships among records; tasks requiring that richer structure need a future task-level raw applicability flag. Dates use ISO calendar days, US month/day/year for slash dates, and English named months. Numeric units are stripped without dimensional conversion; expected numeric values must use the same unit as the task. Version build metadata is ignored and prereleases remain distinct. Text uses NFKC, case folding, punctuation/symbol boundaries, and collapsed whitespace; accents are preserved. URL sets ignore HTTP/HTTPS, `www`, default ports, trailing slashes, fragments, and common tracking parameters while preserving meaningful queries.

Statistics resample sites with replacement, retaining all tasks from each selected site. Pairwise differences use only common tasks, preserving provider pairs and site clusters. Comparisons select the observed best within track/lane/mode/cohort; intervals are exploratory, unadjusted, and disclose multiplicity and selection bias. A CI crossing zero is unresolved, not a tie. Controls and fake runs are excluded from rankings. Timing quantiles include only successful tasks; costs include failed and interrupted work. `summary.json` contains per-family success and error counts, and the Markdown report displays the main metrics and comparisons. A tiny fake set with one site cannot validate statistical coverage on a real benchmark population.

## Proxy and pricing

The verified API shape is `POST /v1/chat/completions` at the local proxy, with `Authorization: Bearer $ANTHROPIC_AUTH_TOKEN`, `messages`, OpenAI function tools, `temperature: 0`, and `max_tokens`. The pinned answer model is `claude-haiku-5-5`. Usage comes from `usage.prompt_tokens` and `usage.completion_tokens`. `ModelClient.judge` selects `gpt-6.1-sol` for diagnostics; the runner never calls it for headline grading. The client defaults to a shared four-call concurrency cap and four requests per second.

Only proxy network/body-transfer failures and HTTP 408/429/5xx receive up to two retries, with bounded exponential delays and structured logs. Authentication, schema, answer-JSON, and provider errors are not retried. Proxy calls interrupted before usage arrives retain their conservative estimated maximum cost.

`MODEL_PRICING` is an explicit list-price estimate in USD per million tokens: Haiku input/output 1/5, Sol 2.5/15. These rates have not been independently verified against current vendor pricing and must be frozen from verified vendor prices before publishing a paid comparison. Proxy subscription charges are not represented. Input reservations use UTF-8 bytes plus a fixed overhead allowance; completed-call estimates use reported token counts.

As requested, `none` fields accept null, an empty string, or an empty array; missing properties still fail. The shared comment currently says null-only and should be reconciled with that rule.

The shared types remain unchanged. Follow-up contract changes should add control/fake IDs, raw applicability (including a per-task opt-out), token/truncation metadata, and explicit unknown billing. Map's adapter arguments currently have no scope; agent mode can filter returned URLs using the task input, while raw mode grades the full returned set.

## October 2026 campaign

Run `node --experimental-strip-types scripts/campaign.mjs <pilot|full|controls|tuned> <search|scrape|map|crawl>` inside a shell with provider credentials and model-proxy authentication. Wrap each invocation in a timeout. The campaign uses frozen task/config files, a campaign lock and an API-only allowance separate from model cost. `WEB_BENCH_ONLY` selects providers; `WEB_BENCH_REV` identifies a disclosed correction run. See [the preregistration](PREREGISTRATION-20261017.md) for scope, budgets and exclusions.

In `both` mode raw waits for the agent, reusing only its first dispatched call when normalized arguments match. A mismatch triggers a separately budgeted request. Persisted outcomes are hash-checked, and interrupted first calls cannot be replaced by later calls on resume. `provider-reuse` has zero incremental physical charge, while the raw result retains standalone attribution. Sum signed dispatch/settlement events for campaign spend, rather than adding agent and raw row costs.

Native API reservations distinguish settled spend from calls still in flight. A call waits when an outstanding upper-bound reservation temporarily blocks it; it stops when settled spend cannot fit the next bound. Waiting respects the task deadline. This avoids premature budget stops for low-balance concurrent crawls while retaining the 5% floor.

Crawl Markdown retains native HTML document titles when supplied by Firecrawl or Context.dev. The exact-title task checker can therefore use metadata that previously disappeared at the adapter boundary. This changes crawl evidence only; scrape and map representations remain the same.

## Campaign v2

Set `WEB_BENCH_CAMPAIGN_DIR=results/campaign-v2` to select the isolated v2 orchestrator. The campaign directory contains banks, frozen full/core task files, configurations, selected run IDs and verification reports. `WEB_BENCH_RUN_PREFIX` must start with `wb-v2-`; all v2 prefixes still share the signed cross-track ledger. Never use a new prefix to evade earlier spend.

```sh
WEB_BENCH_CAMPAIGN_DIR=results/campaign-v2 timeout 1800 \
  node --experimental-strip-types scripts/campaign.mjs full search
WEB_BENCH_CAMPAIGN_DIR=results/campaign-v2 timeout 1800 \
  node --experimental-strip-types scripts/campaign.mjs controls search
```

Repeat for scrape, map and crawl. A timed-out invocation resumes using the same run ID and saved configuration. `WEB_BENCH_ONLY` filters providers; `WEB_BENCH_REV` selects a disclosed revision. Selected run IDs prevent combining partial revisions. At most four providers run concurrently, each with one worker and its own endpoint pacing. A campaign lock prevents overlapping tracks. Saved caps must still fit the remaining cross-track native allowance and physical quota.

Before test execution, the preregistration and budget worksheet must match committed files. `v2-prepare.mjs --preview` generates candidates; `v2-verify.mjs screen --refresh` independently checks them. Final `v2-prepare.mjs` accepts only successful screening of identical bytes and implementation hashes. It freezes samples and binds the before report, including oracle evidence hashes. Generation refuses to replace frozen banks or samples.

```sh
WEB_BENCH_TASK_DIR=results/campaign-v2/banks timeout 1800 \
  npm run tasks:verify -- --frozen-dir=results/campaign-v2
WEB_BENCH_CAMPAIGN_DIR=results/campaign-v2 timeout 1800 \
  node --experimental-strip-types scripts/v2-verify.mjs after --refresh
WEB_BENCH_CAMPAIGN_DIR=results/campaign-v2 timeout 300 \
  node --experimental-strip-types scripts/v2-summarize.mjs
```

Run frozen-file verification before and after the campaign. Post-run source errors and confirmed drift are separate categories, excluded symmetrically without editing original tasks or rows. `v2-summarize.mjs` rejects changed implementation or selected-run identity, ranks only complete identical cores, and reports complete full sets separately. Native API budget stops disqualify a provider's unfinished core. See [the v2 preregistration](PREREGISTRATION-v2.md).

## Campaign v3 harness (phase 2a)

v3 is a campaign profile, not a track: its tasks keep `track: "scrape"`, and `TRACK_LIMITS.scrape` and v2 output paths are unchanged. `src/v3/fixtures/v2-scrape-golden.json` holds every adapter's v2 scrape request in both lanes, the v2 limits and a fake v2 scrape run, recorded before any v3 change; `src/v3/v2-golden.test.ts` fails if any of it changes.

- `src/v3/profile.ts` freezes the agent limits from [the v3 plan](PLAN-v3.md#agent-limits-frozen-before-the-dev-pilot): 2 provider calls, a 120-second deadline, 32,000-byte `read_more` pages, a 256,000-byte reading budget (page text only; the harness's page headers don't count), 8 `read_more` calls, 11 model turns, `max_tokens` 4,096 and 2 model retries. Run IDs start with `wb-v3-`.
- `src/v3/allowance.ts` derives the model allowance: `ModelClient.estimate()` on each turn of the worst-case task, times 3 attempts per turn, rounded up to the cent. The bound holds because a task is refused past `V3_TASK_BOUNDS`, tool text has its C0 control characters replaced by spaces (so no page byte serializes to more than two), each turn serves one tool call, and an assistant turn over 16,384 serialized bytes ends the attempt as `model-protocol`.
- `src/v3/agent.ts` is the live agent: the replay's paging and prompt, `parseAnswer` for grading and `parsesStrictly` as a diagnostic. `src/v3/allowlist.ts` accepts only the task's page URL and the redirect targets recorded at screening (scheme, host case, default port, trailing slash and fragment ignored). Any other URL gets a fixed reply, costs one provider call, reaches no provider and is logged as `provider-rejected`.
- `results/campaign-v3/settings-matrix.json` is the frozen settings matrix, parsed by `src/v3/matrix.ts`. Adapters read `CallContext.scrapeSettings` (location, cache) on the default lane only; v2 never sets it.
- `runV3Attempt` in `src/v3/attempt.ts` runs one provider attempt at one task, given the task, the provider and the live key, and returns the row. Provider calls are checked against 2 × the row's `maxCallUsd` and the provider's ledger, never against model spend. Model calls are checked against the model allowance only. `runV3` in `src/v3/run.ts` is a minimal task-major loop that writes only `results/<runId>/` and `results/raw-private/<runId>/`; task windows, oracle fetches and resume are phase 2b's.

## Campaign v3 windows, controls and budget (phase 2b)

```sh
npm run v3 -- freeze --campaign <id>      # offline; refuses to overwrite
npm run v3 -- pilot --campaign <id>       # dev pilot, every eligible provider
npm run v3 -- pilot --campaign <id> --repair <taskId,...>   # the one repair rerun, at most 10 pilot tasks
npm run v3 -- controls --campaign <id>    # no-tool and correct-page on the core, gates, one repair round
npm run v3 -- run --campaign <id>         # every eligible provider on the allowed core
npm run v3 -- report --campaign <id> [--phase pilot]   # offline: v3 rows, credential scan, measure/v3-cli.ts
```

Wrap each live command in a timeout. `--providers a,b` limits the provider set. Pilot and run load provider keys from `WEB_BENCH_ENV_FILE` (default `/home/leo/web-bench/.env`) into the process only; controls need only the model proxy credential. A lock file in `results/campaign-v3/<id>/` keeps one command per campaign at a time. Provider spend is shared across campaigns through the wallet ledger below, so running two campaigns at once can't spend one allowance twice.

- `src/v3/freeze.ts` draws the core with pool.ts's `allocate()` and seed `v3-draw-20261109`, walking each (source, label) stratum in SHA-256(seed + unit) order, and the pilot set (2 per source from the dev group). A field that fails `gateField` is replaced by the entity's next visible field only when the screening row saved a key for it and the label stays the same; candidates.jsonl saves keys for the three chosen fields only, so in practice the entity is replaced by the next one in its stratum. It writes `core-tasks.json`, `pilot-tasks.json` and `freeze-manifest.json` (SHA-256 of every input, of every non-test file under `src/`, of the `measure/` files `src/` imports, and of the package files, plus each set's `replacements`: the drawn entity, why it was unusable, and the entity and task drawn in its place; the report lists them). Controls and the core run refuse to start if any of those changed; the pilot may run fixed code. After pilot fixes, freeze a new campaign id.
- `src/v3/oracle.ts` re-fetches each key from the official API by entity id with the sources.ts parsers. Requests are paced per host and per identical request (Shopify 2 s per store, App Store 3 s, Steam 2 s, everything else 1 s) and pause on `Retry-After`, a JSON `backoff` or GitHub's rate-limit reset. GitHub goes through `gh api`, so no token passes through the process. Each request and its full response body is stored under `results/raw-private/<runId>/oracle/` (0700/0600); `oracle.jsonl` holds the sanitized request (Accept and User-Agent only, credential parameters redacted with `redact()`) and the body's SHA-256. A failed fetch's public `reason`, and a failed request's `error`, are fixed codes only (`http-<status>`, `parse-error`, `schema-mismatch`, `field-missing`, `backoff-exceeded`, `timeout`, `network`), never text from the response or the exception, which can quote a credential; that text goes, through `redact()`, to the private `oracle/failures.jsonl` and the request's private file.
- `src/v3/window.ts` runs one task window: `window-open` is written before the opening oracle fetch, then a JS reference render compared with the key by `shownAs`, the label probes (plain GET and no-JS render), each provider in seeded rotating order through `runV3Attempt` with oracle fetches before and after each attempt (skipped and recorded as skipped inside the source's interval), the closing fetch, render and probes, and `window-close`. The raw check runs `gradeRaw(key, data, V3_RAW_RULES)` on the attempt's first call. Classification: a failed opening fetch defers the task to one retry window at the end of the run (`oracle-unavailable` if that fails too); a failed later fetch or a changed key is `unstable`; a render that fails twice (30 s apart) is `reference-unavailable`; both renders loaded and one disagreeing is `page-lag`. `label-drift` and `stale-content` are tags. Once a window's exclusion is certain, nothing more is dispatched in it; its closing steps still run.
- `src/v3/campaign.ts` runs a phase task-major and resumes by window: a window without `window-close` is `window-interrupted`, its rows stay, and it is never rerun. Control windows (one per control per task) get one rerun when excluded.
- `src/v3/controls.ts` applies control eligibility, the gates (correct-page at least 95%, no-tool at most 10%, on the tasks with both controls valid), exactly one repair round with replacements drawn by the same seed, and the 40-task minimum core. `controls-verdict.json` records each round; the core run reads it.
- `src/v3/budget.ts` reads usable amounts above the 5% floor from the worksheet table and plans each phase against the shared wallet ledger. A provider that can't fund the phase's worst case (pilot: its tasks plus the 10-task repair allowance plus the 40-task minimum core, at 2 physical calls × the matrix `maxCallUsd`) is `not run: balance` before any call. Request wallets (TinyFish, Browserbase) count every dispatch in full.
- `src/v3/wallet.ts` keeps one ledger per provider, `results/v3-wallets/<provider>.jsonl`, for every v3 campaign and the pilot. Each call's reservation takes the provider's exclusive lock (`<provider>.jsonl.lock`, O_EXCL; a dead owner's lock is broken) across reading the ledger, checking the wallet's usable amount and the run's phase cap, and appending; each settlement appends under the same lock. Each run's `calls.jsonl` still holds its signed events as the audit record.
- `buildRows` in `src/v3/phases.ts` writes the report rows. Each attempt and control carries its own `success` (a deadline, protocol, budget or parse failure fails it even when every field matches) next to its field verdicts; the headline uses success and field accuracy uses the fields. `controlCore` lists every task of the deciding control round, so each control reports its own admitted, valid, excluded and missing counts next to the both-valid subset the gates use. It also reads the run's own `calls.jsonl`: a provider with any HTTP 402 Payment Required provider call is a billing stop, the v3 form of v2's native API budget stop. It goes into `notRanked` with the first refusal's attempt start, the refused-call count and the tasks finished before the stop; its attempts stay in the rows, and the report scores, ranks and counts exclusions without them and lists it under "Not ranked". `notRun` holds the frozen worksheet's `not run` providers, and `phase` the phase. The report summary (`summary-v3.json`) carries `phase`, `notRanked` and `notRun` for the site.

## Campaign v3 fixes after the dev pilot (phase 3)

The 20261109c pilot's failed fields are classified in [results/campaign-v3/pilot-diagnosis.md](../results/campaign-v3/pilot-diagnosis.md). The fixes, each with a regression test that fails on the earlier code:

- Bluesky `post` keys carry an accepted variant: the text as bsky.app's server-rendered page shows it, with a newline and the external link card's URI when the text lacks it (`blueskyServerText` in `src/v3/sources.ts`). Variants never enter the key hash.
- Mastodon and Bluesky `posted` ask for the date as the page shows it, not in UTC, and the key's `instants` let the grader accept the post's calendar day in any real zone, UTC−12 to UTC+14 (`zoneDays` in `src/v3/grading.ts`, `otherDays` on the date field). The gradability gate tests the day after the latest accepted day.
- Browserbase's Fetch follows no redirect by default: a 3xx `statusCode` is now `redirect-not-followed` with the status and absolute Location in the message the agent sees, not `empty`. Transport failures keep Node's cause code (`fetch failed (UND_ERR_CONNECT_TIMEOUT)`).
- `v3-rows.json` carries each attempt's answer-in-response check, and the report shows it next to the headline ("Answer in response") and per field ("Fields in response").
- `V3_RAW_RULES` also reads values inside markdown links, a date at the start of an ISO timestamp and the `9 Nov, 2026` form (`pageForms` in `src/raw/index.ts`). `V2_RAW_RULES` is unchanged.
