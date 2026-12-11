// Burst Concurrency50 harness (opt-in). This build runs it only against a local mock at
// low concurrency on ms-a2; 50-way bursts need isolated compute and, for live providers,
// an approved budget that this module does not grant.
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { quantiles, type Quantiles } from './telemetry.ts';

export const SHARED_HOST_MAX_CONCURRENCY = 4;
export const SHARED_HOST_MAX_CALLS = 200;
export const SHARED_HOST_MIN_DELAY_MS = 10;
export const ISOLATION_ENV = 'WEB_BENCH_ISOLATED_COMPUTE';

/** A local mock answers after `delayMs`; a shared-host run must not turn it into a tight request loop. */
export type BurstTarget = { readonly kind: 'local-mock'; readonly delayMs: number } | { readonly kind: 'live-provider'; readonly provider: string };
export type GuardDecision = { readonly kind: 'allowed' } | { readonly kind: 'refused'; readonly reason: string };

/** Pure policy: what may run where. The CLI calls this before it starts the mock or sends any request. */
export function burstGuard(args: { readonly concurrency: number; readonly calls: number; readonly target: BurstTarget; readonly env: Readonly<Record<string, string | undefined>> }): GuardDecision {
  if (!Number.isInteger(args.concurrency) || args.concurrency < 1) return { kind: 'refused', reason: 'concurrency must be a positive integer' };
  if (args.target.kind === 'live-provider') return { kind: 'refused', reason: 'live provider bursts are planned only; they need a budgeted, approved campaign on isolated compute' };
  const isolated = /^boat:[\w-]+$/.test(args.env[ISOLATION_ENV] ?? '');
  if (isolated) return { kind: 'allowed' };
  const needs = `needs ${ISOLATION_ENV}=boat:<sandbox-id> (a Boat sandbox, not the shared server)`;
  if (args.concurrency > SHARED_HOST_MAX_CONCURRENCY) return { kind: 'refused', reason: `concurrency ${args.concurrency} > ${SHARED_HOST_MAX_CONCURRENCY} ${needs}` };
  if (args.calls > SHARED_HOST_MAX_CALLS) return { kind: 'refused', reason: `calls ${args.calls} > ${SHARED_HOST_MAX_CALLS} ${needs}` };
  if (args.target.delayMs < SHARED_HOST_MIN_DELAY_MS) return { kind: 'refused', reason: `delay-ms ${args.target.delayMs} < ${SHARED_HOST_MIN_DELAY_MS} ${needs}` };
  return { kind: 'allowed' };
}

export interface BurstPlan {
  readonly formatVersion: 1;
  readonly concurrency: number;
  readonly calls: number;
  readonly perCallUsdCeiling: number;
  readonly maxUsd: number;
  readonly requirements: readonly string[];
}
export function burstPlan(args: { readonly concurrency: number; readonly calls: number; readonly perCallUsdCeiling: number }): BurstPlan {
  return {
    formatVersion: 1, ...args, maxUsd: Number((args.calls * args.perCallUsdCeiling).toFixed(4)),
    requirements: [
      `isolated compute: ${ISOLATION_ENV}=boat:<sandbox-id>; never the shared ms-a2 host`,
      'explicit budget approval for maxUsd before any live provider call',
      'provider rate-limit terms checked; stop on the first sustained 429 run',
      'report 429/5xx/timeouts as outcomes, never retried silently',
    ],
  };
}

export type BurstCall = { readonly kind: 'ok'; readonly ms: number; readonly status: number } | { readonly kind: 'error'; readonly ms: number; readonly reason: string };
export interface BurstReport {
  readonly concurrency: number;
  readonly calls: number;
  readonly peakInFlight: number;
  readonly ok: number;
  readonly errors: Readonly<Record<string, number>>;
  readonly latencyMs: Quantiles;
  readonly wallMs: number;
}
/** Bounded worker pool; peakInFlight proves the requested concurrency was reached and never exceeded. */
export async function runBurst(args: { readonly concurrency: number; readonly calls: number; readonly execute: (index: number) => Promise<BurstCall> }): Promise<BurstReport> {
  let next = 0, inFlight = 0, peak = 0;
  const results: BurstCall[] = [];
  const started = performance.now();
  const worker = async () => {
    while (next < args.calls) {
      const index = next++;
      inFlight++; peak = Math.max(peak, inFlight);
      try { results.push(await args.execute(index)); } finally { inFlight--; }
    }
  };
  await Promise.all(Array.from({ length: Math.min(args.concurrency, args.calls) }, worker));
  const errors: Record<string, number> = {};
  for (const r of results) if (r.kind === 'error') errors[r.reason] = (errors[r.reason] ?? 0) + 1;
  return { concurrency: args.concurrency, calls: args.calls, peakInFlight: peak, ok: results.filter(r => r.kind === 'ok').length, errors, latencyMs: quantiles(results.filter(r => r.kind === 'ok').map(r => r.ms)), wallMs: performance.now() - started };
}

export function httpCall(url: string, timeoutMs: number): (index: number) => Promise<BurstCall> {
  return async () => {
    const start = performance.now();
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
      await response.arrayBuffer();
      const ms = performance.now() - start;
      return response.status === 200 ? { kind: 'ok', ms, status: response.status } : { kind: 'error', ms, reason: `HTTP ${response.status}` };
    } catch (error) {
      return { kind: 'error', ms: performance.now() - start, reason: error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'network' };
    }
  };
}

/** Local mock: waits (timer, no CPU work) and answers 429 for every `rateLimitEvery`-th request. */
export async function startMockProvider(options: { readonly delayMs: number; readonly rateLimitEvery: number | null }): Promise<{ readonly url: string; readonly close: () => Promise<void> }> {
  let count = 0;
  const server = createServer((_request, response) => {
    const n = ++count;
    setTimeout(() => {
      const limited = options.rateLimitEvery !== null && n % options.rateLimitEvery === 0;
      response.writeHead(limited ? 429 : 200, { 'Content-Type': 'text/plain' });
      response.end(limited ? 'rate limited' : `ok ${n}`);
    }, options.delayMs);
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address: AddressInfo | string | null = server.address();
  if (address === null || typeof address === 'string') throw new Error('Mock provider has no TCP address');
  return { url: `http://127.0.0.1:${address.port}/`, close: () => new Promise((resolve, reject) => server.close(e => (e ? reject(e) : resolve()))) };
}
