import { createHash } from 'node:crypto';
import { classifyDrift, fetchLive, type Fetcher, type LiveValue } from './drift.ts';
import { classifyFreshness, resolveRotationKey, type ResolvedRotationKey } from './freshness.ts';
import { bodyIntegrity, checkJson } from './json.ts';
import { checkFidelity, headingFidelity, headingKey, structureMetrics } from './markdown.ts';
import { ATTEMPT_POLICY, planUnits, reviewRows, type AttemptPolicy, type AttemptRef, type Coverage, type DuplicateUnit, type EvaluationAssumption, type ExcludedRow, type PlannedUnit, type Evaluated, type ReviewedOutcomeRow } from './accounting.ts';
import { cohortIssues, type Cohort, type Evaluation, type ExpansionKind, type ExpansionTask, type Manifest, type OutcomeRow, type RegistryRef, type TaskOf, type Unit } from './schema.ts';
import { summarizeLatency, type LatencyGroup } from './telemetry.ts';
import { normalizeText } from '../grade/index.ts';
import { checkAssertion, detectBlock, hasPhrase, mainContent, type Check } from './text.ts';

export type Verdict =
  | 'pass' | 'fail' | 'provider-error' | 'missing'
  | 'blocked' | 'ambiguous-block' | 'soft-block'
  | 'mangled' | 'malformed' | 'not-json' | 'raw-binary'
  | 'drift' | 'stale' | 'wrong' | 'unavailable'
  | 'stale-cache';
type Metric = number | string | boolean | null;
export interface TaskVerdict {
  readonly taskId: string;
  readonly kind: ExpansionKind;
  readonly provider: OutcomeRow['provider'];
  readonly lane: OutcomeRow['lane'];
  readonly verdict: Verdict;
  readonly checks: readonly Check[];
  readonly metrics: Readonly<Record<string, Metric>>;
}
type Judgement = Pick<TaskVerdict, 'verdict' | 'checks' | 'metrics'>;
const allPass = (checks: readonly Check[]) => checks.every(c => c.pass);

// Declared tracking parameters only; every other query parameter is part of the page identity.
const tracking = /^(?:utm_.*|gclid|fbclid)$/;
const decodeName = (pair: string) => { const name = pair.split('=')[0] ?? ''; try { return decodeURIComponent(name); } catch { return name; } };
/**
 * Page identity of a URL: origin, path and non-tracking query. The fragment and a non-root trailing slash
 * are dropped. Paths are not lowercased, reserved characters are not decoded and locale prefixes stay.
 */
export function urlIdentity(raw: string): string | null {
  let url: URL;
  try { url = new URL(raw); } catch { return null; }
  const path = url.pathname.length > 1 ? url.pathname.replace(/\/$/, '') : url.pathname;
  const query = url.search.slice(1).split('&').filter(pair => pair && !tracking.test(decodeName(pair))).join('&');
  return `${url.origin}${path}${query ? `?${query}` : ''}`;
}

export function verifyHardened(task: TaskOf<'hardened'>, body: string, finalUrl: string | null): Judgement {
  const signals = detectBlock(body);
  const strong = signals.some(s => s.strength === 'strong');
  const content = mainContent(body);
  const landed = finalUrl === null ? null : urlIdentity(finalUrl);
  const accepted = [task.url, ...task.acceptedFinalUrls].map(urlIdentity);
  const redirect: Check[] = landed === null ? [] : [{ name: 'final-url', pass: accepted.includes(landed), note: `landed on ${finalUrl}; accepted ${[task.url, ...task.acceptedFinalUrls].join(', ')}` }];
  const checks = [
    ...task.assertions.map(a => checkAssertion(a, content)),
    { name: 'min-content-chars', pass: content.replace(/\s+/g, ' ').trim().length >= task.minContentChars, note: `${content.replace(/\s+/g, ' ').trim().length} main-content chars (min ${task.minContentChars})` },
    ...redirect,
  ];
  const metrics = {
    blockSignals: signals.map(s => `${s.vendor}:${s.strength}`).join(',') || null, volatility: task.volatility.join(',') || null,
    finalUrl: finalUrl === null ? 'not reported' : landed === null ? 'unparseable' : redirect.every(c => c.pass) ? 'matched' : 'redirected',
  };
  if (allPass(checks)) return { verdict: strong ? 'ambiguous-block' : 'pass', checks, metrics };
  if (strong) return { verdict: 'blocked', checks, metrics };
  if (!redirect.every(c => c.pass)) return { verdict: 'soft-block', checks, metrics };
  return { verdict: signals.length ? 'blocked' : 'fail', checks, metrics };
}

