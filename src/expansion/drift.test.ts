// SCB-15 regressions for drift version matching (D4) and live release time (D7).
// Inputs: repro-drift-raw.ts, audit-3 probe-functions.ts (F1, F7, F11). Every fetcher is a stub.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as drift from './drift.ts';
import type { Fetcher } from './drift.ts';
import { versionKey } from './version.ts';

const callStart = '2026-10-29T12:00:00.000Z';
const call = { startedAt: callStart, durationMs: 60_000 };
const before = '2026-10-20T00:00:00.000Z';
const live = (version: string, publishedAt: string = before) => ({ kind: 'ok' as const, version, url: 'stub', checkedAt: '2026-10-30T00:00:00.000Z', published: { kind: 'known' as const, at: publishedAt } });
const answer = (value: unknown) => ({ kind: 'answer' as const, value });
const raw = (text: string) => ({ kind: 'raw' as const, text });
const classify = (registry: 'pypi' | 'npm' | 'github-release', frozen: string, l: ReturnType<typeof live>, extracted: drift.Extracted) =>
  drift.classifyDrift({ registry, frozen, live: l, extracted, call }).verdict;

// repro-drift-raw.ts: live 2.16.0, frozen 2.15.0.
test('D4 raw mode scans maximal tokens: PEP 440 pre, post and four-part versions are not the stable release', () => {
  const l = live('2.16.0');
  assert.equal(classify('pypi', '2.15.0', l, raw('Latest version: 2.16.0rc1')), 'wrong');
  assert.equal(classify('pypi', '2.15.0', l, raw('Latest version: 2.16.0.1')), 'wrong');
  assert.equal(classify('pypi', '2.15.0', l, raw('Latest version: 2.16.0.post1')), 'wrong');
  assert.equal(classify('pypi', '2.15.0', l, raw('Latest version: 2.16.0-beta.2')), 'wrong');
  assert.equal(classify('pypi', '2.15.0', l, raw('Latest version: 2.16.0')), 'drift');
  assert.equal(classify('pypi', '2.15.0', l, raw('Latest version: v2.16.0.')), 'drift');
  assert.equal(classify('pypi', '2.15.0', l, raw('Version 2.15.0 (old)')), 'stale');
  assert.equal(classify('pypi', '2.15.0', l, answer('2.16.0rc1')), 'wrong');
});

// audit-3 F11: "requires node >= 12.15" is not the npm release 12.15.0.
test('D4 npm uses SemVer: a two-part dependency range is not a release token', () => {
  assert.equal(classify('npm', '12.15.0', live('12.15.0'), raw('# pnpm\n\nRequires node >= 12.15')), 'wrong');
  assert.equal(classify('npm', '12.15.0', live('12.15.0'), raw('# pnpm\n\n12.15.0 • Public')), 'pass');
  assert.equal(classify('npm', '12.15.0', live('12.15.0'), answer('12.15.0-beta.1')), 'wrong');
  assert.equal(classify('npm', '12.15.0', live('12.15.0'), answer('v12.15.0')), 'pass');
  assert.equal(classify('npm', '12.15.0', live('12.15.0'), answer('12.15')), 'wrong');
});

// audit-3 F7 plus Sol finding 3 (PEP 440 zero padding).
test('D4 PyPI uses PEP 440: rc, post and four-part versions match themselves; release segments are zero-padded', () => {
  assert.equal(classify('pypi', '2.32.0.20241016', live('2.32.0.20241016'), answer('2.32.0.20241016')), 'pass');
  assert.equal(classify('pypi', '2.16.0', live('2.17.0rc1'), answer('2.17.0rc1')), 'drift');
  assert.equal(classify('pypi', '2.16.0', live('2.17.0rc1'), answer('2.17.0RC1')), 'drift');
  assert.equal(classify('pypi', '1.0.0.post1', live('1.0.0.post1'), answer('1.0.0-post1')), 'pass');
  assert.equal(classify('pypi', '2.16.0', live('2.16.0'), answer('2.16')), 'pass');
  for (const distinct of ['2.16.0rc1', '2.16.0.post1', '2.16.0.1', '2.16.0.dev1', '1!2.16.0', '2.16.0+local'])
    assert.equal(classify('pypi', '2.16.0', live('2.16.0'), answer(distinct)), 'wrong', distinct);
});

