import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import { burstGuard, burstPlan, httpCall, runBurst, startMockProvider } from './burst.ts';
import { roadmapSchema } from './cli.ts';
import { classifyDrift, fetchLive, type Fetcher } from './drift.ts';
import { sampleRows } from './fixtures.ts';
import { classifyFreshness, startRotationServer, tokenFor, windowAt } from './freshness.ts';
import { bodyIntegrity, checkJson } from './json.ts';
import { checkFidelity, firstMarkdownH1, headingFidelity } from './markdown.ts';
import { manifestSchema, outcomeRowSchema, type ExpansionKind, type OutcomeRow, type TaskOf } from './schema.ts';
import { v21Tasks } from './tasks.ts';
import { quantiles, summarizeLatency, timedFetch } from './telemetry.ts';
import { detectBlock } from './text.ts';
import { buildReport, liveLookup, verifyApiFetch, verifyHardened, verifyMarkdownStructure, verifyPdf } from './verify.ts';

function task<K extends ExpansionKind>(id: string, kind: K): TaskOf<K> {
  const found = v21Tasks.tasks.find((t): t is TaskOf<K> => t.id === id && t.kind === kind);
  if (!found) throw new Error(`no ${kind} task ${id}`);
  return found;
}
const row = (overrides: Partial<z.input<typeof outcomeRowSchema>> & { markdown?: string }): OutcomeRow => outcomeRowSchema.parse({
  taskId: 'x', provider: 'fake', lane: 'default', startedAt: '2026-10-27T12:00:00.000Z',
  outcome: { kind: 'ok', ms: 100, billing: { usd: 0, basis: 'list-price', credits: null }, data: { track: 'scrape', markdown: overrides.markdown ?? '', finalUrl: null } },
  telemetry: { firstByte: { kind: 'unavailable', reason: 'test' }, executionPath: { kind: 'unknown' } }, answer: { kind: 'none' }, ...overrides,
});

test('manifest and roadmap validate against their schemas, and every retail target is marked live-unverified', async () => {
  const manifest = manifestSchema.parse(v21Tasks);
  const retail = manifest.tasks.filter(t => t.kind === 'hardened');
  assert.deepEqual(new Set(retail.map(t => t.kind === 'hardened' && t.retailer)), new Set(['saks', 'gucci', 'nordstrom', 'walmart', 'homedepot', 'lowes', 'amazon']));
  assert.ok(retail.every(t => t.live.kind === 'unverified'));
  const roadmap = roadmapSchema.parse(JSON.parse(await readFile(new URL('./roadmap.json', import.meta.url), 'utf8')));
  assert.ok(roadmap.tracks.some(t => t.id === 'burst-concurrency50' && t.state === 'scaffold'));
});

test('hardened: real product body passes; challenge pages that repeat the product name do not', () => {
  const amazon = task('v21-hardened-amazon-js-good-parts', 'hardened');
  const body = `# JavaScript: The Good Parts\nby Douglas Crockford\n${'Body text about the language. '.repeat(60)}\nPublisher: O'Reilly Media\nISBN-13: 978-0596517748`;
  assert.equal(verifyHardened(amazon, body, null).verdict, 'pass');
  const captcha = "# JavaScript: The Good Parts\nSorry, we just need to make sure you're not a robot.\nEnter the characters you see below";
  assert.equal(verifyHardened(amazon, captcha, null).verdict, 'blocked');
  assert.equal(verifyHardened(amazon, `${body}\nEnter the characters you see below`, null).verdict, 'ambiguous-block');
  // An ISBN that only appears inside a link target is not main content.
  assert.equal(verifyHardened(amazon, `${'Body text about the language. '.repeat(60)}\nDouglas Crockford O'Reilly Media [buy](https://x.test/978-0596517748)`, null).verdict, 'fail');
  assert.deepEqual(detectBlock('Robot or human? Activate and hold the button').map(s => s.vendor), ['walmart', 'perimeterx']);
  assert.equal(detectBlock('A regular product page about drills.').length, 0);
});

