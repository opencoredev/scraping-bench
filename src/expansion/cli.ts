// v2.1 expansion CLI. Standalone: it does not read or write the legacy four-track results.
//
//   node --experimental-strip-types src/expansion/cli.ts tasks --out <manifest.json>
//   node --experimental-strip-types src/expansion/cli.ts sample --dir <dir>
//   node --experimental-strip-types src/expansion/cli.ts verify --tasks <manifest.json> --outcomes <rows.jsonl> --out <report.json> [--live]
//       [--cohort <cohort.json>] [--assume-evaluation raw|agent:<model>]
//   node --experimental-strip-types src/expansion/cli.ts roadmap
//   node --experimental-strip-types src/expansion/cli.ts burst --concurrency 4 --calls 40 [--delay-ms 25] [--rate-limit-every 0]
//   node --experimental-strip-types src/expansion/cli.ts burst-plan --concurrency 50 --calls 500 --per-call-usd 0.002
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { burstGuard, burstPlan, httpCall, runBurst, startMockProvider } from './burst.ts';
import type { EvaluationAssumption } from './accounting.ts';
import { sampleManifest, sampleRows } from './fixtures.ts';
import { cohortSchema, manifestSchema, outcomeRowSchema, type OutcomeRow } from './schema.ts';
import { v21Tasks } from './tasks.ts';
import { buildReport, liveLookup, sha256, type CohortOverride } from './verify.ts';

export const roadmapSchema = z.object({
  formatVersion: z.literal(1),
  issue: z.string(),
  scoreboard: z.string(),
  states: z.object({ implemented: z.string(), scaffold: z.string(), planned: z.string() }),
  tracks: z.array(z.object({
    id: z.string(), release: z.enum(['v2.1', 'v2.5', 'v3']), state: z.enum(['implemented', 'scaffold', 'planned']),
    verifier: z.string().nullable(), measures: z.string(), openWork: z.array(z.string()), tasks: z.string().optional(),
  })),
});

export function parseOutcomes(text: string): OutcomeRow[] {
  return text.split('\n').filter(line => line.trim()).map((line, i) => {
    const parsed = outcomeRowSchema.safeParse(JSON.parse(line));
    if (!parsed.success) throw new Error(`outcomes line ${i + 1}: ${parsed.error.message}`);
    return parsed.data;
  });
}

/** `raw` or `agent:<model>`: how legacy rows with no evaluation and no extracted answer were graded. */
export function parseAssumption(value: string | undefined): EvaluationAssumption {
  if (value === undefined) return { kind: 'none' };
  if (value === 'raw') return { kind: 'assume', evaluation: { kind: 'raw' } };
  const model = /^agent:(.+)$/.exec(value)?.[1];
  if (model) return { kind: 'assume', evaluation: { kind: 'agent', model } };
  throw new Error('--assume-evaluation must be raw or agent:<model>');
}

const write = (path: string, value: unknown) => writeFile(path, `${JSON.stringify(value, null, 2)}\n`);
const integer = (value: string | undefined, name: string, fallback: number): number => {
  if (value === undefined) return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0) throw new Error(`--${name} must be a non-negative integer`);
  return n;
};

