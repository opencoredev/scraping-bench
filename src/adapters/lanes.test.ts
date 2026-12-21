import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import type { CallContext, Lane, ProviderId } from '../core/types.ts';
import { adapters } from './index.ts';
import { scrapeLanes, TUNED_RENDER_WAIT_MS } from './lanes.ts';
import { TRACK_LIMITS } from '../run/config.ts';

const keys = ['STRING_API_KEY', 'FIRECRAWL_API_KEY', 'JINA_API_KEY', 'SPIDER_API_KEY', 'SCRAPFLY_API_KEY', 'LINKUP_API_KEY', 'CONTEXT_DEV_API_KEY', 'TINYFISH_API_KEY', 'EXA_API_KEY', 'TAVILY_API_KEY', 'PARALLEL_API_KEY', 'BROWSERBASE_API_KEY', 'BRIGHTDATA_API_KEY', 'BRIGHTDATA_UNLOCKER_ZONE', 'YDC_API_KEY', 'MRSCRAPER_API_TOKEN'];
for (const key of keys) process.env[key] = `test-${key.toLowerCase()}`;
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

type Sent = Record<string, string>;
function flatten(value: unknown, prefix: string, out: Sent): void {
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) for (const [k, v] of Object.entries(value)) flatten(v, prefix ? `${prefix}.${k}` : k, out);
  else out[prefix] = typeof value === 'string' ? value : JSON.stringify(value);
}
type Wire = { method: string; url: string; headers: Record<string, string>; body: string | null };
/** Serializes one scrape the way the provider would receive it. The stand-in answers 400, so no response parsing is involved. */
async function sent(provider: ProviderId, lane: Lane): Promise<{ calls: number; request: Sent; wire: Wire[]; outcome: Awaited<ReturnType<NonNullable<typeof adapters[ProviderId]['scrape']>>> }> {
  const request: Sent = {};
  const wire: Wire[] = [];
  let calls = 0;
  globalThis.fetch = async (input, init) => {
    calls++;
    const url = new URL(input instanceof Request ? input.url : String(input));
    for (const [k, v] of url.searchParams) request[`query:${k}`] = v;
    for (const [k, v] of new Headers(init?.headers)) request[`header:${k}`] = v;
    if (typeof init?.body === 'string') flatten(JSON.parse(init.body), '', request);
    wire.push({ method: init?.method ?? 'GET', url: url.href, headers: Object.fromEntries(new Headers(init?.headers)), body: typeof init?.body === 'string' ? init.body : null });
    return new Response('{"error":"stand-in"}', { status: 400, headers: { 'content-type': 'application/json' } });
  };
  const scrape = adapters[provider].scrape;
  assert.ok(scrape, `${provider} has scrape`);
  const ctx: CallContext = { lane, timeoutMs: 5000, signal: new AbortController().signal };
  const outcome = await scrape({ url: 'https://fixture.invalid/r/demo/spa/react-mount' }, ctx);
  return { calls, request, wire, outcome };
}
const lookup = (request: Sent, knob: string) => request[knob.startsWith('header:') ? knob.toLowerCase() : knob];

const tunedProviders = ['string', 'firecrawl', 'jina', 'spider', 'scrapfly', 'linkup', 'contextdev', 'tinyfish', 'exa', 'tavily', 'parallel', 'browserbase', 'mrscraper'] as const satisfies readonly ProviderId[];
test('every provider with tuned scrape knobs is serialization-tested', () => {
  assert.deepEqual(Object.entries(scrapeLanes).filter(([, l]) => l.kind === 'tuned').map(([id]) => id).sort(), [...tunedProviders].sort());
});
for (const provider of tunedProviders) {
  const lane = scrapeLanes[provider];
  test(`${provider} tuned scrape serializes every declared knob and the default lane sends none`, async () => {
    const tuned = await sent(provider, 'tuned');
    const plain = await sent(provider, 'default');
    assert.equal(tuned.calls, 1);
    const declared: Record<string, string | number | boolean> = { ...lane.knobs, ...lane.restatedDefaults };
    for (const [knob, value] of Object.entries(declared)) {
      assert.equal(lookup(tuned.request, knob), typeof value === 'string' ? value : JSON.stringify(value), `${provider} tuned ${knob}`);
      assert.notEqual(lookup(plain.request, knob), lookup(tuned.request, knob), `${provider} default must not send tuned ${knob}`);
    }
    // Nothing undeclared: every field the tuned lane changes is in the lane table, so the manifest records it.
    const changed = Object.keys(tuned.request).filter(k => tuned.request[k] !== plain.request[k]).sort();
    assert.deepEqual(changed, Object.keys(declared).map(k => k.startsWith('header:') ? k.toLowerCase() : k).sort(), `${provider} tuned changes`);
  });
}