test('api-fetch: strict JSON passes; fenced/escaped Markdown is mangled; HTML is not-json; truncated JSON is malformed', () => {
  const npm = task('v21-api-npm-pnpm-latest', 'api-fetch');
  const good = JSON.stringify({ name: 'pnpm', version: '12.15.0', bin: { pnpm: 'bin/pnpm.cjs' } });
  assert.equal(verifyApiFetch(npm, row({}), good).verdict, 'pass');
  const mangled = verifyApiFetch(npm, row({}), '```json\n{"name": "pnpm", "version": "12.15.0", "bin": {"pnpm": "bin/pnpm.cjs"}}\n```');
  assert.equal(mangled.verdict, 'mangled');
  assert.equal(mangled.metrics.lenientPass, true);
  assert.equal(verifyApiFetch(npm, row({}), '<!doctype html><p>blocked</p>').verdict, 'not-json');
  assert.equal(verifyApiFetch(npm, row({}), '{"name": "pnpm", "version": ').verdict, 'malformed');
  assert.equal(verifyApiFetch(npm, row({}), JSON.stringify({ name: 'pnpm', version: 12.15, bin: {} })).verdict, 'fail');
  assert.equal(bodyIntegrity('{"a": “b”}').kind, 'mangled');
});

test('api-fetch: a native 404 error body and GraphQL partial errors are checked as JSON', () => {
  const missing = task('v21-api-github-missing-repo', 'api-fetch');
  const errorRow = row({ outcome: { kind: 'error', error: 'http-4xx', status: 404, message: 'HTTP 404', ms: 90, billing: { usd: 0, basis: 'list-price', credits: null }, nativeErrorBody: JSON.stringify({ message: 'Not Found', documentation_url: 'https://docs.github.com/rest' }) } });
  assert.equal(verifyApiFetch(missing, errorRow, errorRow.outcome.kind === 'error' ? errorRow.outcome.nativeErrorBody ?? '' : '').verdict, 'pass');
  const graphql = task('v21-api-graphql-partial-error', 'api-fetch');
  const sample = sampleRows(new Date()).find(r => r.taskId === graphql.id);
  assert.ok(sample?.outcome.kind === 'ok' && sample.outcome.data.track === 'scrape');
  assert.equal(verifyApiFetch(graphql, sample, sample.outcome.data.markdown).verdict, 'pass');
});

test('markdown structure: the v2 Typer miss is title-substituted; raw presence and exact extraction are graded apart', () => {
  const typer = task('v21-md-typer-contributing', 'markdown-structure');
  assert.deepEqual(headingFidelity({ markdown: '# Development - Contributing - Typer\n', expectedH1: typer.expectedH1, documentTitle: typer.documentTitle }), { fidelity: 'title-substituted', got: 'Development - Contributing - Typer' });
  assert.equal(firstMarkdownH1('```\n# not a heading\n```\nRetrieve a batch\n===\n'), 'Retrieve a batch');
  assert.equal(firstMarkdownH1('# Retrieve a batch [¶](#retrieve)\n'), 'Retrieve a batch');
  const result = verifyMarkdownStructure(typer, { evaluation: { kind: 'agent', model: 'claude-haiku-5-5' }, answer: { kind: 'extracted', model: 'claude-haiku-5-5', value: { heading: 'Development - Contributing - Typer' } } }, '# Development - Contributing\n\npip install, virtual environment');
  assert.deepEqual(result.checks.map(c => c.pass), [true, false]);
  assert.equal(result.verdict, 'fail');
  // An agent unit is graded on its answer: a title-prepended body with the right answer passes.
  const prepended = verifyMarkdownStructure(typer, { evaluation: { kind: 'agent', model: 'claude-haiku-5-5' }, answer: { kind: 'extracted', model: 'claude-haiku-5-5', value: { heading: 'Development - Contributing' } } }, '# Development - Contributing - Typer\n\n# Development - Contributing\n');
  assert.deepEqual([prepended.checks.map(c => c.pass), prepended.verdict], [[false, true], 'pass']);
  assert.equal(result.metrics.estimator, 'ceil(chars/4) heuristic; not a tokenizer count');
});

