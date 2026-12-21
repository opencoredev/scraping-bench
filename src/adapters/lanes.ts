import type { Adapter, ProviderId, ToolOutcome } from '../core/types.ts';

/** Settle time asked of providers that document a post-load wait. Fixture data lands 800 ms to 2 s after load. */
export const TUNED_RENDER_WAIT_MS = 3000;
/**
 * Jina X-Timeout in seconds: Reader waits for network idle or this long. A scrape task allows two calls in
 * TRACK_LIMITS.scrape.ms (60 s), so two capped calls still leave time for the model turns.
 */
export const JINA_TUNED_TIMEOUT_S = 20;
/** Spider wait_for.idle_network timeout in seconds. Spider returns once the network is idle, at the latest after this. */
export const SPIDER_IDLE_NETWORK_S = 3;

/** What the tuned lane does about client-side JavaScript. */
export type JsRendering =
  | { readonly kind: 'requested'; readonly knob: string }
  | { readonly kind: 'not-offered'; readonly note: string };

/** How long the tuned request asks the provider to wait after load: a fixed delay, or until the network is idle (up to a cap, when one is sent). */
export type SettleWait =
  | { readonly kind: 'delay'; readonly ms: number }
  | { readonly kind: 'network-idle'; readonly capMs: number | null }
  | { readonly kind: 'provider-default' };

type Knobs = Readonly<Record<string, string | number | boolean>>;
/**
 * Effective tuned scrape request, as serialized. Keys are flattened: `a.b` for nested body fields,
 * `query:x` for query parameters, `header:X` for request headers. The default lane sends none of these.
 * `restatedDefaults` are sent too but equal the provider's documented default, so they are not tuning.
 */
export type ScrapeLane =
  | { readonly kind: 'tuned'; readonly knobs: Knobs; readonly restatedDefaults: Knobs; readonly js: JsRendering; readonly settle: SettleWait }
  | { readonly kind: 'unsupported'; readonly reason: string };

export const scrapeLanes = {
  string: { kind: 'tuned', knobs: { mainContentOnly: true, executeJS: true, waitUntil: 'networkidle' }, restatedDefaults: {}, js: { kind: 'requested', knob: 'executeJS' }, settle: { kind: 'network-idle', capMs: null } },
  firecrawl: { kind: 'tuned', knobs: { maxAge: 0, waitFor: TUNED_RENDER_WAIT_MS }, restatedDefaults: { onlyMainContent: true }, js: { kind: 'not-offered', note: 'The docs name no browser switch and do not say when a browser is used; waitFor adds wait time on top of Firecrawl\'s smart-wait.' }, settle: { kind: 'delay', ms: TUNED_RENDER_WAIT_MS } },
  jina: { kind: 'tuned', knobs: { 'header:X-No-Cache': 'true', 'header:X-Engine': 'browser', 'header:X-Respond-Timing': 'network-idle', 'header:X-Timeout': String(JINA_TUNED_TIMEOUT_S) }, restatedDefaults: {}, js: { kind: 'requested', knob: 'X-Engine: browser' }, settle: { kind: 'network-idle', capMs: JINA_TUNED_TIMEOUT_S * 1000 } },
  spider: { kind: 'tuned', knobs: { request: 'browser', readability: true, cache: false, 'wait_for.idle_network.timeout.secs': SPIDER_IDLE_NETWORK_S, 'wait_for.idle_network.timeout.nanos': 0 }, restatedDefaults: { filter_output_main_only: true }, js: { kind: 'requested', knob: 'request: browser' }, settle: { kind: 'network-idle', capMs: SPIDER_IDLE_NETWORK_S * 1000 } },
  scrapfly: { kind: 'tuned', knobs: { 'query:format': 'markdown:only_content', 'query:render_js': true, 'query:rendering_wait': TUNED_RENDER_WAIT_MS }, restatedDefaults: {}, js: { kind: 'requested', knob: 'render_js' }, settle: { kind: 'delay', ms: TUNED_RENDER_WAIT_MS } },
  linkup: { kind: 'tuned', knobs: { renderJs: true }, restatedDefaults: {}, js: { kind: 'requested', knob: 'renderJs' }, settle: { kind: 'provider-default' } },
  contextdev: { kind: 'tuned', knobs: { maxAgeMs: 0, 'sharedParams.mainContentOnly': true }, restatedDefaults: {}, js: { kind: 'not-offered', note: 'Fresh fetch and main-content filter only.' }, settle: { kind: 'provider-default' } },
  tinyfish: { kind: 'tuned', knobs: { ttl: 0 }, restatedDefaults: {}, js: { kind: 'not-offered', note: 'Cache bypass only.' }, settle: { kind: 'provider-default' } },
  exa: { kind: 'tuned', knobs: { maxAgeHours: 0 }, restatedDefaults: {}, js: { kind: 'not-offered', note: 'Live crawl instead of cached contents.' }, settle: { kind: 'provider-default' } },
  tavily: { kind: 'tuned', knobs: { extract_depth: 'advanced' }, restatedDefaults: {}, js: { kind: 'not-offered', note: 'Advanced extraction depth; no browser switch.' }, settle: { kind: 'provider-default' } },
  parallel: { kind: 'tuned', knobs: { 'advanced_settings.full_content': true, 'advanced_settings.fetch_policy.max_age_seconds': 600, 'advanced_settings.fetch_policy.disable_cache_fallback': true }, restatedDefaults: {}, js: { kind: 'not-offered', note: 'Full content from a fresh fetch.' }, settle: { kind: 'provider-default' } },
  browserbase: { kind: 'tuned', knobs: { allowRedirects: true }, restatedDefaults: {}, js: { kind: 'not-offered', note: 'Fetch API follows redirects; no browser session.' }, settle: { kind: 'provider-default' } },
  mrscraper: { kind: 'tuned', knobs: { 'query:browserRendering': true }, restatedDefaults: {}, js: { kind: 'requested', knob: 'browserRendering' }, settle: { kind: 'provider-default' } },
  brightdata: { kind: 'unsupported', reason: 'The adapter documents no tuned Web Unlocker option, so a tuned call would repeat the default request.' },
  you: { kind: 'unsupported', reason: 'The Contents API documents max_age (cache age) and crawl_timeout, but neither renders JavaScript, so there is no tuned rendering request to send.' },
  perplexity: { kind: 'unsupported', reason: 'No scrape endpoint.' },
} as const satisfies Record<ProviderId, ScrapeLane>;

/** A tuned scrape on a provider with no tuned options fails as unsupported, without a network call, instead of relabeling the default response. */
export function enforceScrapeLane(adapter: Adapter): Adapter {
  const lane: ScrapeLane = scrapeLanes[adapter.id];
  const scrape = adapter.scrape;
  if (lane.kind !== 'unsupported' || !scrape) return adapter;
  return {
    ...adapter,
    scrape: (args, ctx) => ctx.lane === 'tuned'
      ? Promise.resolve({ kind: 'error', error: 'unsupported', message: `Tuned scrape unsupported: ${lane.reason}`, status: null, ms: 0, billing: { usd: 0, basis: 'list-price', credits: null } } satisfies ToolOutcome)
      : scrape(args, ctx),
  };
}