test('browser rendering is requested where the provider documents a switch', () => {
  const requested = Object.entries(scrapeLanes).filter(([, l]) => l.kind === 'tuned' && l.js.kind === 'requested').map(([id]) => id).sort();
  assert.deepEqual(requested, ['jina', 'linkup', 'mrscraper', 'scrapfly', 'spider', 'string']);
  assert.equal(scrapeLanes.firecrawl.knobs.waitFor, TUNED_RENDER_WAIT_MS);
  assert.equal(scrapeLanes.scrapfly.knobs['query:rendering_wait'], TUNED_RENDER_WAIT_MS);
});

// SCB-15 D13: each browser-capable provider's documented generic wait, nothing page-specific.
test('String, Jina and Spider tuned scrapes send their documented settle waits', async () => {
  assert.equal((await sent('string', 'tuned')).request.waitUntil, 'networkidle');
  const jina = (await sent('jina', 'tuned')).request;
  assert.equal(jina['header:x-respond-timing'], 'network-idle');
  assert.equal(jina['header:x-timeout'], '20');
  const spider = (await sent('spider', 'tuned')).request;
  assert.equal(spider['wait_for.idle_network.timeout.secs'], '3');
  assert.equal(spider['wait_for.idle_network.timeout.nanos'], '0');
  assert.deepEqual([scrapeLanes.string.settle, scrapeLanes.jina.settle, scrapeLanes.spider.settle], [{ kind: 'network-idle', capMs: null }, { kind: 'network-idle', capMs: 20_000 }, { kind: 'network-idle', capMs: 3_000 }]);
  assert.deepEqual([scrapeLanes.firecrawl.settle, scrapeLanes.scrapfly.settle], [{ kind: 'delay', ms: 3000 }, { kind: 'delay', ms: 3000 }]);
});

test('every tuned wait fits the scrape deadline at the maximum number of calls', () => {
  for (const [id, lane] of Object.entries(scrapeLanes)) {
    if (lane.kind !== 'tuned') continue;
    const waitMs = lane.settle.kind === 'delay' ? lane.settle.ms : lane.settle.kind === 'network-idle' ? lane.settle.capMs ?? 0 : 0;
    assert.ok(waitMs * TRACK_LIMITS.scrape.calls < TRACK_LIMITS.scrape.ms, `${id} wait ${waitMs} ms`);
  }
});

test('provider defaults sent explicitly are not counted as tuning', () => {
  assert.deepEqual(scrapeLanes.firecrawl.restatedDefaults, { onlyMainContent: true });
  assert.deepEqual(scrapeLanes.spider.restatedDefaults, { filter_output_main_only: true });
  assert.equal('onlyMainContent' in scrapeLanes.firecrawl.knobs, false);
  assert.equal('filter_output_main_only' in scrapeLanes.spider.knobs, false);
});

// Exact default requests captured from main (audit-2-repro/cap-main.json), with this file's test credentials.
const fixtureUrl = 'https://fixture.invalid/r/demo/spa/react-mount';
const mainDefaults: Record<'string' | 'jina' | 'spider', Wire> = {
  string: { method: 'POST', url: 'https://request.usestring.ai/v1/fetch', headers: { accept: 'text/markdown', authorization: 'Bearer test-string_api_key', 'content-type': 'application/json' }, body: `{"url":"${fixtureUrl}","format":"markdown"}` },
  jina: { method: 'GET', url: `https://r.jina.ai/${fixtureUrl}`, headers: { accept: 'application/json', authorization: 'Bearer test-jina_api_key', 'x-token-budget': '5000' }, body: null },
  spider: { method: 'POST', url: 'https://api.spider.cloud/scrape', headers: { accept: 'application/json', authorization: 'Bearer test-spider_api_key', 'content-type': 'application/json' }, body: `{"url":"${fixtureUrl}","return_format":"markdown","limit":1}` },
};
for (const provider of ['string', 'jina', 'spider'] as const) {
  test(`${provider} default scrape request is byte-identical to main`, async () => {
    assert.deepEqual((await sent(provider, 'default')).wire, [mainDefaults[provider]]);
  });
}

test('default scrape requests are unchanged for String, Firecrawl and Scrapfly', async () => {
  assert.deepEqual(Object.keys((await sent('string', 'default')).request).filter(k => !k.startsWith('header:')).sort(), ['format', 'url']);
  assert.deepEqual(Object.keys((await sent('firecrawl', 'default')).request).filter(k => !k.startsWith('header:')).sort(), ['formats', 'url']);
  assert.deepEqual(Object.keys((await sent('scrapfly', 'default')).request).sort(), ['header:accept', 'query:format', 'query:key', 'query:retry', 'query:url']);
});

for (const provider of ['brightdata', 'you'] as const) {
  test(`${provider} tuned scrape is unsupported and never relabels the default request`, async () => {
    const tuned = await sent(provider, 'tuned');
    assert.equal(tuned.calls, 0);
    assert.equal(tuned.outcome.kind, 'error');
    if (tuned.outcome.kind === 'error') { assert.equal(tuned.outcome.error, 'unsupported'); assert.equal(tuned.outcome.billing.usd, 0); }
    assert.equal((await sent(provider, 'default')).calls, 1);
  });
}
