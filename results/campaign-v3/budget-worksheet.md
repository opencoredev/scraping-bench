# v3 affordability worksheet

Balances measured 2026-11-09 13:02 UTC with `scripts/balances-campaign-v2.mjs` (read-only probes; the Context.dev probe costs 1 credit). Raw values: [starting-balances.json](starting-balances.json). Free credits only, no purchases, keep 5% of every balance.

## Physical calls per task

v3 allows the agent 2 provider calls per task. The v2 worksheet reserved 3, because a raw-mode check could need its own request when the agent asked for a different URL. In v3 the scrape tool accepts only the task's page URL, so the "answer in response" check always reuses the agent's first call and never makes its own. The worst case is 2 physical calls per task.

## Reservation

With S admitted sources (S = 8 from the phase 1a checkpoint: App Store, Bluesky, crates.io, GitHub, HN, Mastodon, npm, Steam; Hugging Face and Shopify are added to S if phase 1b keeps them):

- dev pilot: 2 tasks × S × 2 calls
- one repair rerun of the pilot: the same again
- minimum viable core: 40 tasks × 2 calls = 80 calls; full core: 60 × 2 = 120 calls

| Provider | Balance | 5% floor | Usable | Worst case per call | Source of the bound | Calls needed (S = 8, 40 core) | Calls needed (60 core) | Verdict |
|---|---:|---:|---:|---|---|---:|---:|---|
| Firecrawl | 1,000 credits | 50 | 950 | 5 credits (default proxy `auto` can retry with stealth) | v2.1 config | 144 calls = 720 credits | 184 calls = 920 credits | run (fits the 60-task core within 950 credits) |
| Context.dev | 61,727 credits | 3,086 | 58,641 | 5 credits | v2.1 config | 144 | 184 | run |
| Linkup | $15.797 | $0.79 | $15.01 | $0.005 | v2.1 config | 144 | 184 | run |
| TinyFish | $3.60 wallet; Fetch is $0 per URL | 5% of daily grant | at most 950 Fetch/day | $0 | v2 worksheet | 144 | 184 | run |
| Browserbase | not exposed; v2.1 started at 814 requests and used 78 | 50 requests | about 686 | 1 request | v2.1 ledger | 144 | 184 | run |
| String | not exposed (no balance API) | n/a | unknown | $0.006 | v2.1 config | 144 | 184 | run; any billing error stops it and is reported |
| Spider | 1,133 credits | 57 | 1,076 | 200 credits | v2.1 config | 144 × 200 | 184 × 200 | not run: balance (about 5 worst-case calls) |
| Scrapfly | 41 credits | 15.45 (v2 floor) | 25 | 26 credits | v2.1 observed on retail | 144 × 26 | 184 × 26 | not run: balance (0 worst-case calls) |
| Jina | root 1,222,703 tokens; the signed v2 allowance governs and is lower | n/a | below 672,645 tokens before v2.1 use | 15,000 tokens (v2.1 budget) | v2.1 config | 144 × 15,000 | 184 × 15,000 | not run: balance |
| You.com | not probed | | | | | | | not run: further calls not authorized since v2 |

Eligible: Firecrawl, Context.dev, Linkup, TinyFish, Browserbase and String, six providers including two v2 top-tier scrape providers (Context.dev, String). The gate (at least 4 providers, at least one v2 top-tier scrape provider) passes.

Firecrawl is the tightest eligible provider. With S = 9 (Hugging Face kept, Shopify not), the pilot and repair need 72 calls and the 60-task core 120, so 192 calls or 960 credits, 10 over the usable 950: either the core is 58 tasks or the repair allowance covers 7 sources, decided in the preregistration. If phase 1b keeps Hugging Face and Shopify (S = 10), the pilot and repair need 80 calls, and only the 40-task core fits (160 calls, 800 credits); a 60-task core (200 calls, 1,000 credits) would not.

Spider and Scrapfly were v2 top-tier scrape providers; with these balances they can't be in v3 unless their free credits reset before the run. The worksheet is recomputed after phase 1a and again after the pilot.

