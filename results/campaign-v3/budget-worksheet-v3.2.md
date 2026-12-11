# v3.2 affordability worksheet

Measured at: 2026-11-25T10:26:37Z

Balances read 2026-11-25 10:26 UTC on ms-a2 with free read-only endpoints, after campaign 20261125's core run (Firecrawl `/v2/team/credit-usage`, Linkup `/v1/credits/balance`, TinyFish `/v1/wallet`, Spider `/data/credits`, Scrapfly `/account`, Jina's key dashboard, Browserbase `/v1/projects/{id}/usage`). Raw values: [balances-20261125b.json](balances-20261125b.json). Context.dev's balance probe costs 1 credit, so it was not run; its row is the v3.1 estimate minus the 118 credits campaign 20261125 ledgered. String, Browserbase (Fetch quota) and You.com expose no balance. Free or sponsored credits only, no purchases, keep 5% of every balance.

The planner subtracts only wallet spend recorded after the time above, since these balances already include everything spent before it.

## What changed from v3.1

v3.2 adds settings-matrix rows for Spider, Scrapfly and Jina, and follows redirects on Browserbase Fetch. Spider, Scrapfly and Jina have rows but stay not run: none has the credit for a core, and v3 has no code path that runs them.

## What a v3.2 core needs

The same as v3.1: raw mode plus 3 agent runs that replay the raw response, on the default lane and on the provider's recommended lane where it sends something more (String, Linkup, Context.dev). The worst case is 60 tasks x 2 physical calls per lane; expected use is about 1 call per task per lane.

| Provider | Balance | 5% floor | Usable | Worst case per call | Source of the bound | Lanes | Calls needed (60 core, worst case) | Verdict |
|---|---:|---:|---:|---|---|---:|---:|---|
| Firecrawl | 866 credits (resets 2026-12-02) | 43 | 823 | 5 credits | settings matrix | 1 | 120 calls = 600 credits | run (fits: 164 worst-case calls) |
| Context.dev | about 61,520 credits (ledger estimate) | 3,076 | 58,444 | 5 credits | settings matrix | 2 | 240 calls = 1,200 credits | run |
| Linkup | $19.71 | $0.99 | $18.72 | $0.005 | settings matrix | 2 | 240 calls = $1.20 | run |
| TinyFish | $3.60 wallet; Fetch is $0 per URL up to 1,000 a day | 50 a day | at most 950 Fetch/day | $0 | v2 worksheet | 1 | 120 | run |
| Browserbase | not exposed; 1,000 free Fetch calls a month, 63 used by campaign 20261125 with no refusal | 50 requests | about 880 | 1 request | free tier | 1 | 120 | run; the first billing or quota refusal stops it and marks it incomplete |
| String | not exposed; $20 a month of benchmark credit from String, at most about $0.21 used in v3 | n/a | unknown | $0.006 | settings matrix | 2 | 240 calls = $1.44 | run; the first billing or quota refusal stops it and marks it incomplete |
| Spider | 1,133 credits | 57 | 1,076 | 200 credits | settings matrix (v2.1 bound) | 1 | 120 x 200 = 24,000 credits | not run: balance (about 5 worst-case calls); v3.2 matrix row added, Leo is asking Spider for credits |
| Scrapfly | 1,000 credits (period ends 2026-12-17) | 50 | 950 | 26 credits | settings matrix (v2.1 bound) | 1 | 120 x 26 = 3,120 credits | not run: balance (36 worst-case calls); v3.2 matrix row added, Leo is asking Scrapfly for credits |
| Jina | 1,222,703 trial tokens | 61,135 | 1,161,568 | 15,000 tokens | settings matrix (v2.1 bound) | 1 | 120 x 15,000 = 1,800,000 tokens | not run: balance (77 worst-case calls); v3.2 matrix row added, Leo is asking Jina for credits |
| You.com | not exposed | | | | | | | not run: further calls not authorized since v2, and no v3 settings-matrix row |
| Exa | no account | | | | | | | not run: no account (signup blocked by a captcha) |
| Tavily | no account | | | | | | | not run: no account (signup blocked by a captcha) |
| Bright Data | no account | | | | | | | not run: no account (signup asked for a ZIP-code form) |
| Perplexity | no account | | | | | | | not run: no account (signup blocked by a captcha) |
