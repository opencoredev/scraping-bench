# v3 budget: after the core (2026-11-12)

This note belongs with [budget-worksheet.md](budget-worksheet.md). It is a separate file because the worksheet is a frozen input of campaign 20261109e (`FREEZE_INPUTS` in src/v3/freeze.ts): changing its bytes would make `npm run v3 -- report --campaign 20261109e` refuse to run. Fold it into the worksheet when the next campaign is frozen.

Browserbase's real free quota ran out on 2026-11-09 during the 20261109e core run. From 21:08:55 UTC on, every Browserbase Fetch call got HTTP 402 Payment Required: 102 refused calls in `wb-v3-20261109e-core/calls.jsonl`. Before the stop, v3 had sent Browserbase 41 requests: 30 in the 20261109c pilot and 11 in the core (7 tasks).

The worksheet's estimate was wrong. It put Browserbase's usable balance at about 686 requests, from the v2.1 ledger (814 at the start of v2.1, 78 used), because Browserbase exposes no balance. The shared wallet in `results/v3-wallets/` counted 143 dispatches against it and still showed about 543 requests left when the API refused payment. A request wallet for a provider without a balance API is a ceiling on what the harness will spend, not evidence that the provider will serve that many requests.

The core report lists Browserbase under "Not ranked" as a billing stop and computes everything else without it (measure/v3.ts, `notRanked` in v3-rows.json). Any future v3 run with Browserbase needs a fresh quota, measured before the run, not the v2.1 figure.
