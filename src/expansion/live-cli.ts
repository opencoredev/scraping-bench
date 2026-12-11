// SCB-16 live campaign CLI. Paid commands (pilot, run, extract) load keys from WEB_BENCH_ENV_FILE
// (default /home/leo/web-bench/.env) into this process only; nothing prints or stores a secret.
//
//   npm run v21:live -- freeze  --campaign v21-live-20261030
//   npm run v21:live -- run     --campaign v21-live-20261030 --wave retail|spa-api|docs|all
//   npm run v21:live -- extract --campaign v21-live-20261030
//   npm run v21:live -- report  --campaign v21-live-20261030
//   npm run v21:live -- status  --campaign v21-live-20261030
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { adapters } from '../adapters/index.ts';
import { scrapeLanes } from '../adapters/lanes.ts';
import { ModelClient } from '../model/index.ts';
import { agentRowsPath, callKey, freezeManifest, withCampaignLock, withLedgerTelemetry, liveConfigSchema, pathsFor, publicRow, rawRowsPath, readLedger, readRows, runExtraction, runWave, sha256, spentSoFar, writeJson, type CampaignPaths, type LiveConfig } from './live.ts';
import { buildSummary } from './live-summary.ts';
import { manifestSchema, type ExpansionKind, type Manifest, type OutcomeRow } from './schema.ts';
import { buildReport, liveLookup } from './verify.ts';

const WAVES: Readonly<Record<string, ReadonlySet<ExpansionKind> | null>> = {
  retail: new Set(['hardened']), 'spa-api': new Set(['rendered-field', 'api-fetch']), docs: new Set(['markdown-structure', 'drift']), all: null,
};
const out = (value: unknown) => process.stdout.write(`${JSON.stringify(value)}\n`);

const correctionSchema = z.discriminatedUnion('kind', [
  /** A frozen check that could not be satisfied as written; applied to report.json only. */
  z.object({ kind: z.literal('drop-assertion'), taskId: z.string(), text: z.string(), foundAt: z.iso.datetime(), reason: z.string(), short: z.string() }),
  /** A grader code fix; it applies to both reports, so the cells it changed are listed here with their old counts. */
  z.object({ kind: z.literal('grader-fix'), code: z.string(), commit: z.string(), foundAt: z.iso.datetime(), reason: z.string(), short: z.string(),
    changes: z.array(z.object({ track: z.string(), provider: z.string(), lane: z.enum(['default', 'tuned']), evaluation: z.string(), before: z.number(), after: z.number(), n: z.number() })) }),
]);
const correctionsSchema = z.object({ formatVersion: z.literal(1), note: z.string(), corrections: z.array(correctionSchema) });
export type Correction = z.infer<typeof correctionSchema>;
async function loadCorrections(paths: CampaignPaths): Promise<Correction[]> {
  try { return correctionsSchema.parse(JSON.parse(await readFile(join(paths.publicDir, 'corrections.json'), 'utf8'))).corrections; }
  catch (e) { if (e instanceof Error && 'code' in e && e.code === 'ENOENT') return []; throw e; }
}
/** The frozen manifest with documented grader corrections applied; the frozen file itself is never rewritten. */
export function applyCorrections(manifest: Manifest, corrections: readonly Correction[]): Manifest {
  return manifestSchema.parse({ ...manifest, tasks: manifest.tasks.map(t => {
    const mine = corrections.flatMap(c => (c.kind === 'drop-assertion' && c.taskId === t.id ? [c] : []));
    if (!mine.length) return t;
    if (t.kind !== 'hardened') throw new Error(`${t.id}: drop-assertion applies to hardened tasks only`);
    const kept = t.assertions.filter(a => !(a.kind === 'phrase' && mine.some(c => c.text === a.text)));
    if (kept.length !== t.assertions.length - mine.length) throw new Error(`${t.id}: a correction names a phrase the task does not have`);
    return { ...t, assertions: kept };
  }) });
}