async function main(argv: readonly string[]): Promise<void> {
  const [command, ...rest] = argv;
  const { values } = parseArgs({ args: [...rest], options: {
    out: { type: 'string' }, dir: { type: 'string' }, tasks: { type: 'string' }, outcomes: { type: 'string' }, live: { type: 'boolean', default: false },
    cohort: { type: 'string' }, 'assume-evaluation': { type: 'string' },
    concurrency: { type: 'string' }, calls: { type: 'string' }, 'delay-ms': { type: 'string' }, 'rate-limit-every': { type: 'string' }, 'per-call-usd': { type: 'string' },
  } });
  switch (command) {
    case 'tasks': {
      const manifest = manifestSchema.parse(v21Tasks);
      if (values.out) await write(values.out, manifest); else process.stdout.write(`${JSON.stringify(manifest, null, 2)}\n`);
      return;
    }
    case 'sample': {
      if (!values.dir) throw new Error('sample needs --dir');
      await mkdir(values.dir, { recursive: true });
      const rows = sampleRows(new Date());
      await write(join(values.dir, 'manifest.json'), sampleManifest(rows));
      await writeFile(join(values.dir, 'outcomes.jsonl'), rows.map(r => JSON.stringify(outcomeRowSchema.parse(r))).join('\n') + '\n');
      process.stdout.write(`${JSON.stringify({ manifest: join(values.dir, 'manifest.json'), outcomes: join(values.dir, 'outcomes.jsonl') })}\n`);
      return;
    }
    case 'verify': {
      if (!values.tasks || !values.outcomes || !values.out) throw new Error('verify needs --tasks, --outcomes and --out');
      const rawTasks = await readFile(values.tasks, 'utf8');
      const rawOutcomes = await readFile(values.outcomes, 'utf8');
      const rawCohort = values.cohort === undefined ? null : await readFile(values.cohort, 'utf8');
      const cohortOverride: CohortOverride = rawCohort === null ? { kind: 'none' } : { kind: 'file', cohort: cohortSchema.parse(JSON.parse(rawCohort)), sha256: sha256(rawCohort) };
      const report = await buildReport({
        manifest: manifestSchema.parse(JSON.parse(rawTasks)), rows: parseOutcomes(rawOutcomes),
        live: liveLookup(values.live ? { kind: 'query' } : { kind: 'disabled' }), liveMode: values.live ? 'queried' : 'disabled',
        raw: { tasks: rawTasks, outcomes: rawOutcomes }, cohortOverride, assumeEvaluation: parseAssumption(values['assume-evaluation']), env: process.env,
      });
      await write(values.out, report);
      const { accounting } = report;
      if (accounting.kind === 'invalid') {
        process.stdout.write(`${JSON.stringify({ out: values.out, accounting: 'invalid', duplicates: accounting.duplicates.map(d => ({ unit: d.unit, rows: d.attempts.map(a => a.sourceRow) })), excluded: accounting.excluded.length })}\n`);
        throw new Error(`invalid report: ${accounting.duplicates.length} duplicate unit(s) under ${accounting.policy.kind}; no counts or latency written`);
      }
      process.stdout.write(`${JSON.stringify({ out: values.out, accounting: 'valid', coverage: accounting.coverage, excluded: accounting.excluded.length, counts: accounting.counts, statusUnverified: accounting.statusUnverified })}\n`);
      return;
    }
    case 'roadmap': {
      const roadmap = roadmapSchema.parse(JSON.parse(await readFile(new URL('./roadmap.json', import.meta.url), 'utf8')));
      process.stdout.write(`${JSON.stringify(roadmap.tracks.map(t => ({ id: t.id, release: t.release, state: t.state })), null, 2)}\n`);
      return;
    }
    case 'burst': {
      const concurrency = integer(values.concurrency, 'concurrency', 4);
      const calls = integer(values.calls, 'calls', 40);
      const delayMs = integer(values['delay-ms'], 'delay-ms', 25);
      const every = integer(values['rate-limit-every'], 'rate-limit-every', 0);
      const decision = burstGuard({ concurrency, calls, target: { kind: 'local-mock', delayMs }, env: process.env });
      if (decision.kind === 'refused') throw new Error(decision.reason);
      const mock = await startMockProvider({ delayMs, rateLimitEvery: every || null });
      try {
        process.stdout.write(`${JSON.stringify(await runBurst({ concurrency, calls, execute: httpCall(mock.url, 5000) }), null, 2)}\n`);
      } finally { await mock.close(); }
      return;
    }
    case 'burst-plan': {
      const perCall = Number(values['per-call-usd'] ?? 'NaN');
      if (!Number.isFinite(perCall) || perCall < 0) throw new Error('burst-plan needs --per-call-usd');
      process.stdout.write(`${JSON.stringify(burstPlan({ concurrency: integer(values.concurrency, 'concurrency', 50), calls: integer(values.calls, 'calls', 500), perCallUsdCeiling: perCall }), null, 2)}\n`);
      return;
    }
    default: throw new Error(`unknown command ${command ?? '(none)'}; use tasks, sample, verify, roadmap, burst or burst-plan`);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main(process.argv.slice(2)).catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
