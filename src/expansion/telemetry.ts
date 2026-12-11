// Timing hooks. TTFT is the caller-measured first byte (or first streamed content event);
// total is completion time from outcome.ms. Nothing here infers a timing it did not observe.
import type { OutcomeRow, Telemetry } from './schema.ts';

export interface Stopwatch {
  /** Marks the first body byte or first content event. Later calls are ignored. */
  readonly first: (event: 'first-byte' | 'first-content-event') => void;
  readonly firstByte: () => Telemetry['firstByte'];
  readonly elapsed: () => number;
}
export function stopwatch(now: () => number = () => performance.now()): Stopwatch {
  const start = now();
  let mark: { ms: number; event: 'first-byte' | 'first-content-event' } | null = null;
  return {
    first: event => { if (mark === null) mark = { ms: now() - start, event }; },
    firstByte: () => (mark === null ? { kind: 'unavailable', reason: 'no body byte or content event observed' } : { kind: 'measured', ...mark }),
    elapsed: () => now() - start,
  };
}

/**
 * fetch() that reads the body stream itself so the first chunk is timed. Use around a
 * provider's HTTP call; for SDKs that buffer internally, record `unavailable` instead.
 */
export async function timedFetch(url: string, init: RequestInit = {}, options: { readonly fetch?: typeof fetch; readonly now?: () => number } = {}): Promise<{ readonly status: number; readonly body: string; readonly firstByte: Telemetry['firstByte']; readonly totalMs: number }> {
  const watch = stopwatch(options.now);
  const response = await (options.fetch ?? fetch)(url, init);
  const decoder = new TextDecoder();
  let body = '';
  if (response.body) {
    const reader = response.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value.byteLength) watch.first('first-byte');
      body += decoder.decode(value, { stream: true });
    }
    body += decoder.decode();
  }
  return { status: response.status, body, firstByte: watch.firstByte(), totalMs: watch.elapsed() };
}

// ---------- Summaries ----------

export const P95_MIN_SAMPLES = 20;
export interface Quantiles {
  readonly n: number;
  readonly p50: number | null;
  readonly p95: number | null;
  readonly estimator: string;
  readonly note: string | null;
}
/** Nearest-rank quantiles. P95 is withheld below P95_MIN_SAMPLES samples rather than reported from a handful of calls. */
export function quantiles(samples: readonly number[]): Quantiles {
  const sorted = [...samples].sort((a, b) => a - b);
  const rank = (q: number) => sorted[Math.max(0, Math.ceil(q * sorted.length) - 1)] ?? null;
  const enough = sorted.length >= P95_MIN_SAMPLES;
  return {
    n: sorted.length, p50: sorted.length ? rank(0.5) : null, p95: enough ? rank(0.95) : null,
    estimator: 'nearest-rank over completed calls; timeouts and errors counted separately, not as samples',
    note: enough ? null : `p95 withheld: n=${sorted.length} < ${P95_MIN_SAMPLES}`,
  };
}

export interface LatencyGroup {
  readonly provider: string;
  readonly lane: string;
  /** Observed or provider-reported path; `unknown` when the API hides internal escalation. */
  readonly executionPath: 'http' | 'browser' | 'unknown';
  readonly calls: number;
  readonly completed: number;
  readonly timeouts: number;
  readonly errors: number;
  readonly totalMs: Quantiles;
  /** First body byte and first streamed content event are different measurements; each cohort applies the P95 rule on its own. */
  readonly firstByteMs: Quantiles;
  readonly firstContentEventMs: Quantiles;
  readonly ttftUnavailable: number;
}
type LatencyRow = Pick<OutcomeRow, 'provider' | 'lane' | 'outcome' | 'telemetry'>;
export function summarizeLatency(rows: readonly LatencyRow[]): LatencyGroup[] {
  const groups = new Map<string, LatencyRow[]>();
  const pathOf = (row: LatencyRow): LatencyGroup['executionPath'] => (row.telemetry.executionPath.kind === 'unknown' ? 'unknown' : row.telemetry.executionPath.path);
  for (const row of rows) {
    const key = JSON.stringify([row.provider, row.lane, pathOf(row)]);
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return [...groups.values()].map(group => {
    const head = group[0];
    if (!head) throw new Error('empty latency group');
    const completed = group.filter(r => r.outcome.kind === 'ok');
    const first = (event: 'first-byte' | 'first-content-event') => completed.flatMap(r => (r.telemetry.firstByte.kind === 'measured' && r.telemetry.firstByte.event === event ? [r.telemetry.firstByte.ms] : []));
    const firstByte = first('first-byte'), firstContent = first('first-content-event');
    return {
      provider: head.provider, lane: head.lane, executionPath: pathOf(head),
      calls: group.length, completed: completed.length,
      timeouts: group.filter(r => r.outcome.kind === 'error' && r.outcome.error === 'timeout').length,
      errors: group.filter(r => r.outcome.kind === 'error' && r.outcome.error !== 'timeout').length,
      totalMs: quantiles(completed.map(r => r.outcome.ms)),
      firstByteMs: quantiles(firstByte),
      firstContentEventMs: quantiles(firstContent),
      ttftUnavailable: completed.length - firstByte.length - firstContent.length,
    };
  }).sort((a, b) => `${a.provider}${a.lane}${a.executionPath}`.localeCompare(`${b.provider}${b.lane}${b.executionPath}`));
}
