// SCB-15 D1 regressions: expansion reports account for an explicit cohort of units
// (task x provider x lane x evaluation), mark missing units, exclude out-of-cohort rows
// and refuse duplicate attempts. Input: repro-buildreport.ts (empty / once / twice).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import * as fixtures from './fixtures.ts';
import * as schema from './schema.ts';
import { v21Tasks } from './tasks.ts';
import * as verify from './verify.ts';

const rows = fixtures.sampleRows(new Date('2026-10-29T00:00:00Z'));
const first = rows[0];
assert.ok(first);
const amazon = v21Tasks.tasks.find(t => t.id === first.taskId);
assert.ok(amazon);
const raw = { kind: 'raw' } as const;
const amazonUnit = { taskId: amazon.id, provider: 'fake', lane: 'default', evaluation: raw } as const;
const manifestWith = (cohort: unknown, tasks: readonly unknown[] = [amazon]) => schema.manifestSchema.parse({ formatVersion: 1, version: 'v2.1', tasks, cohort });
const build = (args: { manifest: schema.Manifest; rows: readonly schema.OutcomeRow[]; assume?: verify.EvaluationAssumption }) => verify.buildReport({
  manifest: args.manifest, rows: args.rows, live: verify.liveLookup({ kind: 'disabled' }), liveMode: 'disabled',
  raw: { tasks: '', outcomes: '' }, cohortOverride: { kind: 'none' }, assumeEvaluation: args.assume ?? { kind: 'none' }, env: {},
});

test('D1 repro-buildreport: an expected unit with no row is missing; one row counts once; two rows make the report invalid', async () => {
  const manifest = manifestWith({ kind: 'expected', units: [amazonUnit] });
  const empty = await build({ manifest, rows: [] });
  assert.equal(empty.accounting.kind, 'valid');
  assert.ok(empty.accounting.kind === 'valid');
  assert.deepEqual(empty.accounting.coverage, { kind: 'expected', expectedUnits: 1, submittedUnits: 0, missingUnits: 1 });
  assert.deepEqual(empty.accounting.counts, { hardened: { 'missing-unit': 1 } });
  assert.deepEqual(empty.accounting.units, [{ kind: 'missing', unit: amazonUnit, taskKind: 'hardened' }]);

  const once = await build({ manifest, rows: [first] });
  assert.ok(once.accounting.kind === 'valid');
  assert.deepEqual(once.accounting.counts, { hardened: { pass: 1 } });
  assert.deepEqual(once.accounting.coverage, { kind: 'expected', expectedUnits: 1, submittedUnits: 1, missingUnits: 0 });

  const twice = await build({ manifest, rows: [first, first] });
  assert.equal(twice.accounting.kind, 'invalid');
  assert.ok(twice.accounting.kind === 'invalid');
  assert.deepEqual(twice.accounting.duplicates.map(d => ({ unit: d.unit, rows: d.attempts.map(a => a.sourceRow) })), [{ unit: amazonUnit, rows: [0, 1] }]);
  assert.equal('counts' in twice.accounting, false);
  assert.equal('latency' in twice.accounting, false);
  assert.equal('units' in twice.accounting, false);
});

test('D1 out-of-cohort and unknown-task rows are listed and excluded from counts and latency', async () => {
  const manifest = manifestWith({ kind: 'expected', units: [amazonUnit] });
  const other = { ...first, provider: 'oracle' as const };
  const stray = { ...first, taskId: 'not-a-task' };
  const report = await build({ manifest, rows: [other, first, stray, other] });
  assert.ok(report.accounting.kind === 'valid');
  assert.deepEqual(report.accounting.excluded.map(e => [e.sourceRow, e.reason]), [[0, 'out-of-cohort'], [2, 'unknown-task'], [3, 'out-of-cohort']]);
  assert.deepEqual(report.accounting.counts, { hardened: { pass: 1 } });
  assert.deepEqual(report.accounting.latency.map(g => [g.provider, g.calls]), [['fake', 1]]);
});

test('D1 evaluation is part of unit identity: a raw row and an agent row for the same task are two units', async () => {
  const drift = v21Tasks.tasks.find(t => t.id === 'v21-drift-npm-pnpm');
  assert.ok(drift);
  const rawRow = rows.find(r => r.taskId === drift.id);
  assert.ok(rawRow);
  const agentRow: schema.OutcomeRow = { ...rawRow, answer: { kind: 'extracted', model: 'claude-haiku-5-5', value: { version: '12.15.0' } }, evaluation: { kind: 'agent', model: 'claude-haiku-5-5' } };
  const units = [{ taskId: drift.id, provider: 'fake', lane: 'default', evaluation: raw }, { taskId: drift.id, provider: 'fake', lane: 'default', evaluation: { kind: 'agent', model: 'claude-haiku-5-5' } }];
  const report = await build({ manifest: manifestWith({ kind: 'expected', units }, [drift]), rows: [rawRow, agentRow] });
  assert.ok(report.accounting.kind === 'valid');
  assert.deepEqual(report.accounting.counts, { drift: { unavailable: 2 } });
  // An agent row with no extracted answer (provider or model failure) still names its model.
  const failed: schema.OutcomeRow = { ...rawRow, answer: { kind: 'none' }, evaluation: { kind: 'agent', model: 'claude-haiku-5-5' } };
  const failedReport = await build({ manifest: manifestWith({ kind: 'expected', units }, [drift]), rows: [failed] });
  assert.ok(failedReport.accounting.kind === 'valid');
  assert.deepEqual(failedReport.accounting.coverage, { kind: 'expected', expectedUnits: 2, submittedUnits: 1, missingUnits: 1 });
});

