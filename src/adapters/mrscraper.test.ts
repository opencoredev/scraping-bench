import { afterEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { mrscraper } from './mrscraper.ts';
const ctx = { lane: 'default', timeoutMs: 10000, signal: new AbortController().signal } as const;
const url = 'https://fixture.invalid/docs/page';
afterEach(() => mock.restoreAll());
function respond(response: Response) {
  mock.property(process, 'env', { ...process.env, MRSCRAPER_API_TOKEN: 'test-only-placeholder' });
  return mock.method(globalThis, 'fetch', async () => response);
}
const markdown = (body: string, headers: Record<string, string>) => new Response(body, { status: 200, headers: { 'content-type': 'text/markdown; charset=utf-8', ...headers } });

test('MrScraper returns Markdown and bills the token_usage header', async () => {
  const request = respond(markdown('# Page', { token_usage: '2', 'mrscraper-resolved-url': `${url}/` }));
  assert.ok(mrscraper.scrape);
  const result = await mrscraper.scrape({ url }, ctx);
  assert.equal(result.kind, 'ok');
  if (result.kind === 'ok') {
    assert.deepEqual(result.data, { track: 'scrape', markdown: '# Page', finalUrl: `${url}/` });
    assert.deepEqual(result.billing, { usd: 0.00196, basis: 'reported', credits: 2 });
  }
  const [target, init] = request.mock.calls[0]?.arguments ?? [];
  assert.equal(target, `https://api.mrscraper.com/?url=${encodeURIComponent(url)}&markdown=true&html=false`);
  assert.equal(init?.method, 'GET');
  assert.equal(new Headers(init?.headers).get('x-api-token'), 'test-only-placeholder');
});

test('Tuned lane always renders in a browser', async () => {
  const request = respond(markdown('# Page', { token_usage: '3' }));
  assert.ok(mrscraper.scrape);
  await mrscraper.scrape({ url }, { ...ctx, lane: 'tuned' });
  assert.equal(new URL(String(request.mock.calls[0]?.arguments[0])).searchParams.get('browserRendering'), 'true');
});

test('A provider 502 fails the call as http-5xx', async () => {
  respond(Response.json({ success: false, message: 'Something failed on our side.', data: null, error: 'internal' }, { status: 502 }));
  assert.ok(mrscraper.scrape);
  const result = await mrscraper.scrape({ url }, ctx);
  assert.equal(result.kind, 'error');
  if (result.kind === 'error') { assert.equal(result.error, 'http-5xx'); assert.equal(result.status, 502); }
});