test('table and code fidelity distinguish exact, flattened, whitespace-altered, entity-escaped and unfenced', () => {
  const table = { kind: 'table' as const, header: ['Plan', 'Burst'] as [string, ...string[]], rows: [['Team', '100']] as [string[], ...string[][]] };
  assert.equal(checkFidelity(table, '| Plan | Burst |\n|---|---:|\n| Team | 100 |').result, 'exact');
  assert.equal(checkFidelity(table, 'Plan Burst\nTeam 100').result, 'flattened');
  const code = { kind: 'code' as const, language: 'python', code: 'if x:\n    y()' };
  assert.equal(checkFidelity(code, '```python\nif x:\n    y()   \n```').result, 'exact');
  assert.equal(checkFidelity(code, '~~~\nif x:\ny()\n~~~').result, 'whitespace-altered');
  assert.equal(checkFidelity({ kind: 'code', language: null, code: 'a < b' }, 'a &lt; b').result, 'entity-escaped');
  assert.equal(checkFidelity(code, 'if x: y()').result, 'unfenced');
});

test('pdf: binary passthrough is raw-binary, extracted text is checked for phrases', () => {
  const pdf = task('v21-pdf-rfc9110', 'pdf');
  assert.equal(verifyPdf(pdf, '%PDF-1.7\n1 0 obj').verdict, 'raw-binary');
  assert.equal(verifyPdf(pdf, 'RFC: 9110\nR. Fielding\nHTTP Semantics').verdict, 'pass');
});

test('drift: frozen, live and extracted values; registry outage and malformed responses are unavailable', async () => {
  const live = { kind: 'ok' as const, version: '2.16.1', url: 'u', checkedAt: 'now', published: { kind: 'known' as const, at: '2026-10-01T00:00:00.000Z' } };
  const answer = (value: unknown) => ({ kind: 'answer' as const, value });
  const call = { startedAt: '2026-10-27T12:00:00.000Z', durationMs: 100 };
  assert.equal(classifyDrift({ registry: 'pypi', call, frozen: '2.16.0', live, extracted: answer('2.16.1') }).verdict, 'drift');
  assert.equal(classifyDrift({ registry: 'pypi', call, frozen: '2.16.0', live, extracted: answer('2.16.0') }).verdict, 'stale');
  assert.equal(classifyDrift({ registry: 'pypi', call, frozen: '2.16.0', live, extracted: answer('2.15.0') }).verdict, 'wrong');
  assert.equal(classifyDrift({ registry: 'pypi', call, frozen: '2.16.0', live, extracted: answer(null) }).verdict, 'missing');
  assert.equal(classifyDrift({ registry: 'pypi', call, frozen: '2.16.1', live, extracted: answer('v2.16.1') }).verdict, 'pass');
  assert.equal(classifyDrift({ registry: 'pypi', call, frozen: '2.16.0', live, extracted: { kind: 'raw', text: 'Release history 2.16.1 2.16.0' } }).verdict, 'pass');
  const reply = (status: number, body: unknown): Fetcher => async () => ({ status, json: async () => body });
  assert.deepEqual(await fetchLive({ kind: 'pypi', name: 'p' }, { fetch: reply(200, { info: { version: '1.2.3' }, urls: [{ upload_time_iso_8601: '2026-10-01T00:00:00Z' }] }), now: () => new Date(0) }), { kind: 'ok', version: '1.2.3', url: 'https://pypi.org/pypi/p/json', checkedAt: '1970-01-01T00:00:00.000Z', published: { kind: 'known', at: '2026-10-01T00:00:00.000Z' } });
  assert.equal((await fetchLive({ kind: 'npm', name: 'p' }, { fetch: reply(503, {}) })).kind, 'unavailable');
  assert.equal((await fetchLive({ kind: 'npm', name: 'p' }, { fetch: reply(200, { versions: [] }) })).kind, 'unavailable');
  assert.equal((await fetchLive({ kind: 'github-release', repo: 'a/b' }, { fetch: async () => { throw new TypeError('fetch failed'); } })).kind, 'unavailable');
  const gh = await fetchLive({ kind: 'github-release', repo: 'nodejs/node' }, { fetch: reply(200, { tag_name: 'v24.1.0' }) });
  assert.equal(gh.kind === 'ok' && gh.version, '24.1.0');
  const down = classifyDrift({ registry: 'pypi', call, frozen: '2.16.0', live: { kind: 'unavailable', url: 'u', reason: 'HTTP 503' }, extracted: answer('2.16.1') });
  assert.equal(down.verdict, 'unavailable');
});