test('D1 legacy answer:none rows need an explicit evaluation assumption, which the report records', async () => {
  const { evaluation: _drop, ...legacy } = first;
  const manifest = manifestWith({ kind: 'submitted-only' });
  await assert.rejects(build({ manifest, rows: [legacy] }), /row 0 .*--assume-evaluation/);
  const report = await build({ manifest, rows: [legacy], assume: { kind: 'assume', evaluation: raw } });
  assert.deepEqual(report.inputs.evaluationAssumption, { kind: 'assume', evaluation: raw, appliedToRows: 1 });
  assert.deepEqual(report.inputs.attemptPolicy, { kind: 'reject-duplicates' });
  assert.deepEqual(report.inputs.cohort, { source: { kind: 'manifest' }, cohort: { kind: 'submitted-only' } });
  assert.ok(report.accounting.kind === 'valid');
  assert.deepEqual(report.accounting.coverage, { kind: 'submitted-only', submittedUnits: 1 });
});

test('D1 extracted answers must agree with the declared evaluation', async () => {
  const manifest = manifestWith({ kind: 'submitted-only' });
  const extracted: schema.OutcomeRow = { ...first, answer: { kind: 'extracted', model: 'claude-haiku-5-5', value: 'x' }, evaluation: raw };
  await assert.rejects(build({ manifest, rows: [extracted] }), /row 0/);
  await assert.rejects(build({ manifest, rows: [{ ...extracted, evaluation: { kind: 'agent', model: 'other-model' } }] }), /row 0/);
  const { evaluation: _drop, ...implied } = extracted;
  const report = await build({ manifest, rows: [implied] });
  assert.ok(report.accounting.kind === 'valid' && report.accounting.units[0]?.unit.evaluation.kind === 'agent');
});

test('D1 cohort entries are validated: known tasks only, no duplicates', () => {
  assert.throws(() => manifestWith({ kind: 'expected', units: [amazonUnit, amazonUnit] }), /Duplicate cohort unit/);
  assert.throws(() => manifestWith({ kind: 'expected', units: [{ ...amazonUnit, taskId: 'nope' }] }), /unknown task/);
  assert.deepEqual(schema.manifestSchema.parse({ formatVersion: 1, version: 'v2.1', tasks: [amazon] }).cohort, { kind: 'submitted-only' });
});

test('D1 a submitted-only report never implies complete coverage and still rejects duplicates', async () => {
  const manifest = manifestWith({ kind: 'submitted-only' });
  const report = await build({ manifest, rows: [first] });
  assert.ok(report.accounting.kind === 'valid');
  assert.deepEqual(report.accounting.coverage, { kind: 'submitted-only', submittedUnits: 1 });
  assert.equal((await build({ manifest, rows: [first, first] })).accounting.kind, 'invalid');
});

test('D1 the sample manifest declares its cohort and the sample outcomes form a complete valid report', async () => {
  const manifest = fixtures.sampleManifest(rows);
  assert.equal(manifest.cohort.kind, 'expected');
  const report = await build({ manifest, rows });
  assert.ok(report.accounting.kind === 'valid');
  assert.deepEqual(report.accounting.coverage, { kind: 'expected', expectedUnits: rows.length, submittedUnits: rows.length, missingUnits: 0 });
  assert.deepEqual(report.accounting.excluded, []);
  assert.deepEqual(report.accounting.counts.hardened, { pass: 1, blocked: 2, 'provider-error': 2 });
  assert.deepEqual(report.accounting.counts['api-fetch'], { pass: 3, mangled: 1, 'not-json': 1 });
  // D12: API passes whose target status was not observed are counted separately.
  assert.equal(report.accounting.statusUnverified, 2);
});

const exec = promisify(execFile);
const reportFile = z.object({ accounting: z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('valid'), coverage: z.unknown() }),
  z.object({ kind: z.literal('invalid'), duplicates: z.array(z.object({ attempts: z.array(z.object({ sourceRow: z.number() })) })) }),
]) });
const cli = new URL('./cli.ts', import.meta.url).pathname;
const runCli = (args: readonly string[]) => exec(process.execPath, ['--experimental-strip-types', cli, ...args], { timeout: 30000 });

