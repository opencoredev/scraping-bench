// SCB-16 site dataset: per-track results from the graded report, kept as separate tracks.
// No cross-track total; ranks carry Wilson intervals and ties instead of a single winner.
import type { LedgerEvent, LiveConfig } from './live.ts';
import { callKey, spentSoFar } from './live.ts';
import type { ExpansionKind, Manifest, OutcomeRow } from './schema.ts';
import type { Report, UnitResult } from './verify.ts';

/** Wilson score interval at 95%. */
export function wilson(pass: number, n: number): readonly [number, number] {
  if (n === 0) return [0, 1];
  const z = 1.959964, p = pass / n, d = 1 + (z * z) / n;
  const c = p + (z * z) / (2 * n), m = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  // The exact endpoints for 0/n and n/n are 0 and 1; floating point lands a hair inside them.
  return [pass === 0 ? 0 : Math.max(0, (c - m) / d), pass === n ? 1 : Math.min(1, (c + m) / d)];
}
const pct = (xs: readonly number[], q: number): number | null => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.ceil(q * s.length) - 1)] ?? null; };

/** What counts as success per track. Drift = the value at fetch time when the registry moved after freeze. */
export function unitSuccess(u: Extract<UnitResult, { kind: 'submitted' }>): boolean {
  const j = u.judgement;
  return j.verdict === 'pass' || (j.kind === 'drift' && j.verdict === 'drift');
}
export const TRACKS: readonly { readonly kind: ExpansionKind; readonly label: string; readonly success: string }[] = [
  { kind: 'hardened', label: 'Protected retail pages', success: 'every site-specific content check holds, no challenge signature, landed on the requested or a known-moved URL' },
  { kind: 'rendered-field', label: 'Client-rendered public pages', success: 'raw: an accepted value is in the returned body; agent: Haiku returns an accepted value' },
  { kind: 'api-fetch', label: 'Direct JSON endpoints', success: 'body parses as strict JSON and every typed field check holds' },
  { kind: 'markdown-structure', label: 'Docs H1 structure', success: 'raw: the first Markdown H1 is the page H1; agent: Haiku returns the page H1 exactly' },
  { kind: 'drift', label: 'Live registry versions', success: 'raw: the key version appears; agent: Haiku returns it (a newer release published before the call also counts)' },
];