## After phase 1b (2026-11-09)

Ten sources were admitted (S = 10). Pilot: 2 × 10 × 2 = 40 calls. Repair allowance: at most 20 calls (10 tasks). Core: 60 × 2 = 120. Total 180 worst-case calls; Firecrawl 900 credits against 950 usable. Every other eligible provider fits with more room.

## After the dev pilot (2026-11-09)

Balances re-measured 2026-11-09 18:18 UTC with the same script, run from /home/leo/web-bench (read-only probes; the Context.dev probe costs 1 credit). Raw values: [after-pilot-balances.json](after-pilot-balances.json). The pilot (run `wb-v3-20261109c-pilot`, 20 dev tasks, 19 eligible windows) is the only v3 spend in the shared wallet ledgers (`results/v3-wallets/`).

The table above stays the planner's input: `budget.ts` takes each provider's usable amount from it and subtracts everything the wallet ledger has reserved and settled, so the pilot is already counted there and is not subtracted twice.

Measured cost per physical call:

| Provider | Calls | Probe before → after | Billed per call | Harness ledger (signed) | Matrix bound per call | Notes |
|---|---:|---|---|---:|---|---|
| Firecrawl | 19 | 1,000 → 981 credits | 1 credit ($0.005) | $0.095 | 5 credits ($0.025) | probe and ledger agree: 19 credits |
| Context.dev | 22 | 61,727 → 61,704 credits | 1 credit ($0.0022), reported per call | $0.0484 | 5 credits ($0.011) | 23 credits used = 22 calls + this probe |
| Linkup | 23 (19 ok, 4 HTTP 400) | $15.797 → $15.778 | $0.001 per fetch; the 400s were not billed | $0.039 | $0.005 | the ledger keeps the $0.005 reservation on each 400 (billing unknown), $0.020 more than was billed |
| TinyFish | 22 (17 ok, 5 empty) | wallet $3.60 → $3.60 | $0 (Fetch, Hobby rate) | $0.022 (requests wallet, $0.001 per request) | $0.001 | counted against the 950-a-day grant |
| Browserbase | 30 (9 ok) | not exposed | $0.004 list price, not verifiable | $0.120 | $0.004 | no balance API; the usable 686 requests still rest on the v2.1 ledger |
| String | 19 | no balance API | reported $0.0003 (15 calls), $0.0015 (2), $0.003 (2); mean $0.00071 | $0.0135 | $0.006 | no call reached the bound |

Model spend: $1.30 at list price for 261 model calls over 114 attempts ($0.0114 per attempt); no attempt hit the model allowance. Deadlines: no attempt hit the 120 s task deadline; the slowest took 32.3 s (TinyFish), medians ranged from 3.2 s (String) to 12.5 s (Context.dev). The 120 s deadline can stay.

Worst case from here, with the per-call bounds (not the pilot's averages): the repair rerun of at most 10 pilot tasks is 20 calls, the 60-task core 120 calls. The controls call no provider.

| Provider | Usable left (worksheet usable − ledger) | Repair (20 calls) | 60-task core (120 calls) | Both | Verdict |
|---|---:|---:|---:|---:|---|
| Firecrawl | $4.655 (931 credits) | $0.50 (100 credits) | $3.00 (600 credits) | $3.50 (700 credits) | fits, 231 credits to spare |
| Context.dev | $128.96 | $0.22 | $1.32 | $1.54 | fits |
| Linkup | $14.97 | $0.10 | $0.60 | $0.70 | fits |
| TinyFish | 928 requests | 20 | 120 | 140 | fits (daily grant) |
| Browserbase | about 656 requests | 20 | 120 | 140 | fits, on the v2.1 balance |
| String | unknown | $0.12 | $0.72 | $0.84 | runs on its verdict; any billing error stops it |

`planProviders` (src/v3/budget.ts) on the current ledgers gives `run` for all six providers for both the repair phase and a 60-task core. The 60-task core plus the controls still fits every eligible provider above its 5% floor. At the measured rates the core would actually cost about 120 Firecrawl credits, 120 Context.dev credits and $0.12 of Linkup.
