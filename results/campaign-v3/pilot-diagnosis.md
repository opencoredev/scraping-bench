# v3 dev pilot diagnosis: campaign 20261109c

Run `wb-v3-20261109c-pilot`: 20 dev tasks, 6 providers, 19 eligible windows (`appstore/6756442328` was `page-lag`), 114 attempts, 116 failed fields. Every failed field was checked against the window's live key (rebuilt from the stored oracle bodies), the provider's stored first response, `gradeRaw(expected, data, V3_RAW_RULES)` and the stored model reply. No provider or model was called for this diagnosis.

Causes: (a) provider: the response lacks the value, is empty, blocked, an error or an un-rendered JS shell; (b) model: the value is in the response but the answer is wrong or null; (b, instruction) the same, caused by our instruction; (c) instruction or grading: right in substance, graded wrong; (d) harness or adapter.

| Provider | Failed fields | (a) provider | (b) model | (b) from our instruction | (c) grading | (d) harness |
|---|---:|---:|---:|---:|---:|---:|
| contextdev | 6 | 3 | 2 | 0 | 1 | 0 |
| string | 7 | 4 | 1 | 0 | 2 | 0 |
| firecrawl | 15 | 12 | 2 | 1 | 0 | 0 |
| linkup | 26 | 22 | 2 | 0 | 2 | 0 |
| browserbase | 34 | 27 | 1 | 0 | 0 | 6 |
| tinyfish | 28 | 24 | 2 | 0 | 2 | 0 |
| total | 116 | 92 | 10 | 1 | 7 | 6 |

## (c) and (d) cases, and the instruction case