test('D4 GitHub strips one leading v and accepts no other prefix', () => {
  assert.equal(classify('github-release', '24.0.0', live('24.1.0'), answer('v24.1.0')), 'drift');
  assert.equal(classify('github-release', '1.1', live('1.2'), answer('release-1.2')), 'wrong');
  assert.equal(classify('github-release', '1.1', live('1.2'), answer('vv1.2')), 'wrong');
});

const reply = (body: unknown, status = 200): Fetcher => async () => ({ status, json: async () => body });
test('D4 an unparseable live version is unavailable, never drift or pass', async () => {
  const pypi = await drift.fetchLive({ kind: 'pypi', name: 'x' }, { fetch: reply({ info: { version: 'not-a-version' }, urls: [{ upload_time_iso_8601: before }] }) });
  assert.deepEqual(pypi.kind === 'unavailable' && pypi.reason, 'unparseable live version "not-a-version"');
  const gh = await drift.fetchLive({ kind: 'github-release', repo: 'a/b' }, { fetch: reply({ tag_name: 'release-1.2', published_at: before }) });
  assert.equal(gh.kind, 'unavailable');
});

// Sol finding 4: /latest has no publish time; the packument has dist-tags and time.
test('D7 npm reads dist-tags.latest and time[latest] from the full packument', async () => {
  const urls: string[] = [];
  const fetcher: Fetcher = async url => { urls.push(url); return { status: 200, json: async () => ({ name: 'is-number', 'dist-tags': { latest: '7.0.0' }, time: { '6.0.0': '2018-01-01T00:00:00.000Z', '7.0.0': '2018-07-04T15:08:58.238Z' } }) }; };
  const got = await drift.fetchLive({ kind: 'npm', name: 'is-number' }, { fetch: fetcher, now: () => new Date(0) });
  assert.deepEqual(urls, ['https://registry.npmjs.org/is-number']);
  assert.deepEqual(got, { kind: 'ok', version: '7.0.0', url: 'https://registry.npmjs.org/is-number', checkedAt: '1970-01-01T00:00:00.000Z', published: { kind: 'known', at: '2018-07-04T15:08:58.238Z' } });
  assert.equal(drift.registryUrl({ kind: 'npm', name: '@scope/pkg' }), 'https://registry.npmjs.org/@scope%2Fpkg');
  const noTime = await drift.fetchLive({ kind: 'npm', name: 'p' }, { fetch: reply({ 'dist-tags': { latest: '1.0.0' }, time: {} }) });
  assert.ok(noTime.kind === 'ok' && noTime.published.kind === 'unknown');
});

test('D7 PyPI uses the earliest valid file upload of the release; GitHub uses published_at', async () => {
  const staggered = { info: { version: '2.16.2' }, urls: [
    { upload_time_iso_8601: '2026-10-29T12:30:00.000000Z' }, { upload_time_iso_8601: '2026-10-28T09:00:00.123456Z' }, { upload_time_iso_8601: 'not a time' },
  ] };
  const pypi = await drift.fetchLive({ kind: 'pypi', name: 'pydantic-settings' }, { fetch: reply(staggered) });
  assert.ok(pypi.kind === 'ok');
  assert.deepEqual(pypi.published, { kind: 'known', at: '2026-10-28T09:00:00.123Z' });
  const empty = await drift.fetchLive({ kind: 'pypi', name: 'x' }, { fetch: reply({ info: { version: '1.0.0' }, urls: [] }) });
  assert.ok(empty.kind === 'ok' && empty.published.kind === 'unknown');
  const gh = await drift.fetchLive({ kind: 'github-release', repo: 'nodejs/node' }, { fetch: reply({ tag_name: 'v24.1.0', published_at: '2026-10-01T00:00:00Z' }) });
  assert.ok(gh.kind === 'ok' && gh.version === '24.1.0');
  assert.deepEqual(gh.published, { kind: 'known', at: '2026-10-01T00:00:00.000Z' });
  const ghNull = await drift.fetchLive({ kind: 'github-release', repo: 'a/b' }, { fetch: reply({ tag_name: 'v1.0.0', published_at: null }) });
  assert.ok(ghNull.kind === 'ok' && ghNull.published.kind === 'unknown');
});