async function load(paths: CampaignPaths): Promise<{ config: LiveConfig; manifest: Manifest; manifestText: string }> {
  const manifestText = await readFile(join(paths.publicDir, 'manifest.json'), 'utf8');
  const config = liveConfigSchema.parse(JSON.parse(await readFile(join(paths.publicDir, 'config.json'), 'utf8')));
  if (sha256(manifestText) !== config.manifestSha256) throw new Error('manifest.json does not match the frozen manifestSha256 in config.json');
  return { config, manifest: manifestSchema.parse(JSON.parse(manifestText)), manifestText };
}
function loadSecrets(config: LiveConfig): void {
  process.loadEnvFile(process.env.WEB_BENCH_ENV_FILE ?? '/home/leo/web-bench/.env');
  process.env.WEB_BENCH_JINA_TOKEN_BUDGET = config.env.WEB_BENCH_JINA_TOKEN_BUDGET;
  // Spider: same auth and metered balance guard as the v2 campaign.
  process.env.SPIDER_AUTH_MODE = 'key';
  process.env.SPIDER_METER_BALANCE = '1';
}
function modelToken(): string {
  // Reuse the configured local model proxy key, as scripts/v2-campaign.mjs does; never print or persist it.
  return process.env.ANTHROPIC_AUTH_TOKEN ?? execFileSync('python3', ['-c', "import yaml; from pathlib import Path; print(yaml.safe_load(Path('/home/leo/.cli-proxy-api/config.yaml').read_text())['api-keys'][0])"], { encoding: 'utf8' }).trim();
}
function stopSignal(): AbortSignal {
  const controller = new AbortController();
  // First Ctrl-C stops new dispatches and lets in-flight calls settle into the ledger.
  process.once('SIGINT', () => { process.stderr.write('stopping after in-flight calls\n'); controller.abort(new Error('operator stop')); });
  return controller.signal;
}