export interface Cell { readonly provider: string; readonly lane: string; readonly evaluation: string; readonly complete: boolean; readonly missing: number; readonly lenientPass: number; readonly statusReported: { readonly reported: number; readonly matched: number }; readonly n: number; readonly pass: number; readonly rate: number; readonly ci: readonly [number, number]; readonly verdicts: Readonly<Record<string, number>> }
export function buildSummary(args: { readonly config: LiveConfig; readonly manifest: Manifest; readonly report: Report; readonly frozenReport: Report; readonly corrections: readonly unknown[]; readonly rows: readonly OutcomeRow[]; readonly ledger: readonly LedgerEvent[]; readonly reportSha256: string; readonly displayNames: Readonly<Record<string, string>>; readonly tunedSettings: Readonly<Record<string, unknown>> }) {
  const acc = args.report.accounting;
  const frozenAcc = args.frozenReport.accounting;
  if (acc.kind !== 'valid' || frozenAcc.kind !== 'valid') throw new Error('report is invalid; no summary');
  // Pass counts under the frozen rules, for every cell a correction changed.
  const passOf = (units: readonly UnitResult[], provider: string, lane: string, evaluation: string, kind: ExpansionKind) =>
    units.filter(u => u.unit.provider === provider && u.unit.lane === lane && (u.unit.evaluation.kind === 'agent' ? `agent:${u.unit.evaluation.model}` : 'raw') === evaluation && kindOf.get(u.unit.taskId) === kind && u.kind === 'submitted' && unitSuccess(u)).length;
  const kindOf = new Map(args.manifest.tasks.map(t => [t.id, t.kind]));
  const evalName = (u: UnitResult) => (u.unit.evaluation.kind === 'agent' ? `agent:${u.unit.evaluation.model}` : 'raw');
  const skips = new Map(args.ledger.filter((e): e is Extract<LedgerEvent, { kind: 'skip' }> => e.kind === 'skip').map(e => [e.key, e.reason]));
  const tracks = TRACKS.map(track => {
    const units = acc.units.filter(u => kindOf.get(u.unit.taskId) === track.kind);
    const groups = new Map<string, { readonly provider: string; readonly lane: string; readonly evaluation: string; readonly units: UnitResult[] }>();
    for (const u of units) {
      const g = { provider: u.unit.provider, lane: u.unit.lane, evaluation: evalName(u) };
      const k = JSON.stringify([g.provider, g.lane, g.evaluation]);
      const entry = groups.get(k) ?? { ...g, units: [] };
      entry.units.push(u);
      groups.set(k, entry);
    }
    const cells: Cell[] = [...groups.values()].map(({ provider, lane, evaluation, units: us }) => {
      const verdicts: Record<string, number> = {};
      let pass = 0;
      for (const u of us) {
        const v = u.kind === 'missing' ? `not run: ${skips.get(callKey(u.unit)) ?? 'no row'}` : u.judgement.verdict;
        verdicts[v] = (verdicts[v] ?? 0) + 1;
        if (u.kind === 'submitted' && unitSuccess(u)) pass++;
      }
      const missing = us.filter(u => u.kind === 'missing').length;
      // Diagnostic only: JSON that fails strict integrity but whose fields pass once Markdown damage (a code fence) is undone.
      const lenientPass = us.filter(u => u.kind === 'submitted' && u.judgement.metrics.lenientPass === true).length;
      // Diagnostic only: target status as the provider reported it, and whether it matched the task's expected status.
      const reported = us.flatMap(u => (u.kind === 'submitted' && u.judgement.metrics.sourceStatusVerification === 'provider-reported' ? [u.judgement.metrics] : []));
      const statusReported = { reported: reported.length, matched: reported.filter(m => m.sourceStatus === m.expectedSourceStatus).length };
      return { provider, lane, evaluation, complete: missing === 0, missing, lenientPass, statusReported, n: us.length, pass, rate: us.length ? pass / us.length : 0, ci: wilson(pass, us.length), verdicts };
    });
    const views = [...new Set(cells.map(c => `${c.lane}|${c.evaluation}`))].map(v => {
      const [lane, evaluation] = v.split('|');
      // Only cells with every expected unit graded are ranked; a provider stopped by a floor is listed apart.
      const view = cells.filter(c => c.lane === lane && c.evaluation === evaluation);
      const ranked = view.filter(c => c.complete).sort((a, b) => b.rate - a.rate || a.provider.localeCompare(b.provider));
      const leader = ranked[0];
      return { lane, evaluation, incomplete: view.filter(c => !c.complete).map(c => ({ provider: c.provider, pass: c.pass, n: c.n, missing: c.missing })), ranked: ranked.map((c, i) => ({ provider: c.provider, position: i + 1, pass: c.pass, n: c.n, rate: c.rate, ci: c.ci, tiedWithLeader: leader !== undefined && c.ci[1] >= leader.ci[0] })) };
    });
    // Paired lanes: the same task, provider and evaluation under default and tuned.
    const paired = [...new Set(cells.map(c => `${c.provider}|${c.evaluation}`))].map(pe => {
      const [provider, evaluation] = pe.split('|');
      const byTask = (lane: string) => new Map(units.filter(u => u.unit.provider === provider && u.unit.lane === lane && evalName(u) === evaluation).map(u => [u.unit.taskId, u.kind === 'submitted' ? unitSuccess(u) : null]));
      const d = byTask('default'), t = byTask('tuned');
      const counts = { recovered: 0, lost: 0, bothPass: 0, bothFail: 0, incomplete: 0 };
      for (const [task, a] of d) { const b = t.get(task); if (a === null || b === null || b === undefined) counts.incomplete++; else if (!a && b) counts.recovered++; else if (a && !b) counts.lost++; else if (a) counts.bothPass++; else counts.bothFail++; }
      return { provider, evaluation, ...counts };
    });
    const perTask = units.map(u => ({ taskId: u.unit.taskId, provider: u.unit.provider, lane: u.unit.lane, evaluation: evalName(u), verdict: u.kind === 'missing' ? 'not run' : u.judgement.verdict, success: u.kind === 'submitted' && unitSuccess(u), note: u.kind === 'submitted' ? u.judgement.checks.filter(c => !c.pass).map(c => c.name).join(', ') : skips.get(callKey(u.unit)) ?? 'no row' }));
    const frozenRule = cells.flatMap(c => { const frozenPass = passOf(frozenAcc.units, c.provider, c.lane, c.evaluation, track.kind); return frozenPass === c.pass ? [] : [{ provider: c.provider, lane: c.lane, evaluation: c.evaluation, pass: frozenPass, n: c.n }]; });
    return { ...track, tasks: new Set(units.map(u => u.unit.taskId)).size, cells, views, paired, perTask, frozenRule };
  });
  const settles = args.ledger.filter((e): e is Extract<LedgerEvent, { kind: 'settle' }> => e.kind === 'settle');
  const models = args.ledger.filter((e): e is Extract<LedgerEvent, { kind: 'model' }> => e.kind === 'model');
  const providers = args.config.providers.map(p => {
    if (p.kind === 'not-run') return { id: p.id, name: args.displayNames[p.id] ?? p.id, status: 'not-run' as const, reason: p.reason };
    // One raw row per physical call; agent rows reuse the same response and would double count.
    const rows = args.rows.filter(r => r.provider === p.id && r.evaluation?.kind === 'raw');
    const mine = settles.filter(e => e.key.split('|')[1] === p.id);
    const errors: Record<string, number> = {};
    for (const r of rows) if (r.outcome.kind === 'error') errors[r.outcome.error] = (errors[r.outcome.error] ?? 0) + 1;
    const ok = rows.filter(r => r.outcome.kind === 'ok').map(r => r.outcome.ms);
    const ttfb = rows.flatMap(r => (r.telemetry.firstByte.kind === 'measured' ? [r.telemetry.firstByte.ms] : []));
    return {
      id: p.id, name: args.displayNames[p.id] ?? p.id, status: 'run' as const, tuned: args.tunedSettings[p.id] ?? null,
      calls: rows.length, ok: ok.length, errors, skipped: [...skips.keys()].filter(k => k.split('|')[1] === p.id && !k.endsWith('|agent')).length,
      billedUsd: mine.reduce((a, e) => a + e.billedUsd, 0), uncertainCalls: mine.filter(e => e.uncertain).length,
      wallet: p.wallet.kind === 'none' ? { kind: 'none', note: p.wallet.note } : { kind: p.wallet.kind, unit: p.wallet.kind === 'credits' ? p.wallet.unit : 'requests', start: p.wallet.start, floor: p.wallet.floor, used: mine.reduce((a, e) => a + e.walletUsed, 0) },
      latencyMs: { n: ok.length, p50: pct(ok, 0.5), p90: pct(ok, 0.9), denominator: 'successful calls only (errors and timeouts listed separately)' },
      ttfbMs: { n: ttfb.length, of: rows.length, p50: pct(ttfb, 0.5), definition: 'time from request to the first non-empty chunk of the provider response body, only when the unit made exactly one scrape request; header arrival is recorded separately in the ledger' },
      executionPath: Object.fromEntries([...new Set(rows.map(r => r.telemetry.executionPath.kind === 'unknown' ? 'unknown' : `${r.telemetry.executionPath.kind}:${r.telemetry.executionPath.path}`))].map(k => [k, rows.filter(r => (r.telemetry.executionPath.kind === 'unknown' ? 'unknown' : `${r.telemetry.executionPath.kind}:${r.telemetry.executionPath.path}`) === k).length])),
    };
  });
  const spent = spentSoFar(args.ledger);
  const times = args.rows.filter(r => r.evaluation?.kind === 'raw').map(r => r.startedAt).sort();
  return {
    formatVersion: 1, campaignId: args.config.campaignId, generatedAt: new Date().toISOString(),
    window: { firstCall: times[0] ?? null, lastCall: times.at(-1) ?? null },
    inputs: { manifestSha256: args.config.manifestSha256, reportSha256: args.reportSha256, model: args.config.model, timeoutMs: args.config.timeoutMs, capUsd: args.config.capUsd, env: args.config.env },
    coverage: acc.coverage, excluded: acc.excluded.length, statusUnverified: acc.statusUnverified,
    spend: {
      // Same accounting as the dispatch guards: uncertain bills at their reservation, open attempts listed apart.
      providersSettledUsd: settles.reduce((a, e) => a + e.billedUsd, 0), providersUnresolvedUsd: spent.providerReservedUsd, providerUncertainCalls: settles.filter(e => e.uncertain).length,
      modelUsd: spent.modelUsd, modelUnresolvedUsd: spent.modelReservedUsd, modelAttempts: models.length, modelFailedAttempts: models.filter(e => e.outcome.startsWith('error')).length,
      modelRepeatedUnits: [...new Set(models.map(e => e.key))].filter(k => models.filter(e => e.key === k).length > 1).length,
      truncatedEvidence: models.filter(e => e.truncated).length,
      unresolvedUnits: [...spent.unresolved],
      modelBasis: 'list-price estimate (Haiku 5.5 $1/$5 per M tokens); the calls went through the local subscription proxy',
    },
    corrections: args.corrections, declaredNotRun: args.config.declaredNotRun, providers, tracks,
    tasks: args.manifest.tasks.map(t => ({ id: t.id, kind: t.kind, site: t.site, url: t.url, key: t.kind === 'hardened' ? t.assertions.map(a => (a.kind === 'phrase' ? a.text : a.kind === 'any-phrase' ? a.texts.join(' | ') : a.source)) : t.kind === 'markdown-structure' ? [t.expectedH1] : t.kind === 'rendered-field' ? [...t.accept] : t.kind === 'drift' ? [t.frozen.version] : t.kind === 'api-fetch' ? t.assertions.map(a => a.path.join('.')) : [], retailer: t.kind === 'hardened' ? t.retailer : null })),
  };
}
export type Summary = ReturnType<typeof buildSummary>;