test('freshness: a real local fetch returns the current token; an older signed token is stale cache; forged is wrong', async () => {
  const rotation = { seed: 'test-seed-123', periodSeconds: 60, graceWindows: 1 };
  const server = await startRotationServer(rotation);
  try {
    const startedAtMs = Date.now();
    const fetched = await timedFetch(server.url);
    assert.equal(fetched.status, 200);
    assert.equal(fetched.firstByte.kind, 'measured');
    assert.equal(classifyFreshness({ rotation, text: fetched.body, startedAtMs, durationMs: fetched.totalMs }).verdict, 'pass');
    const old = tokenFor(rotation, windowAt(rotation, startedAtMs) - 5);
    assert.equal(classifyFreshness({ rotation, text: old, startedAtMs, durationMs: 100 }).verdict, 'stale-cache');
    assert.equal(classifyFreshness({ rotation, text: `fresh-${windowAt(rotation, startedAtMs)}-000000000000`, startedAtMs, durationMs: 100 }).verdict, 'wrong');
    assert.equal(classifyFreshness({ rotation, text: 'no token', startedAtMs, durationMs: 100 }).verdict, 'missing');
  } finally { await server.close(); }
});

test('latency: nearest-rank quantiles withhold P95 below 20 samples and group by provider, lane and observed path', () => {
  assert.equal(quantiles([5, 1, 3]).p95, null);
  assert.equal(quantiles([5, 1, 3]).p50, 3);
  const twenty = quantiles(Array.from({ length: 20 }, (_, i) => i + 1));
  assert.deepEqual([twenty.n, twenty.p50, twenty.p95, twenty.note], [20, 10, 19, null]);
  const rows = sampleRows(new Date('2026-10-27T12:00:00Z'));
  const groups = summarizeLatency(rows);
  assert.equal(groups.reduce((n, g) => n + g.calls, 0), rows.length);
  const unknown = groups.find(g => g.provider === 'fake' && g.lane === 'default' && g.executionPath === 'unknown');
  assert.ok(unknown && unknown.timeouts === 1 && unknown.errors === 2 && unknown.ttftUnavailable === 1);
  assert.ok(groups.some(g => g.executionPath === 'browser'));
});

test('burst: guard refuses >4 on the shared host and every live burst; low-concurrency mock run honours the bound and records 429s', async () => {
  const mockTarget = { kind: 'local-mock' as const, delayMs: 25 };
  assert.equal(burstGuard({ concurrency: 50, calls: 50, target: mockTarget, env: {} }).kind, 'refused');
  assert.equal(burstGuard({ concurrency: 50, calls: 50, target: mockTarget, env: { WEB_BENCH_ISOLATED_COMPUTE: 'boat:sbx-1' } }).kind, 'allowed');
  assert.equal(burstGuard({ concurrency: 2, calls: 2, target: { kind: 'live-provider', provider: 'string' }, env: { WEB_BENCH_ISOLATED_COMPUTE: 'boat:sbx-1' } }).kind, 'refused');
  assert.equal(burstPlan({ concurrency: 50, calls: 500, perCallUsdCeiling: 0.002 }).maxUsd, 1);
  const mock = await startMockProvider({ delayMs: 20, rateLimitEvery: 5 });
  try {
    const report = await runBurst({ concurrency: 4, calls: 20, execute: httpCall(mock.url, 5000) });
    assert.equal(report.peakInFlight, 4);
    assert.equal(report.ok, 16);
    assert.deepEqual(report.errors, { 'HTTP 429': 4 });
    assert.equal(report.latencyMs.n, 16);
  } finally { await mock.close(); }
});

