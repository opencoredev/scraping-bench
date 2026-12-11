import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createServer } from 'node:http';
import { isModelRequest } from '../testing/model-route.ts';
import { once } from 'node:events';
import type { Adapter, Lane } from '../core/types.ts';
import { runBenchmark } from './index.ts';
import { resultKey, resultSchema } from './result.ts';
import { summarize } from '../stats/index.ts';
import { generateHydrationTasks } from '../tasks/hydration-tasks.ts';
import { hydrationData } from '../../fixtures/spa/lib/data.ts';
import { enforceScrapeLane } from '../adapters/lanes.ts';
import { taskSchema } from '../core/schema.ts';

// Local stand-in for a scrape provider: the tuned lane "renders", the default lane sees the empty shell.
function standIn(seen: Lane[]): Adapter {
  const data = hydrationData('lanes');
  return {
    id: 'exa', displayName: 'stand-in', cohort: 'content-api', apiVersion: 'stand-in',
    scrape: async (_args, ctx) => {
      seen.push(ctx.lane);
      const markdown = ctx.lane === 'tuned' ? `# Shipment tracker\nOrder reference: ${data.reactMount.order}\nLoading dock: ${data.reactMount.dock}` : '# Shipment tracker\nLoading shipment…';
      return { kind: 'ok', data: { track: 'scrape', markdown, finalUrl: null }, ms: 1, billing: { usd: 0, basis: 'reported', credits: 0 } };
    },
  };
}
const [mount] = generateHydrationTasks({ seed: 'lanes', baseUrl: 'https://fixture.invalid' });
if (!mount) throw new Error('Missing hydration task');
const options = (lane: Lane, runId: string, root: string, adapter: Adapter) => ({ tasks: [mount.task], providers: ['exa'], adapterList: [adapter], lane, mode: 'raw', client: 'test', seed: 1, concurrency: 1, runId, root, providerConfig: { exa: { concurrency: 1, perSecond: 1000, burst: 1, maxUsd: 1, maxCallUsd: 0 } } }) satisfies Parameters<typeof runBenchmark>[0];
const rows = async (root: string, runId: string) => (await readFile(join(root, runId, 'results.jsonl'), 'utf8')).trim().split('\n').map(line => resultSchema.parse(JSON.parse(line)));

test('lanes never share a run directory, cached calls, or aggregate rows', async () => {
  const root = await mkdtemp(join(tmpdir(), 'web-bench-lanes-'));
  const seen: Lane[] = [];
  try {
    await runBenchmark(options('default', 'mount-default', root, standIn(seen)));
    // Resuming a default run as tuned would reuse its calls; the manifest refuses it.
    await assert.rejects(runBenchmark(options('tuned', 'mount-default', root, standIn(seen))), /Run configuration changed/);
    await runBenchmark(options('tuned', 'mount-tuned', root, standIn(seen)));
    // A resumed tuned run makes no new call and keeps its own rows.
    await runBenchmark(options('tuned', 'mount-tuned', root, standIn(seen)));
    assert.deepEqual(seen, ['default', 'tuned']);
    const [plain] = await rows(root, 'mount-default');
    const [tuned] = await rows(root, 'mount-tuned');
    assert.ok(plain && tuned);
    assert.equal(plain.lane, 'default'); assert.equal(plain.success, false);
    assert.equal(tuned.lane, 'tuned'); assert.equal(tuned.success, true);
    assert.notEqual(resultKey(plain), resultKey(tuned));
    const manifest = async (runId: string): Promise<unknown> => JSON.parse(await readFile(join(root, runId, 'manifest.json'), 'utf8')).scrapeLanes;
    assert.equal(await manifest('mount-default'), null);
    assert.deepEqual(await manifest('mount-tuned'), JSON.parse(JSON.stringify((await import('../adapters/lanes.ts')).scrapeLanes)));
    const summary = summarize([plain, tuned]);
    const groups = summary.groups.filter(s => s.provider === 'exa').map(s => [s.lane, s.successRate]);
    assert.deepEqual(groups.sort(), [['default', 0], ['tuned', 1]]);
  } finally { await rm(root, { recursive: true, force: true }); }
});