- (c) contextdev, `bluesky/…3mztslhuahc2o` post: answered the post text followed by `https://youtu.be/tyNQCpY9duA`. bsky.app's server-rendered `<p id="bsky_post_text">` is the text, a newline and the external link card's URI (seen in the harness's own no-JS render); the grader accepted only the bare text.
- (c) linkup, `bluesky/…3mztslhuahc2o` post: same, newlines collapsed.
- (c) linkup, `bluesky/…3mzsrpaquk22r` post: same, card URI `https://greerjacksonbooks.substack.com/p/joyfinding`.
- (c) tinyfish, `bluesky/…3mztslhuahc2o` post: same, newlines kept.
- (c) tinyfish, `bluesky/…3mzsrpaquk22r` post: same.
- (c) string, `bluesky/…3mztslhuahc2o` post: String returned the page's JSON-LD; the answer is the same text plus card URI.
- (c) string, `bluesky/…3mzsrpaquk22r` post: same.
- (d) browserbase, `appstore/288419283` version, seller, genre: both calls came back blank with Browserbase's HTTP 200 envelope. The page redirects (`/us/app/id288419283` to `/us/app/radarscope/id288419283`, recorded at screening) and Fetch's `allowRedirects` defaults to false. The adapter dropped the response's `statusCode` and `headers` and called it `empty`, so the agent never saw the redirect or its target, which the allowlist accepts.
- (d) browserbase, `shopify/limelight.pk/r194801-fre-091` title, options, sku: the same (`limelight.pk` to `www.limelight.pk`). The 3xx reading is inferred: these are the only two pilot tasks with recorded redirect targets, both static, both fine for every other provider, and the adapter kept nothing that would show the status.
- (b, instruction) firecrawl, `mastodon/skastodon.com/117583231739831030` posted: the instruction asked for the date "in UTC"; Firecrawl's page showed `Nov 08, 2026, 05:42 PM` with no zone, and the model answered null, saying it could not convert to UTC. Six core tasks have the same field, and one (`nfld.me`, 00:44 UTC) is on the previous day in US zones.

## The (b) model cases (not fixed)

- `shopify/chiikawamarket.jp/4570189213189` vendor and SKU, 5 providers: the page shows the vendor as a bare line under the title and the SKU after `製品番号:` ("product number"); the model answered null. String passed because its response also carried JSON-LD with `"sku"` and `"brand"`.
- string, `mastodon/skastodon.com/…` display name: the page title has `Arcanasphere (Andrew Glyph)`; the model answered `Andrew Glyph`.

## Errors: status, body and whether we caused them

| Provider | Class (count) | Status and body | Our request? |
|---|---|---|---|
| browserbase | `empty` (16) | 4 on the two redirecting pages above: (d). 12 on crates.io, Mastodon and Bluesky, all JS-rendered apps; Fetch runs no JavaScript and the shell converts to blank markdown: (a) | Only the 4 redirect cases are ours, as a mislabel; the request matches the matrix (`url`, `format: markdown`) |
| browserbase | `network` (2) | `fetch failed` after 10.49 s, both times; the retry reached the API 0.9 s later (`github/animate-css`, `npm/@webassemblyjs`). 10.49 s matches Node's 10 s connect timeout, but the adapter kept no cause code, so it can't be proven | Not the request content. Possibly our client's connect timeout to the Browserbase API; the next calls connected. Now recorded (fix 3) |
| browserbase | `http-4xx` (3) | Fetch reported the target's `statusCode` 403 on npmjs.com (`Target HTTP error`), Cloudflare-protected pages labelled `protected` | No: the target refused Browserbase |
| linkup | `http-4xx` (4) | HTTP 400 `{"error":{"code":"FETCH_TARGET_NOT_FOUND","message":"The target URL was not found"}}` on both crates.io tasks, both calls | No: the request is `{url}` only, as the matrix says; crates.io answers not-found to Linkup's fetcher. Linkup's balance shows the 400s were not billed |
| tinyfish | `empty` (5) | 200 with `errors[0].error = "empty_content"`: crates.io (4) and Mastodon (1), JS apps | No |

## What the (a) failures are

- JS-rendered fields missing for providers that don't render: GitHub's latest release tag and language (both repos, everyone except Context.dev; the sidebar loads by JavaScript), crates.io (Firecrawl, Linkup, TinyFish, Browserbase), Mastodon and Bluesky (Linkup, TinyFish, Browserbase).
- Firecrawl's default `onlyMainContent` (the matrix row records that its API default is on): the registry headers and sidebars are cut, so npm and Hugging Face licenses, crates.io versions and license, and Hugging Face library are absent although the README is there. Of Firecrawl's 9 identifier misses (13 of 22 right), 7 are this, 1 is GitHub's JS-loaded release tag and 1 is the Shopify SKU (b).
- Rate limits: Context.dev got HN's "Sorry, we're not able to serve your requests this quickly" for `hn/50416263`.
- TinyFish's boilerplate removal dropped the HN story row and the npm sidebar.

## Fixes (all checked offline)

1. Bluesky post (c): the oracle adds the server-rendered form (text, newline, card URI, when the text lacks it) as an accepted variant; the key hash is unchanged.
2. Post date (b from instruction): Mastodon and Bluesky `posted` now ask for "the date the post was published, as the page shows it", and the grader accepts the post's calendar day in any real zone (UTC−12 to UTC+14, so the UTC day and one or both neighbours). Calendar dates such as Steam's release day stay exact.
3. Browserbase (d): a 3xx `statusCode` is reported as `redirect-not-followed` with its status and absolute Location, which the agent can request. A transport failure keeps its cause code (`fetch failed (UND_ERR_CONNECT_TIMEOUT)`).
4. Answer in response: `v3-rows.json` and the report now carry each attempt's raw check (results.jsonl already had it). The pilot report shows it: [REPORT-v3.md](../wb-v3-20261109c-pilot/report/REPORT-v3.md).
5. The raw check missed values that were in the response; under the v3 rules only (v2 unchanged) it now reads values inside markdown links (`[Apache-2.0](…) OR [MIT](…)`), dates at the start of ISO timestamps, and `9 Nov, 2026`. On the pilot's stored responses this changes 9 raw verdicts, all from absent to present (crates.io licenses, Steam release dates, a JSON-LD timestamp, a linked Bluesky post).

Regrading the stored pilot answers with fixes 1 and 2 (no new calls) changes 7 fields and 6 attempts, all Bluesky posts: contextdev 16 → 17, string 14 → 16, tinyfish 5 → 7, linkup 8 (its other Bluesky fields were absent), firecrawl 10, browserbase 6. The Firecrawl date null and the Browserbase redirects need a rerun to show the fix.

## Raw-check limits that remain

- Short common words count as present anywhere: `CSS` (GitHub language) in a description, `transformers` (Hugging Face library) in prose. These are (a) failures with a raw "present".
- JSON-escaped text (`\n` inside String's JSON-LD) is not matched for multi-line text fields.
- The check reads the first call only, as the plan says. When the first call lacked the values and the second had them (Context.dev on `appstore/288419283`, and on `hn/50414215`, where the first call got HN's rate-limit page), "answer in response" says absent although the agent answered from its second call.