export function verifyApiFetch(task: TaskOf<'api-fetch'>, row: OutcomeRow, body: string): Judgement {
  const status = row.telemetry.sourceStatus;
  const integrity = bodyIntegrity(body);
  const statusChecks: Check[] = status?.kind === 'observed'
    ? [{ name: 'status', pass: status.status === task.expectStatus, note: `expected ${task.expectStatus}, observed ${status.status}: ${status.how}` }]
    : [];
  // Only an independent observation is scored; a provider-reported status is kept as a diagnostic.
  const statusMetrics = { expectedSourceStatus: task.expectStatus, sourceStatus: status?.kind === 'observed' || status?.kind === 'provider-reported' ? status.status : null, sourceStatusVerification: status?.kind ?? 'unavailable' };
  switch (integrity.kind) {
    case 'json': {
      const checks = [...statusChecks, ...task.assertions.map(a => checkJson(a, integrity.value))];
      return { verdict: allPass(checks) ? 'pass' : 'fail', checks, metrics: { integrity: 'json', ...statusMetrics } };
    }
    case 'mangled': {
      const lenient = task.assertions.map(a => checkJson(a, integrity.value));
      return { verdict: 'mangled', checks: [...statusChecks, { name: 'strict-json', pass: false, note: `Markdown damage: ${integrity.damage.join(', ')}` }], metrics: { integrity: 'mangled', lenientPass: allPass(lenient), ...statusMetrics } };
    }
    case 'not-json':
    case 'malformed':
      return { verdict: integrity.kind, checks: [...statusChecks, { name: 'strict-json', pass: false, note: integrity.reason }], metrics: { integrity: integrity.kind, ...statusMetrics } };
    default: { const exhaustive: never = integrity; return exhaustive; }
  }
}

/** What a unit's evaluation grades: the body alone for raw units, the model's answer for agent units. */
type Extraction =
  | { readonly kind: 'raw' }
  | { readonly kind: 'answer'; readonly model: string; readonly value: unknown }
  | { readonly kind: 'no-answer'; readonly model: string };
function extractionOf(row: Evaluated): Extraction {
  if (row.evaluation.kind === 'raw') return { kind: 'raw' };
  return row.answer.kind === 'extracted' ? { kind: 'answer', model: row.answer.model, value: row.answer.value } : { kind: 'no-answer', model: row.evaluation.model };
}
const headingOf = (value: unknown): unknown => (typeof value === 'object' && value !== null && 'heading' in value ? value.heading : value);
const versionOf = (value: unknown): unknown => (typeof value === 'object' && value !== null && 'version' in value ? value.version : value);
const NO_ANSWER = 'agent unit has no extracted answer';