// SCB-15 D14 (audit-2-repro/unsupported-scoring.mts): You has no tuned scrape option, so its tuned rows are n/a
// before dispatch in both modes: no provider call, no model call, nothing spent, and no 0 % in the summary.
for (const mode of ['raw', 'agent'] as const) test(`a tuned scrape on a provider with an unsupported lane is n/a without dispatch (${mode})`, async () => {
  const root = await mkdtemp(join(tmpdir(), 'web-bench-unsupported-'));
  let networkCalls = 0;
  let modelCalls = 0;
  const server = createServer((req, res) => { if (!isModelRequest(req, res)) return; modelCalls++; res.writeHead(500).end(); });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No address');
  const you = enforceScrapeLane({ id: 'you', displayName: 'stand-in', cohort: 'content-api', apiVersion: 'stand-in',
    scrape: async () => { networkCalls++; return { kind: 'ok', data: { track: 'scrape', markdown: 'x', finalUrl: null }, ms: 1, billing: { usd: 0, basis: 'reported', credits: 0 } }; } });
  const tasks = generateHydrationTasks({ seed: 'audit', baseUrl: 'https://fixture.invalid' }).map(t => t.task);
  try {
    await runBenchmark({ tasks, providers: ['you'], adapterList: [you], lane: 'tuned', mode, client: 'test', seed: 1, concurrency: 1, runId: 'you-tuned', root,
      modelBaseUrl: `http://127.0.0.1:${address.port}`, modelToken: 'not-secret', providerConfig: { you: { concurrency: 1, perSecond: 1000, burst: 1, maxUsd: 1, maxCallUsd: 0 } } });
    const results = await rows(root, 'you-tuned');
    assert.equal(results.length, 2);
    assert.equal(networkCalls, 0);
    assert.equal(modelCalls, 0);
    for (const row of results) {
      assert.equal(row.applicability, 'n/a');
      assert.equal(row.limitReason, 'unsupported-lane');
      assert.equal(row.success, false);
      assert.deepEqual([row.toolCalls, row.apiUsd, row.modelUsd, row.modelCalls.length], [0, 0, 0, 0]);
      assert.deepEqual(row.errors, []);
    }
    assert.equal((await readFile(join(root, 'you-tuned', 'calls.jsonl'), 'utf8').catch(() => '')).trim(), '');
    const [group] = summarize(results).groups;
    assert.deepEqual(group && [group.provider, group.lane, group.tasks, group.na, group.successRate], ['you', 'tuned', 0, 2, null]);
  } finally { server.close(); await rm(root, { recursive: true, force: true }); }
});

test('the unsupported-lane preflight applies only to scrape tasks and the tuned lane', async () => {
  const root = await mkdtemp(join(tmpdir(), 'web-bench-unsupported-'));
  const seen: string[] = [];
  const you = enforceScrapeLane({ id: 'you', displayName: 'stand-in', cohort: 'content-api', apiVersion: 'stand-in',
    scrape: async (_args, ctx) => { seen.push(`scrape:${ctx.lane}`); return { kind: 'ok', data: { track: 'scrape', markdown: 'x', finalUrl: null }, ms: 1, billing: { usd: 0, basis: 'reported', credits: 0 } }; },
    search: async (_args, ctx) => { seen.push(`search:${ctx.lane}`); return { kind: 'ok', data: { track: 'search', hits: [] }, ms: 1, billing: { usd: 0, basis: 'reported', credits: 0 } }; } });
  const search = taskSchema.parse(JSON.parse(await readFile(new URL('../../tasks/harness/fake.json', import.meta.url), 'utf8')).find((t: { track: string }) => t.track === 'search'));
  const config = { providers: ['you'], providerConfig: { you: { concurrency: 1, perSecond: 1000, burst: 1, maxUsd: 1, maxCallUsd: 0 } } } as const;
  try {
    await runBenchmark({ ...options('default', 'you-default', root, you), ...config });
    await runBenchmark({ ...options('tuned', 'you-tuned-search', root, you), ...config, tasks: [search] });
    assert.deepEqual(seen, ['scrape:default', 'search:tuned']);
    for (const runId of ['you-default', 'you-tuned-search']) {
      const [row] = await rows(root, runId);
      assert.equal(row?.applicability, 'graded', runId);
      assert.equal(row?.limitReason, null, runId);
    }
  } finally { await rm(root, { recursive: true, force: true }); }
});