test('report: sample inputs produce every verdict family; drift rows are unavailable when live checks are off', async () => {
  const rows = sampleRows(new Date());
  const common = { manifest: v21Tasks, rows, raw: { tasks: '', outcomes: '' }, cohortOverride: { kind: 'none' }, assumeEvaluation: { kind: 'none' }, env: {} } as const;
  const report = await buildReport({ ...common, live: liveLookup({ kind: 'disabled' }), liveMode: 'disabled' });
  assert.ok(report.accounting.kind === 'valid');
  assert.deepEqual(report.accounting.excluded, []);
  assert.deepEqual(report.accounting.counts.drift, { unavailable: 2 });
  assert.deepEqual(report.accounting.counts.hardened, { pass: 1, blocked: 2, 'provider-error': 2 });
  assert.deepEqual(report.accounting.counts.freshness, { pass: 1, 'stale-cache': 1 });
  const offline = liveLookup({ kind: 'query', fetch: async () => ({ status: 200, json: async () => ({ info: { version: '2.16.1' }, urls: [{ upload_time_iso_8601: '2026-10-01T00:00:00Z' }], 'dist-tags': { latest: '12.15.0' }, time: { '12.15.0': '2026-10-01T00:00:00Z' } }) }) });
  const withLive = await buildReport({ ...common, live: offline, liveMode: 'queried' });
  assert.ok(withLive.accounting.kind === 'valid');
  assert.deepEqual(withLive.accounting.counts.drift, { drift: 1, pass: 1 });
});

test('CLI: sample then verify writes a report from files, offline', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'v21-cli-'));
  const run = promisify(execFile);
  const cli = new URL('./cli.ts', import.meta.url).pathname;
  await run(process.execPath, ['--experimental-strip-types', cli, 'sample', '--dir', dir], { timeout: 30000 });
  await run(process.execPath, ['--experimental-strip-types', cli, 'verify', '--tasks', join(dir, 'manifest.json'), '--outcomes', join(dir, 'outcomes.jsonl'), '--out', join(dir, 'report.json')], { timeout: 30000 });
  const report = z.object({ accounting: z.object({ kind: z.literal('valid'), units: z.array(z.object({ kind: z.literal('submitted') })) }) }).parse(JSON.parse(await readFile(join(dir, 'report.json'), 'utf8')));
  assert.equal(report.accounting.units.length, sampleRows(new Date()).length);
  await assert.rejects(run(process.execPath, ['--experimental-strip-types', cli, 'burst', '--concurrency', '50', '--calls', '50'], { timeout: 30000, env: { ...process.env, WEB_BENCH_ISOLATED_COMPUTE: '' } }), /needs WEB_BENCH_ISOLATED_COMPUTE/);
});


test('API source status is unavailable unless explicitly observed', () => {
  const missing = task('v21-api-github-missing-repo', 'api-fetch');
  const body = JSON.stringify({ message: 'Not Found', documentation_url: 'https://docs.github.com/rest' });
  const result = verifyApiFetch(missing, row({}), body);
  assert.equal(result.metrics.sourceStatusVerification, 'unavailable');
  assert.equal(result.checks.some(c => c.name === 'status' && c.pass), false);
  const observed = (status: number) => row({ telemetry: { firstByte: { kind: 'unavailable', reason: 'test' }, executionPath: { kind: 'unknown' }, sourceStatus: { kind: 'observed', status, how: 'direct target fetch' } } });
  assert.equal(verifyApiFetch(missing, observed(404), body).verdict, 'pass');
  assert.equal(verifyApiFetch(missing, observed(200), body).verdict, 'fail');
});

test('Markdown H1 preserves literal technical punctuation while removing actual formatting', () => {
  assert.equal(firstMarkdownH1('# C#'), 'C#');
  assert.equal(firstMarkdownH1('# C# ##'), 'C#');
  assert.equal(firstMarkdownH1('# foo_bar'), 'foo_bar');
  assert.equal(firstMarkdownH1('# `foo_bar` and **C#**'), 'foo_bar and C#');
});

test('JSON equality ignores nested object key order and keeps array order', () => {
  const expected = { a: 1, nested: { b: 2, c: [3, 4] } };
  const assertion = { path: [], type: 'object', check: { kind: 'equals', value: expected }, why: 'Equivalent JSON' } satisfies import('./schema.ts').JsonAssertion;
  assert.equal(checkJson(assertion, { nested: { c: [3, 4], b: 2 }, a: 1 }).pass, true);
  assert.equal(checkJson(assertion, { a: 1, nested: { b: 2, c: [4, 3] } }).pass, false);
});
