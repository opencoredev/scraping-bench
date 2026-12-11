// SCB-15 regressions for latency summaries (D2) and burst limits (D12).
// Inputs: repro-ttft-pooling.ts, audit-3 F15.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as burst from './burst.ts';
import { outcomeRowSchema, type OutcomeRow } from './schema.ts';
import * as telemetry from './telemetry.ts';

const billing = { usd: 0, basis: 'list-price', credits: null };

// repro-ttft-pooling.ts: 10 first-byte at 10 ms plus 10 first-content-event at 1000 ms.
test('D2 latency: first-byte and first-content-event are separate cohorts, each with its own P95 threshold', () => {
  const rows = Array.from({ length: 20 }, (_, i): OutcomeRow => outcomeRowSchema.parse({
    taskId: 'x', provider: 'fake', lane: 'default', startedAt: '2026-10-29T00:00:00.000Z',
    outcome: { kind: 'ok', ms: 2000, billing, data: { track: 'scrape', markdown: 'x', finalUrl: null } },
    telemetry: { executionPath: { kind: 'unknown' }, firstByte: i < 10 ? { kind: 'measured', ms: 10, event: 'first-byte' } : { kind: 'measured', ms: 1000, event: 'first-content-event' } },
    answer: { kind: 'none' },
  }));
  const [group, ...rest] = telemetry.summarizeLatency(rows);
  assert.equal(rest.length, 0);
  assert.ok(group);
  assert.deepEqual([group.firstByteMs.n, group.firstByteMs.p50, group.firstByteMs.p95], [10, 10, null]);
  assert.deepEqual([group.firstContentEventMs.n, group.firstContentEventMs.p50, group.firstContentEventMs.p95], [10, 1000, null]);
  assert.equal(group.ttftUnavailable, 0);
  assert.equal('ttftMs' in group, false);
});

// audit-3 F15 (burst limits).
test('D12 burst: off isolated compute, --calls is capped at 200 and --delay-ms must be at least 10', () => {
  const mock = (delayMs: number) => ({ kind: 'local-mock' as const, delayMs });
  assert.equal(burst.burstGuard({ concurrency: 4, calls: 200, target: mock(10), env: {} }).kind, 'allowed');
  assert.equal(burst.burstGuard({ concurrency: 4, calls: 201, target: mock(25), env: {} }).kind, 'refused');
  assert.equal(burst.burstGuard({ concurrency: 4, calls: 40, target: mock(0), env: {} }).kind, 'refused');
  assert.equal(burst.burstGuard({ concurrency: 50, calls: 5000, target: mock(0), env: { WEB_BENCH_ISOLATED_COMPUTE: 'boat:sbx-1' } }).kind, 'allowed');
});

