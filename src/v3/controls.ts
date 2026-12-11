// Control gates (plan: Gates). Both controls run in their own task windows on the frozen core before any provider
// core call. Every core task needs a valid (not excluded) result from both controls; a task still without both
// after its one rerun is dropped. Correct-page must reach 95% and no-tool stay at or under 10%. If either fails, the
// core gets exactly one preregistered repair round. At least 40 core tasks must remain before any provider dispatch.
import type { V3Control } from "./attempt.ts";
import type { UnitOutcome } from "./campaign.ts";
import { unitKey } from "./campaign.ts";
import type { FrozenTask } from "./freeze.ts";
import { MIN_CORE } from "./freeze.ts";

export const CONTROL_GATES = {
  "correct-page": { comparator: ">=", threshold: 0.95 },
  "no-tool": { comparator: "<=", threshold: 0.1 },
} as const satisfies Record<V3Control, { comparator: ">=" | "<="; threshold: number }>;

export type ControlResult = { readonly kind: "valid"; readonly success: boolean } | { readonly kind: "invalid"; readonly reason: string };

/** A control's result for a task: valid only from a closed, eligible window whose one attempt ran. */
export function controlResult(outcome: UnitOutcome | undefined): ControlResult {
  if (!outcome || outcome.kind === "pending") return { kind: "invalid", reason: "not run" };
  if (outcome.kind === "interrupted") return { kind: "invalid", reason: "window-interrupted" };
  const { status, attempts } = outcome.close;
  if (status.kind === "oracle-deferred") return { kind: "invalid", reason: "oracle-unavailable" };
  if (status.kind === "excluded") return { kind: "invalid", reason: status.exclusion };
  const [attempt] = attempts;
  return attempt ? { kind: "valid", success: attempt.success } : { kind: "invalid", reason: "no attempt" };
}

export type Gate = { readonly valid: number; readonly successes: number; readonly rate: number | null; readonly comparator: ">=" | "<="; readonly threshold: number; readonly pass: boolean };
export type ControlVerdict = {
  readonly tasks: readonly { readonly taskId: string; readonly noTool: ControlResult; readonly correctPage: ControlResult }[];
  /** Tasks with a valid result from both controls: the provider-eligible core. */
  readonly eligible: readonly string[];
  readonly ineligible: readonly { readonly taskId: string; readonly reason: string }[];
  /** Each gate on the eligible core. */
  readonly gates: Readonly<Record<V3Control, Gate>>;
  /** Each control on its own valid results, the report's denominators. */
  readonly ownDenominators: Readonly<Record<V3Control, { readonly valid: number; readonly successes: number }>>;
  readonly gatesPass: boolean;
  readonly minimumCore: { readonly minimum: number; readonly tasks: number; readonly pass: boolean };
};

function gate(control: V3Control, results: readonly ControlResult[]): Gate {
  const valid = results.filter((r): r is Extract<ControlResult, { kind: "valid" }> => r.kind === "valid");
  const successes = valid.filter((r) => r.success).length;
  const rate = valid.length ? successes / valid.length : null;
  const g = CONTROL_GATES[control];
  const pass = rate !== null && (g.comparator === ">=" ? rate >= g.threshold - 1e-12 : rate <= g.threshold + 1e-12);
  return { valid: valid.length, successes, rate, comparator: g.comparator, threshold: g.threshold, pass };
}

export function controlVerdict({ core, outcomes }: { core: readonly FrozenTask[]; outcomes: ReadonlyMap<string, UnitOutcome> }): ControlVerdict {
  const tasks = core.map((t) => ({
    taskId: t.task.id,
    noTool: controlResult(outcomes.get(unitKey(t.task.id, "control:no-tool"))),
    correctPage: controlResult(outcomes.get(unitKey(t.task.id, "control:correct-page"))),
  }));
  const eligible = tasks.filter((t) => t.noTool.kind === "valid" && t.correctPage.kind === "valid").map((t) => t.taskId);
  const ineligible = tasks.flatMap((t) => {
    const reasons = [t.noTool.kind === "invalid" ? `no-tool ${t.noTool.reason}` : null, t.correctPage.kind === "invalid" ? `correct-page ${t.correctPage.reason}` : null].filter((r) => r !== null);
    return reasons.length ? [{ taskId: t.taskId, reason: reasons.join("; ") }] : [];
  });
  const kept = tasks.filter((t) => eligible.includes(t.taskId));
  const gates = { "no-tool": gate("no-tool", kept.map((t) => t.noTool)), "correct-page": gate("correct-page", kept.map((t) => t.correctPage)) };
  const own = (results: readonly ControlResult[]) => ({ valid: results.filter((r) => r.kind === "valid").length, successes: results.filter((r) => r.kind === "valid" && r.success).length });
  return {
    tasks,
    eligible,
    ineligible,
    gates,
    ownDenominators: { "no-tool": own(tasks.map((t) => t.noTool)), "correct-page": own(tasks.map((t) => t.correctPage)) },
    gatesPass: gates["no-tool"].pass && gates["correct-page"].pass,
    minimumCore: { minimum: MIN_CORE, tasks: eligible.length, pass: eligible.length >= MIN_CORE },
  };
}

/**
 * The repair round's drops: every task without both valid controls, plus, for a failing gate, the tasks that
 * failed it (correct-page failures, no-tool successes). Replacements are drawn separately, by the same seed.
 */
export function repairDrops(v: ControlVerdict): { readonly taskId: string; readonly reason: string }[] {
  const drops = new Map(v.ineligible.map((x) => [x.taskId, x.reason]));
  for (const t of v.tasks) {
    if (drops.has(t.taskId)) continue;
    if (!v.gates["correct-page"].pass && t.correctPage.kind === "valid" && !t.correctPage.success) drops.set(t.taskId, "correct-page control failed while its gate failed");
    if (!v.gates["no-tool"].pass && t.noTool.kind === "valid" && t.noTool.success) drops.set(t.taskId, "no-tool control succeeded while its gate failed");
  }
  return [...drops].map(([taskId, reason]) => ({ taskId, reason }));
}

export type ControlsDecision =
  | { readonly kind: "providers-may-run"; readonly round: 0 | 1; readonly core: readonly string[] }
  | { readonly kind: "repair"; readonly drops: readonly { readonly taskId: string; readonly reason: string }[] }
  | { readonly kind: "feasibility-only"; readonly round: 0 | 1; readonly reason: string };

/**
 * What the control rounds allow. Round 0 passing its gates goes ahead on its eligible tasks; failing them repairs
 * once. Round 1 (the repaired core) passing goes ahead; failing stops provider core calls. Either way the minimum
 * core gate must hold.
 */
export function decide({ round, verdict }: { round: 0 | 1; verdict: ControlVerdict }): ControlsDecision {
  if (verdict.gatesPass) {
    if (!verdict.minimumCore.pass) return { kind: "feasibility-only", round, reason: `minimum core gate: ${verdict.minimumCore.tasks} tasks with both controls valid, fewer than ${verdict.minimumCore.minimum}` };
    return { kind: "providers-may-run", round, core: verdict.eligible };
  }
  if (round === 0) return { kind: "repair", drops: repairDrops(verdict) };
  const failing = (["correct-page", "no-tool"] as const).filter((c) => !verdict.gates[c].pass);
  return { kind: "feasibility-only", round, reason: `after the one repair round the ${failing.join(" and ")} gate still fails` };
}