async function main(argv: readonly string[]): Promise<void> {
  const [command, ...rest] = argv;
  const { values } = parseArgs({ args: [...rest], options: { campaign: { type: 'string' }, wave: { type: 'string' }, root: { type: 'string' } } });
  if (!values.campaign) throw new Error('--campaign is required');
  const paths = pathsFor(values.campaign, values.root);
  switch (command) {
    case 'freeze': {
      const target = join(paths.publicDir, 'manifest.json');
      try { await readFile(target); throw new Error(`${target} exists; a frozen manifest is never replaced`); } catch (e) { if (!(e instanceof Error && 'code' in e && e.code === 'ENOENT')) throw e; }
      const providers = ['string', 'firecrawl', 'contextdev', 'tinyfish', 'spider', 'linkup', 'scrapfly', 'browserbase', 'jina'] as const;
      // Scrapfly's wallet funds its default lane plus about eight browser renders, so its tuned lane is a matched panel of
      // the client-rendered tasks, declared before any call (Sol plan review, finding 6).
      const exclude = (t: { readonly kind: string }, provider: string, lane: string) => (provider === 'scrapfly' && lane === 'tuned' && t.kind !== 'rendered-field' ? 'Scrapfly wallet funds tuned (render_js, ~6 credits) only for the five client-rendered tasks' : null);
      const { manifest, log, declaredNotRun } = await freezeManifest({ providers, lanes: ['default', 'tuned'], exclude });
      await mkdir(paths.publicDir, { recursive: true });
      await writeJson(target, manifest);
      await writeJson(join(paths.publicDir, 'freeze-log.json'), { frozenAt: new Date().toISOString(), host: 'ms-a2', log, declaredNotRun });
      out({ manifest: target, sha256: sha256(await readFile(target, 'utf8')), tasks: manifest.tasks.length, units: manifest.cohort.kind === 'expected' ? manifest.cohort.units.length : 0 });
      return;
    }
    case 'run': {
      const { config, manifest } = await load(paths);
      const kinds = WAVES[values.wave ?? ''];
      if (kinds === undefined) throw new Error(`--wave must be one of ${Object.keys(WAVES).join(', ')}`);
      loadSecrets(config);
      const stats = await withCampaignLock(paths, () => runWave({ config, manifest, paths, kinds, adapters, stop: stopSignal(), report: out }));
      out({ wave: values.wave, ...stats });
      return;
    }
    case 'extract': {
      const { config, manifest } = await load(paths);
      // No transport retries: each model attempt gets its own ledger reservation; a failed attempt is retried only by a later run.
      const client = new ModelClient({ token: modelToken(), retries: 0 });
      out(await withCampaignLock(paths, () => runExtraction({ config, manifest, paths, client, stop: stopSignal(), concurrency: 4, report: out })));
      return;
    }
    case 'status': {
      const { config, manifest } = await load(paths);
      const spent = spentSoFar(await readLedger(join(paths.publicDir, 'calls.jsonl')));
      const raw = await readRows(rawRowsPath(paths)), agent = await readRows(agentRowsPath(paths));
      out({ campaign: config.campaignId, tasks: manifest.tasks.length, expectedUnits: manifest.cohort.kind === 'expected' ? manifest.cohort.units.length : null, rawRows: raw.length, agentRows: agent.length, providerUsd: Object.fromEntries(spent.providerUsd), walletUsed: Object.fromEntries(spent.wallet), modelUsd: spent.modelUsd });
      return;
    }
    case 'report': {
      const { config, manifest, manifestText } = await load(paths);
      const corrections = await loadCorrections(paths);
      const corrected = applyCorrections(manifest, corrections);
      const ledger = await readLedger(join(paths.publicDir, 'calls.jsonl'));
      const requests = new Map(ledger.flatMap(e => (e.kind === 'settle' ? [[e.key, e.requests] as const] : [])));
      const settled = (r: OutcomeRow) => { const q = requests.get(callKey(r)); return q ? withLedgerTelemetry(r, q) : r; };
      const rows = [...await readRows(rawRowsPath(paths)), ...await readRows(agentRowsPath(paths))].map(settled);
      const outcomesText = rows.map(r => JSON.stringify(r)).join('\n') + '\n';
      // One registry lookup per ref serves both reports, so both grade against the same live values.
      const live = liveLookup({ kind: 'query' });
      const grade = (m: Manifest, tasksText: string) => buildReport({ manifest: m, rows, live, liveMode: 'queried', raw: { tasks: tasksText, outcomes: outcomesText }, cohortOverride: { kind: 'none' }, assumeEvaluation: { kind: 'none' }, env: process.env });
      const frozen = await grade(manifest, manifestText);
      const correctedText = JSON.stringify(corrected);
      const report = corrections.length ? await grade(corrected, correctedText) : frozen;
      const reportPath = join(paths.publicDir, 'report.json');
      await writeJson(reportPath, report);
      await writeJson(join(paths.publicDir, 'report-frozen.json'), frozen);
      if (report.accounting.kind === 'invalid' || frozen.accounting.kind === 'invalid') throw new Error('invalid report: duplicate units');
      await writeFile(join(paths.publicDir, 'rows.jsonl'), rows.map(r => JSON.stringify(publicRow(r))).join('\n') + '\n');
      const displayNames = Object.fromEntries(Object.values(adapters).map(a => [a.id, a.displayName]));
      const summary = buildSummary({ config, manifest: corrected, report, frozenReport: frozen, corrections, rows, ledger, reportSha256: sha256(await readFile(reportPath, 'utf8')), displayNames, tunedSettings: scrapeLanes });
      await writeJson(join(paths.publicDir, 'summary.json'), summary);
      out({ report: reportPath, coverage: report.accounting.coverage, excluded: report.accounting.excluded.length, spend: summary.spend });
      return;
    }
    default: throw new Error(`unknown command ${command ?? '(none)'}; use freeze, run, extract, status or report`);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main(process.argv.slice(2)).catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