// audit-3 F1: stored v2 String answer 2.16.1 (latest when fetched) graded after 2.16.2 shipped.
test('D7 a release published after the provider call ended makes the verdict unavailable', () => {
  const after = '2026-10-29T12:05:00.000Z';
  const during = '2026-10-29T12:00:30.000Z';
  const r = drift.classifyDrift({ registry: 'pypi', frozen: '2.16.0', live: live('2.16.2', after), extracted: answer('2.16.1'), call });
  assert.equal(r.verdict, 'unavailable');
  assert.match(r.note, /published 2026-10-29T12:05:00.000Z, after the provider call ended 2026-10-29T12:01:00.000Z/);
  assert.match(r.note, /matches live=false, frozen=false/);
  assert.equal(classify('pypi', '2.16.0', live('2.16.1', after), answer('2.16.0')), 'unavailable');
  assert.equal(classify('pypi', '2.16.0', live('2.16.2', during), answer('2.16.2')), 'drift');
  assert.equal(classify('pypi', '2.16.0', live('2.16.2', before), answer('2.16.1')), 'wrong');
  const unknown = drift.classifyDrift({ registry: 'pypi', frozen: '2.16.0', live: { ...live('2.16.1'), published: { kind: 'unknown', reason: 'no file upload time' } }, extracted: answer('2.16.1'), call });
  assert.equal(unknown.verdict, 'unavailable');
});

// Parent version oracle (parent-version-oracle-w1.json). D4's GitHub scope is version-shaped tags, v?N(.N)*[-pre][+build].
// Inside it, identity is the tag text minus one leading `v`, compared exactly: build metadata and leading zeros count.
// A tag outside the scope (release-1.0) is not a version, so it is null and a live value like it is unavailable.
test('D4 GitHub tags keep build metadata and leading zeros; non-version tags are out of scope', () => {
  assert.notEqual(versionKey('github-release', 'v1.0.0+build-a'), versionKey('github-release', 'v1.0.0+build-b'));
  assert.notEqual(versionKey('github-release', 'v01.0.0'), versionKey('github-release', 'v1.0.0'));
  assert.equal(versionKey('github-release', 'v1.0.0'), versionKey('github-release', '1.0.0'));
  assert.equal(classify('github-release', '1.0.0', live('1.0.0+build-b'), answer('v1.0.0+build-a')), 'wrong');
  assert.equal(classify('github-release', '1.0.0', live('1.0.0+build-b'), answer('v1.0.0+build-b')), 'drift');
  for (const notATag of ['release-1.0', '', 'v', 'latest', 'vv1.0']) assert.equal(versionKey('github-release', notATag), null, notATag);
});

// sol-diff-review finding 2: raw scanning must hand the whole candidate to the registry parser. Trailing - or +
// and a disallowed tag prefix are not the stable release; a sentence-ending period still is.
test('D4 raw candidates keep invalid suffixes and prefixes, so they are not credited', () => {
  const l = live('1.2.3');
  for (const registry of ['npm', 'github-release'] as const) {
    assert.equal(classify(registry, '1.2.2', l, raw('Latest: 1.2.3-')), 'wrong', `${registry} trailing -`);
    assert.equal(classify(registry, '1.2.2', l, raw('Latest: 1.2.3+')), 'wrong', `${registry} trailing +`);
    assert.equal(classify(registry, '1.2.2', l, raw('Latest: 1.2.3.')), 'drift', `${registry} sentence period`);
    assert.equal(classify(registry, '1.2.2', l, raw('Latest: v1.2.3, released today')), 'drift', `${registry} v and comma`);
  }
  assert.equal(classify('github-release', '1.2.2', l, raw('Latest: release-1.2.3')), 'wrong');
  assert.equal(classify('github-release', '1.2.2', l, raw('Latest: pkg@1.2.3')), 'wrong');
});

// sol-recheck finding 1: balanced Markdown underscore emphasis is formatting, not part of the version.
test('D4 raw candidates unwrap balanced underscore emphasis but not a one-sided underscore', () => {
  const l = live('2.16.0');
  for (const registry of ['pypi', 'npm', 'github-release'] as const) {
    assert.equal(classify(registry, '2.15.0', l, raw('Latest: _2.16.0_')), 'drift', `${registry} _x_`);
    assert.equal(classify(registry, '2.15.0', l, raw('Latest: __2.16.0__.')), 'drift', `${registry} __x__.`);
    assert.equal(classify(registry, '2.15.0', l, raw('Latest: _2.16.0')), 'wrong', `${registry} one-sided`);
  }
});
