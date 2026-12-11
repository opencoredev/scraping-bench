// Report accounting: which outcome rows count, for which unit, and which expected units are missing.
// A unit is task x provider x lane x evaluation. Duplicate attempts make the report invalid rather
// than being resolved by time or by score.
import type { Cohort, Evaluation, ExpansionKind, ExpansionTask, OutcomeRow, Unit } from './schema.ts';
import { unitKey } from './schema.ts';

/** A settled evaluation and its answer: raw units carry no answer; agent units name their model and may lack an answer. */
export type Evaluated =
  | { readonly evaluation: { readonly kind: 'raw' }; readonly answer: { readonly kind: 'none' } }
  | { readonly evaluation: { readonly kind: 'agent'; readonly model: string }; readonly answer: OutcomeRow['answer'] };
/** An outcome row with its evaluation settled once, at ingestion. */
export type ReviewedOutcomeRow = Omit<OutcomeRow, 'answer' | 'evaluation'> & Evaluated;
/** Import assumption for legacy rows that have neither an evaluation nor an extracted answer. */
export type EvaluationAssumption = { readonly kind: 'none' } | { readonly kind: 'assume'; readonly evaluation: Evaluation };
export type AttemptPolicy = { readonly kind: 'reject-duplicates' };
export const ATTEMPT_POLICY: AttemptPolicy = { kind: 'reject-duplicates' };

/** Settles every row's evaluation once, at ingestion. `sourceRow` is the zero-based index among the outcomes file's non-empty lines. */
export function reviewRows(rows: readonly OutcomeRow[], assume: EvaluationAssumption): { readonly rows: ReviewedOutcomeRow[]; readonly assumed: number } {
  let assumed = 0;
  const reviewed = rows.map((row, i): ReviewedOutcomeRow => {
    const { answer, evaluation, ...rest } = row;
    if (answer.kind === 'extracted') {
      if (evaluation?.kind === 'raw') throw new Error(`row ${i}: extracted answer from ${answer.model} but evaluation is raw`);
      if (evaluation?.kind === 'agent' && evaluation.model !== answer.model) throw new Error(`row ${i}: answer model ${answer.model} != evaluation model ${evaluation.model}`);
      return { ...rest, answer, evaluation: { kind: 'agent', model: answer.model } };
    }
    if (!evaluation && assume.kind === 'none') throw new Error(`row ${i} (${row.taskId}, ${row.provider}, ${row.lane}) has no evaluation and no extracted answer; add "evaluation" to the row or pass --assume-evaluation raw|agent:<model>`);
    if (!evaluation) assumed++;
    const settled = evaluation ?? (assume.kind === 'assume' ? assume.evaluation : { kind: 'raw' as const });
    return settled.kind === 'raw' ? { ...rest, answer: { kind: 'none' }, evaluation: { kind: 'raw' } } : { ...rest, answer, evaluation: settled };
  });
  return { rows: reviewed, assumed };
}

export const unitOf = (row: ReviewedOutcomeRow): Unit => ({
  taskId: row.taskId, provider: row.provider, lane: row.lane,
  evaluation: row.evaluation.kind === 'agent' ? { kind: 'agent', model: row.evaluation.model } : { kind: 'raw' },
});

export interface AttemptRef { readonly sourceRow: number; readonly startedAt: string }
export interface DuplicateUnit { readonly unit: Unit; readonly attempts: readonly [AttemptRef, AttemptRef, ...AttemptRef[]] }
export interface ExcludedRow extends AttemptRef { readonly unit: Unit; readonly reason: 'unknown-task' | 'out-of-cohort' }
export type Coverage =
  | { readonly kind: 'submitted-only'; readonly submittedUnits: number }
  | { readonly kind: 'expected'; readonly expectedUnits: number; readonly submittedUnits: number; readonly missingUnits: number };
export type PlannedUnit =
  | { readonly kind: 'missing'; readonly unit: Unit; readonly taskKind: ExpansionKind }
  | { readonly kind: 'submitted'; readonly unit: Unit; readonly attempt: AttemptRef; readonly task: ExpansionTask; readonly row: ReviewedOutcomeRow };
export type Plan =
  | { readonly kind: 'invalid'; readonly duplicates: readonly DuplicateUnit[]; readonly excluded: readonly ExcludedRow[] }
  | { readonly kind: 'valid'; readonly coverage: Coverage; readonly units: readonly PlannedUnit[]; readonly excluded: readonly ExcludedRow[] };

/**
 * Assigns rows to units. Rows for unknown tasks or outside an expected cohort are excluded and listed.
 * Two in-cohort rows for one unit make the plan invalid: no attempt is chosen by time or by result.
 */
export function planUnits(args: { readonly tasks: readonly ExpansionTask[]; readonly cohort: Cohort; readonly rows: readonly ReviewedOutcomeRow[] }): Plan {
  const tasks = new Map(args.tasks.map(t => [t.id, t]));
  const expected = args.cohort.kind === 'expected' ? new Set(args.cohort.units.map(unitKey)) : null;
  const excluded: ExcludedRow[] = [];
  const attempts = new Map<string, { unit: Unit; refs: { ref: AttemptRef; row: ReviewedOutcomeRow }[] }>();
  args.rows.forEach((row, sourceRow) => {
    const unit = unitOf(row);
    const ref = { sourceRow, startedAt: row.startedAt };
    if (!tasks.has(row.taskId)) { excluded.push({ ...ref, unit, reason: 'unknown-task' }); return; }
    const key = unitKey(unit);
    if (expected && !expected.has(key)) { excluded.push({ ...ref, unit, reason: 'out-of-cohort' }); return; }
    const entry = attempts.get(key) ?? { unit, refs: [] };
    entry.refs.push({ ref, row });
    attempts.set(key, entry);
  });
  const duplicates = [...attempts.values()].flatMap(({ unit, refs }): DuplicateUnit[] => {
    const [a, b, ...more] = refs.map(r => r.ref);
    return a && b ? [{ unit, attempts: [a, b, ...more] }] : [];
  });
  if (duplicates.length) return { kind: 'invalid', duplicates, excluded };
  const plan = (unit: Unit): PlannedUnit => {
    const task = tasks.get(unit.taskId);
    if (!task) throw new Error(`cohort unit ${unitKey(unit)} names an unknown task`);
    const hit = attempts.get(unitKey(unit))?.refs[0];
    return hit ? { kind: 'submitted', unit, attempt: hit.ref, task, row: hit.row } : { kind: 'missing', unit, taskKind: task.kind };
  };
  if (args.cohort.kind === 'submitted-only') {
    const units = [...attempts.values()].map(a => plan(a.unit));
    return { kind: 'valid', coverage: { kind: 'submitted-only', submittedUnits: units.length }, units, excluded };
  }
  const units = args.cohort.units.map(plan);
  const submitted = units.filter(u => u.kind === 'submitted').length;
  return { kind: 'valid', coverage: { kind: 'expected', expectedUnits: units.length, submittedUnits: submitted, missingUnits: units.length - submitted }, units, excluded };
}