test('D1 CLI: verify reports missing units for an incomplete file and writes an invalid report for duplicates', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'v21-accounting-'));
  await runCli(['sample', '--dir', dir]);
  const manifest = join(dir, 'manifest.json');
  const lines = (await readFile(join(dir, 'outcomes.jsonl'), 'utf8')).trim().split('\n');
  await writeFile(join(dir, 'incomplete.jsonl'), `${lines.slice(2).join('\n')}\n`);
  await writeFile(join(dir, 'duplicated.jsonl'), `${[...lines, lines[0]].join('\n')}\n`);

  await runCli(['verify', '--tasks', manifest, '--outcomes', join(dir, 'incomplete.jsonl'), '--out', join(dir, 'incomplete.json')]);
  const incomplete = reportFile.parse(JSON.parse(await readFile(join(dir, 'incomplete.json'), 'utf8')));
  assert.ok(incomplete.accounting.kind === 'valid');
  assert.deepEqual(incomplete.accounting.coverage, { kind: 'expected', expectedUnits: lines.length, submittedUnits: lines.length - 2, missingUnits: 2 });

  await assert.rejects(runCli(['verify', '--tasks', manifest, '--outcomes', join(dir, 'duplicated.jsonl'), '--out', join(dir, 'duplicated.json')]), /invalid report: 1 duplicate unit/);
  const duplicated = reportFile.parse(JSON.parse(await readFile(join(dir, 'duplicated.json'), 'utf8')));
  assert.ok(duplicated.accounting.kind === 'invalid');
  assert.deepEqual(duplicated.accounting.duplicates[0]?.attempts.map(a => a.sourceRow), [0, lines.length]);
});

// sol-diff-review finding 1: an agent unit whose model returned no answer must not take raw-body credit.
// Inputs: the passing Context.dev heading sample and the npm drift sample, with their answers removed.
test('D1 an agent unit with no extracted answer does not pass on raw content', async () => {
  const at = new Date('2026-10-29T00:00:00Z');
  const sample = fixtures.sampleRows(at);
  const heading = sample.find(r => r.taskId === 'v21-md-contextdev-retrieve-batch' && r.answer.kind === 'extracted');
  const npm = sample.find(r => r.taskId.startsWith('v21-drift-npm'));
  assert.ok(heading && npm);
  const md = v21Tasks.tasks.find(t => t.id === heading.taskId);
  const dr = v21Tasks.tasks.find(t => t.id === npm.taskId);
  assert.ok(md?.kind === 'markdown-structure' && dr?.kind === 'drift');
  const agent = { kind: 'agent', model: 'claude-haiku-5-5' } as const;
  const noAnswer = (row: schema.OutcomeRow) => ({ ...row, provider: 'fake' as const, lane: 'default' as const, answer: { kind: 'none' as const }, evaluation: agent });
  const unit = (taskId: string) => ({ taskId, provider: 'fake', lane: 'default', evaluation: agent });
  const live: verify.LiveLookup = async () => ({ kind: 'ok', version: dr.frozen.version, url: 'stub', checkedAt: at.toISOString(), published: { kind: 'known', at: '2020-01-01T00:00:00.000Z' } });
  const run = (rows: readonly schema.OutcomeRow[], assume: verify.EvaluationAssumption) => verify.buildReport({
    manifest: manifestWith({ kind: 'expected', units: [unit(md.id), unit(dr.id)] }, [md, dr]), rows, live, liveMode: 'queried',
    raw: { tasks: '', outcomes: '' }, cohortOverride: { kind: 'none' }, assumeEvaluation: assume, env: {},
  });
  for (const [label, rows, assume] of [
    ['explicit agent evaluation', [noAnswer(heading), noAnswer(npm)], { kind: 'none' }],
    ['CLI --assume-evaluation agent', [{ ...noAnswer(heading), evaluation: undefined }, { ...noAnswer(npm), evaluation: undefined }], { kind: 'assume', evaluation: agent }],
  ] as const) {
    const report = await run(rows, assume);
    assert.ok(report.accounting.kind === 'valid', label);
    assert.equal(report.accounting.counts['markdown-structure']?.pass, undefined, label);
    assert.equal(report.accounting.counts.drift?.pass, undefined, label);
    const judgements = report.accounting.units.flatMap(u => (u.kind === 'submitted' ? [u.judgement] : []));
    assert.equal(judgements.length, 2, label);
    for (const j of judgements) assert.ok(j.checks.some(c => !c.pass && /no extracted answer/.test(c.note)), `${label}: ${j.kind} ${JSON.stringify(j.checks)}`);
    assert.ok(!judgements.some(j => j.checks.some(c => c.name === 'raw-presence')), label);
  }
});