export function verifyMarkdownStructure(task: TaskOf<'markdown-structure'>, row: Evaluated, body: string): Judgement {
  const heading = headingFidelity({ markdown: body, expectedH1: task.expectedH1, documentTitle: task.documentTitle });
  const expectedH1At = 'expectedAt' in heading ? heading.expectedAt : null;
  const checks: Check[] = [{ name: 'markdown-h1', pass: heading.fidelity === 'exact-h1', note: `${heading.fidelity}: ${JSON.stringify(heading.got)}${expectedH1At === null ? '' : `; expected H1 is H1 #${expectedH1At}`}` }];
  // Exact model extraction is graded apart from what the Markdown contains; an agent unit without an answer fails it.
  const extraction = extractionOf(row);
  switch (extraction.kind) {
    case 'raw': break;
    case 'no-answer': checks.push({ name: `answer-exact (${extraction.model})`, pass: false, note: NO_ANSWER }); break;
    case 'answer': {
      const value = headingOf(extraction.value);
      // headingKey keeps meaningful punctuation; the frozen grader's text normalization would equate C# and C.
      checks.push({ name: `answer-exact (${extraction.model})`, pass: typeof value === 'string' && headingKey(value) === headingKey(task.expectedH1), note: `got ${JSON.stringify(value)}` });
      break;
    }
    default: { const exhaustive: never = extraction; return exhaustive; }
  }
  const metrics = structureMetrics(body, task.signals);
  // Raw units are graded on the Markdown structure; agent units on the answer alone, with heading fidelity kept as a diagnostic.
  const graded = extraction.kind === 'raw' ? checks : checks.slice(1);
  return { verdict: allPass(graded) ? 'pass' : 'fail', checks, metrics: { headingFidelity: heading.fidelity, expectedH1At, ...metrics } };
}

const fieldOf = (field: string, value: unknown): unknown => (typeof value === 'object' && value !== null && field in value ? Object.getOwnPropertyDescriptor(value, field)?.value : value);

/** Raw units test whether any accepted value reached the body; agent units grade the model's extracted field. */
export function verifyRenderedField(task: TaskOf<'rendered-field'>, row: Evaluated, body: string): Judgement {
  const present = task.accept.filter(a => hasPhrase(body, a));
  const checks: Check[] = [{ name: 'raw-presence', pass: present.length > 0, note: present.length ? `found ${JSON.stringify(present[0])}` : `none of ${JSON.stringify(task.accept)} in the body` }];
  const extraction = extractionOf(row);
  switch (extraction.kind) {
    case 'raw': break;
    case 'no-answer': checks.push({ name: `answer-${task.field} (${extraction.model})`, pass: false, note: NO_ANSWER }); break;
    case 'answer': {
      const value = fieldOf(task.field, extraction.value);
      checks.push({ name: `answer-${task.field} (${extraction.model})`, pass: typeof value === 'string' && task.accept.some(a => normalizeText(a) === normalizeText(value)), note: `got ${JSON.stringify(value)}` });
      break;
    }
    default: { const exhaustive: never = extraction; return exhaustive; }
  }
  // An agent unit passes on its answer alone; the raw check is reported beside it.
  const graded = extraction.kind === 'raw' ? checks : checks.slice(1);
  return { verdict: allPass(graded) ? 'pass' : 'fail', checks, metrics: { rawPresence: present.length > 0, chars: body.length } };
}

export function verifyTableCode(task: TaskOf<'table-code'>, body: string): Judgement {
  const metrics: Record<string, Metric> = {};
  const checks = task.expect.map((e, i) => {
    const r = checkFidelity(e, body);
    if (r.diagnostic.kind === 'row-order') metrics[`${e.kind}#${i}.rowOrder`] = r.diagnostic.order;
    if (r.diagnostic.kind === 'language') metrics[`${e.kind}#${i}.language`] = r.diagnostic.language;
    return { name: `${e.kind}#${i}`, pass: r.result === 'exact', note: `${r.result}: ${r.note}` };
  });
  return { verdict: allPass(checks) ? 'pass' : 'fail', checks, metrics };
}

export function verifyPdf(task: TaskOf<'pdf'>, body: string): Judgement {
  // U+FFFD is lost-ligature residue in extracted text, not binary.
  const controls = (body.match(/[\u0000-\u0008\u000e-\u001f]/g) ?? []).length;
  if (/^\s*%PDF-/.test(body) || /\bendobj\b[\s\S]*\bstream\b/.test(body) || (body.length > 0 && controls / body.length > 0.02))
    return { verdict: 'raw-binary', checks: [{ name: 'text-extracted', pass: false, note: 'PDF bytes or binary residue returned instead of text' }], metrics: { controlCharShare: body.length ? controls / body.length : 0 } };
  const checks = task.phrases.map(p => checkAssertion({ kind: 'phrase', text: p, why: 'PDF body text' }, body));
  return { verdict: allPass(checks) ? 'pass' : 'fail', checks, metrics: { chars: body.length } };
}

export function verifyDrift(task: TaskOf<'drift'>, row: ReviewedOutcomeRow, body: string, live: LiveValue): Judgement {
  const metrics = (got: string | null) => ({
    frozen: task.frozen.version, live: live.kind === 'ok' ? live.version : null, liveSource: live.url, liveCheckedAt: live.kind === 'ok' ? live.checkedAt : null,
    livePublishedAt: live.kind === 'ok' && live.published.kind === 'known' ? live.published.at : null, got,
  });
  const extraction = extractionOf(row);
  // Raw units test presence in the body; agent units grade only what the model extracted.
  if (extraction.kind === 'no-answer') return { verdict: 'missing', checks: [{ name: `answer-version (${extraction.model})`, pass: false, note: NO_ANSWER }], metrics: metrics(null) };
  const extracted = extraction.kind === 'answer' ? { kind: 'answer' as const, value: versionOf(extraction.value) } : { kind: 'raw' as const, text: body };
  const r = classifyDrift({ registry: task.registry.kind, frozen: task.frozen.version, live, extracted, call: { startedAt: row.startedAt, durationMs: row.outcome.ms } });
  return {
    verdict: r.verdict,
    checks: [{ name: extraction.kind === 'answer' ? `answer-version (${extraction.model})` : 'raw-presence', pass: r.verdict === 'pass' || r.verdict === 'drift', note: r.note }],
    metrics: metrics(r.got),
  };
}

export function verifyFreshness(task: TaskOf<'freshness'>, row: OutcomeRow, body: string, key: RotationSecret): Judgement {
  const rotation = { seed: key.secret, periodSeconds: task.rotation.periodSeconds, graceWindows: task.rotation.graceWindows };
  const r = classifyFreshness({ rotation, text: body, startedAtMs: Date.parse(row.startedAt), durationMs: row.outcome.ms });
  return { verdict: r.verdict, checks: [{ name: 'rotation-token', pass: r.verdict === 'pass', note: r.note }], metrics: { ageWindows: r.ageWindows, rotationKey: key.label } };
}

/** Error outcomes. Only a body explicitly from the target is graded as content; a strong challenge in any error body is a block. */
type ErrorJudgement =
  | { readonly kind: 'judged'; readonly judgement: Judgement }
  | { readonly kind: 'target-body'; readonly task: TaskOf<'api-fetch'>; readonly body: string };
function verifyError(task: ExpansionTask, row: OutcomeRow, outcome: Extract<OutcomeRow['outcome'], { kind: 'error' }>): ErrorJudgement {
  const failure = `${outcome.error}: ${outcome.message}`;
  const body = outcome.nativeErrorBody;
  const origin = row.telemetry.bodyOrigin;
  const judged = (verdict: Verdict, note: string, metrics: Judgement['metrics'] = {}): ErrorJudgement => ({ kind: 'judged', judgement: { verdict, checks: [{ name: 'outcome', pass: false, note }], metrics } });
  if (task.kind === 'api-fetch') {
    if (body === undefined) return judged('provider-error', failure);
    return origin.kind === 'target' ? { kind: 'target-body', task, body } : judged('provider-error', `${failure}; error body origin ${origin.kind}, not graded as the target's body`);
  }
  if (task.kind !== 'hardened') return judged('provider-error', failure);
  const strong = detectBlock(body ?? '').filter(s => s.strength === 'strong');
  if (strong.length) return judged('blocked', `${failure}; challenge in provider error body (${strong.map(s => s.vendor).join(', ')})`, { blockSignals: strong.map(s => `${s.vendor}:${s.strength}`).join(',') });
  return judged(outcome.error === 'blocked' ? 'blocked' : 'provider-error', failure);
}

export type LiveLookup = (ref: RegistryRef) => Promise<LiveValue>;
export type RotationSecret = Extract<ResolvedRotationKey, { kind: 'ok' }>;
export interface VerifyContext {
  readonly live: LiveLookup;
  /** Resolved before grading, one per freshness task (resolveRotationKeys). */
  readonly rotationKeys: ReadonlyMap<string, RotationSecret>;
}
export async function verifyRow(task: ExpansionTask, row: ReviewedOutcomeRow, ctx: VerifyContext): Promise<TaskVerdict> {
  const head = { taskId: task.id, kind: task.kind, provider: row.provider, lane: row.lane };
  const { outcome } = row;
  if (outcome.kind === 'error') {
    const judged = verifyError(task, row, outcome);
    return { ...head, ...(judged.kind === 'judged' ? judged.judgement : verifyApiFetch(judged.task, row, judged.body)) };
  }
  if (outcome.data.track !== 'scrape') return { ...head, verdict: 'provider-error', checks: [{ name: 'outcome', pass: false, note: 'non-scrape data' }], metrics: {} };
  const body = outcome.data.markdown;
  switch (task.kind) {
    case 'hardened': return { ...head, ...verifyHardened(task, body, outcome.data.finalUrl) };
    case 'api-fetch': return { ...head, ...verifyApiFetch(task, row, body) };
    case 'markdown-structure': return { ...head, ...verifyMarkdownStructure(task, row, body) };
    case 'rendered-field': return { ...head, ...verifyRenderedField(task, row, body) };
    case 'table-code': return { ...head, ...verifyTableCode(task, body) };
    case 'pdf': return { ...head, ...verifyPdf(task, body) };
    case 'drift': return { ...head, ...verifyDrift(task, row, body, await ctx.live(task.registry)) };
    case 'freshness': {
      const key = ctx.rotationKeys.get(task.id);
      if (!key) throw new Error(`rotation key for ${task.id} was not resolved before grading`);
      return { ...head, ...verifyFreshness(task, row, body, key) };
    }
    default: { const exhaustive: never = task; return exhaustive; }
  }
}

/** Resolves every freshness task's key before grading; a missing or mismatched campaign key refuses the whole report. */
export function resolveRotationKeys(manifest: Manifest, env: Readonly<Record<string, string | undefined>>): Map<string, RotationSecret> {
  const keys = new Map<string, RotationSecret>();
  for (const task of manifest.tasks) {
    if (task.kind !== 'freshness') continue;
    const key = resolveRotationKey(task.rotation.key, env);
    if (key.kind === 'refused') throw new Error(`${task.id}: ${key.reason}`);
    keys.set(task.id, key);
  }
  return keys;
}

export type { EvaluationAssumption } from './accounting.ts';
export type UnitResult =
  | Extract<PlannedUnit, { kind: 'missing' }>
  | { readonly kind: 'submitted'; readonly unit: Unit; readonly attempt: AttemptRef; readonly judgement: TaskVerdict };
/** The valid variant alone owns counts and latency; an invalid report has neither. */
export type Accounting =
  | { readonly kind: 'invalid'; readonly policy: AttemptPolicy; readonly duplicates: readonly DuplicateUnit[]; readonly excluded: readonly ExcludedRow[] }
  | {
    readonly kind: 'valid'; readonly policy: AttemptPolicy; readonly coverage: Coverage; readonly units: readonly UnitResult[]; readonly excluded: readonly ExcludedRow[];
    /** Per task kind: verdicts of submitted units, plus `missing-unit` for expected units with no row. */
    readonly counts: Readonly<Record<string, Readonly<Record<string, number>>>>;
    /** api-fetch passes whose target status was never observed. */
    readonly statusUnverified: number;
    readonly latency: readonly LatencyGroup[];
  };
export type CohortOverride = { readonly kind: 'none' } | { readonly kind: 'file'; readonly cohort: Cohort; readonly sha256: string };
export interface Report {
  readonly formatVersion: 2;
  readonly version: 'v2.1';
  readonly scoreboard: 'expansion-only; not merged into the legacy four-track score';
  readonly generatedAt: string;
  readonly inputs: {
    readonly tasksSha256: string;
    readonly outcomesSha256: string;
    readonly liveRegistry: 'queried' | 'disabled';
    /** The cohort actually used. A --cohort file is not covered by the manifest hash, so its own hash is recorded. */
    readonly cohort: { readonly source: { readonly kind: 'manifest' } | { readonly kind: 'file'; readonly sha256: string }; readonly cohort: Cohort };
    readonly attemptPolicy: AttemptPolicy;
    readonly evaluationAssumption: { readonly kind: 'none' } | { readonly kind: 'assume'; readonly evaluation: Evaluation; readonly appliedToRows: number };
  };
  readonly accounting: Accounting;
}
export const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');

/** Live lookup with one request per registry ref per report. `disabled` makes every drift row `unavailable`. */
export function liveLookup(mode: { readonly kind: 'query'; readonly fetch?: Fetcher } | { readonly kind: 'disabled' }): LiveLookup {
  const memo = new Map<string, Promise<LiveValue>>();
  return ref => {
    const key = JSON.stringify(ref);
    const cached = memo.get(key);
    if (cached) return cached;
    const value: Promise<LiveValue> = mode.kind === 'disabled'
      ? Promise.resolve({ kind: 'unavailable', url: 'live-check-disabled', reason: 'run with --live to query the registry' })
      : fetchLive(ref, { fetch: mode.fetch });
    memo.set(key, value);
    return value;
  };
}

export async function buildReport(args: {
  readonly manifest: Manifest;
  readonly rows: readonly OutcomeRow[];
  readonly live: LiveLookup;
  readonly liveMode: 'queried' | 'disabled';
  readonly raw: { readonly tasks: string; readonly outcomes: string };
  readonly cohortOverride: CohortOverride;
  readonly assumeEvaluation: EvaluationAssumption;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly now?: () => Date;
}): Promise<Report> {
  const cohort = args.cohortOverride.kind === 'file' ? args.cohortOverride.cohort : args.manifest.cohort;
  const issues = cohortIssues(cohort, new Set(args.manifest.tasks.map(t => t.id)));
  if (issues.length) throw new Error(`cohort: ${issues.join('; ')}`);
  const reviewed = reviewRows(args.rows, args.assumeEvaluation);
  const ctx: VerifyContext = { live: args.live, rotationKeys: resolveRotationKeys(args.manifest, args.env) };
  const head = {
    formatVersion: 2, version: 'v2.1', scoreboard: 'expansion-only; not merged into the legacy four-track score',
    generatedAt: (args.now?.() ?? new Date()).toISOString(),
    inputs: {
      tasksSha256: sha256(args.raw.tasks), outcomesSha256: sha256(args.raw.outcomes), liveRegistry: args.liveMode,
      cohort: { source: args.cohortOverride.kind === 'file' ? { kind: 'file', sha256: args.cohortOverride.sha256 } : { kind: 'manifest' }, cohort },
      attemptPolicy: ATTEMPT_POLICY,
      evaluationAssumption: args.assumeEvaluation.kind === 'assume' ? { ...args.assumeEvaluation, appliedToRows: reviewed.assumed } : { kind: 'none' },
    },
  } as const satisfies Omit<Report, 'accounting'>;
  const plan = planUnits({ tasks: args.manifest.tasks, cohort, rows: reviewed.rows });
  if (plan.kind === 'invalid') return { ...head, accounting: { kind: 'invalid', policy: ATTEMPT_POLICY, duplicates: plan.duplicates, excluded: plan.excluded } };
  const units: UnitResult[] = [];
  for (const u of plan.units)
    units.push(u.kind === 'missing' ? u : { kind: 'submitted', unit: u.unit, attempt: u.attempt, judgement: await verifyRow(u.task, u.row, ctx) });
  const counts: Record<string, Record<string, number>> = {};
  const bump = (kind: string, key: string) => { const byKind = (counts[kind] ??= {}); byKind[key] = (byKind[key] ?? 0) + 1; };
  for (const u of units) if (u.kind === 'missing') bump(u.taskKind, 'missing-unit'); else bump(u.judgement.kind, u.judgement.verdict);
  const statusUnverified = units.filter(u => u.kind === 'submitted' && u.judgement.kind === 'api-fetch' && u.judgement.verdict === 'pass' && u.judgement.metrics.sourceStatusVerification !== 'observed').length;
  // Raw and agent units of one task share a provider call; latency counts each physical call once.
  const calls = new Map(plan.units.flatMap(u => (u.kind === 'submitted' ? [[JSON.stringify([u.row.taskId, u.row.provider, u.row.lane, u.row.startedAt]), u.row] as const] : [])));
  const graded = [...calls.values()];
  return { ...head, accounting: { kind: 'valid', policy: ATTEMPT_POLICY, coverage: plan.coverage, units, excluded: plan.excluded, counts, statusUnverified, latency: summarizeLatency(graded) } };
}
