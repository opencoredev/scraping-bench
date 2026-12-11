# v3.1 affordability worksheet

Measured at: 2026-11-25T05:18:23Z

Balances read 2026-11-25 05:18 UTC on ms-a2 with free read-only endpoints (Firecrawl `/v2/team/credit-usage`, Linkup `/v1/credits/balance`, TinyFish `/v1/wallet`, Spider `/data/credits`, Scrapfly `/account`, Jina's key dashboard, Browserbase `/v1/projects/{id}/usage`). Raw values: [balances-20261125.json](balances-20261125.json). Context.dev's balance probe costs 1 credit, so it was not run; its row is the 2026-11-09 after-pilot probe minus the core's ledgered calls. String, Browserbase (Fetch quota) and You.com expose no balance. Free credits only, no purchases, keep 5% of every balance.

The planner subtracts only wallet spend recorded after the time above, since these balances already include everything spent before it.

## What a v3.1 core needs

v3.1 runs each provider in raw mode (one harness call per task, graded with no model) and in agent mode (3 runs that replay the raw call's response), on two lanes: the default lane and the provider's recommended lane where its docs recommend something beyond defaults (String, Linkup, Context.dev). The window's physical-call allowance stays 2 calls per task per lane, so the worst case is 60 tasks × 2 calls per lane. Expected use is about 1 call per task per lane.

| Provider | Balance | 5% floor | Usable | Worst case per call | Source of the bound | Lanes | Calls needed (60 core, worst case) | Verdict |
|---|---:|---:|---:|---|---|---:|---:|---|
| Firecrawl | 924 credits (resets 2026-12-02) | 46 | 878 | 5 credits | settings matrix | 1 | 120 calls = 600 credits | run (fits: 175 worst-case calls) |
| Context.dev | about 61,640 credits (ledger estimate) | 3,082 | 58,558 | 5 credits | settings matrix | 2 | 240 calls = 1,200 credits | run |
| Linkup | $20.00 | $1.00 | $19.00 | $0.005 | settings matrix | 2 | 240 calls = $1.20 | run |
| TinyFish | $3.60 wallet; Fetch is $0 per URL up to 1,000 a day | 50 a day | at most 950 Fetch/day | $0 | v2 worksheet | 1 | 120 | run |
| Browserbase | not exposed; free Fetch quota ran out 2026-11-09 (HTTP 402); reset not verified | 50 requests | about 950 | 1 request | free tier, unverified | 1 | 120 | run; the first billing or quota refusal stops it and marks it incomplete |
| String | not exposed; $20 a month of benchmark credit from String, about $0.05 used in v3 | n/a | unknown | $0.006 | settings matrix | 2 | 240 calls = $1.44 | run; the first billing or quota refusal stops it and marks it incomplete |
| Spider | 1,133 credits | 57 | 1,076 | 200 credits | v2.1 config | 2 | 240 × 200 = 48,000 credits | not run: balance (about 5 worst-case calls) and no v3 settings-matrix row |
| Scrapfly | 1,000 credits (reset; period ends 2026-12-17) | 50 | 950 | 26 credits | v2.1 observed on retail | 2 | 240 × 26 = 6,240 credits | not run: balance (36 worst-case calls) and no v3 settings-matrix row |
| Jina | 1,222,703 trial tokens | 61,135 | 1,161,568 | 15,000 tokens | v2.1 config | 2 | 240 × 15,000 = 3,600,000 tokens | not run: balance (77 worst-case calls) and no v3 settings-matrix row |
| You.com | not exposed | | | | | | | not run: further calls not authorized since v2, and no v3 settings-matrix row |
| Exa | no account | | | | | | | not run: no account (signup blocked by a captcha) |
| Tavily | no account | | | | | | | not run: no account (signup blocked by a captcha) |
| Bright Data | no account | | | | | | | not run: no account (signup asked for a ZIP-code form) |
| Perplexity | no account | | | | | | | not run: no account (signup blocked by a captcha) |
