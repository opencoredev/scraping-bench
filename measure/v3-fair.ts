// v3.1 fairness view: raw mode (the provider's own output graded against the live key, no model) as the scrape
// headline, agent mode as the mean and spread of its runs, both lanes, and speed, reliability and cost per solved
// task. A provider stopped by a billing or quota refusal, or one that didn't cover the eligible core, is listed as
// incomplete and never ranked. Pure.
import { quantile } from "../src/stats/index.ts";
import { clustered, gap, LANES, rankProviders, score, v3RowsSchema, type ClusteredScore, type Gap, type Score, type V3Rows } from "./v3.ts";

type Rows = ReturnType<typeof v3RowsSchema.parse>;
type Lane = (typeof LANES)[number];

export type EntryStatus = { readonly kind: "complete" } | { readonly kind: "incomplete"; readonly reason: string };
export type Entry = {
  readonly provider: string;
  readonly lane: Lane;
  /** Raw-mode status: complete when a raw call was made on every raw-applicable eligible task. */
  readonly status: EntryStatus;
  /** Agent-mode status: complete when every expected agent run exists on every eligible task. */
  readonly agentStatus: EntryStatus;
  /** Raw-applicable eligible tasks with a raw call. */
  readonly covered: number;
  /** Eligible tasks with every expected agent run. */
  readonly agentCovered: number;
  readonly raw: Score & { readonly notApplicable: number };
  readonly agent: { readonly mean: number | null; readonly runs: readonly { readonly seed: number; readonly score: Score }[]; readonly min: number | null; readonly max: number | null; readonly sd: number | null };
  readonly latency: { readonly calls: number; readonly p50Ms: number | null; readonly p95Ms: number | null };
  readonly errors: { readonly calls: number; readonly failed: number; readonly rate: number | null; readonly byClass: Readonly<Record<string, number>> };
  /**
   * `rawUsd`: the raw calls on eligible tasks, against raw solves. `totalUsd`: every physical call on the eligible
   * tasks' final windows (raw and agent redirect calls, unfinished ones at their kept reservation), against agent
   * solves. Null where the rows can't establish it (rows from before raw mode carry no spend).
   */
  readonly cost: { readonly rawUsd: number | null; readonly totalUsd: number | null; readonly physicalCalls: number | null; readonly interruptedCalls: number | null; readonly perSolvedRaw: number | null; readonly perSolvedAgent: number | null };
};
export type Ranked = ClusteredScore & { readonly provider: string; readonly tier: "top" | "below"; readonly gap: Gap | null };

const mean = (xs: readonly number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);
const sd = (xs: readonly number[]) => {
  const m = mean(xs);
  return m === null || xs.length < 2 ? null : Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1));
};

function rank(tasks: Rows["tasks"], providers: readonly string[], value: (provider: string, taskId: string) => number): Ranked[] {
  // Nothing to score: no ranking, rather than a 0/0 leader.
  if (tasks.length === 0) return [];
  const order = rankProviders(providers, (p) => score(tasks.map((t) => value(p, t.taskId))).rate);
  const leader = order[0];
  return order.map((provider) => {
    const g = leader && provider !== leader ? gap({ tasks, provider, leader, value }) : null;
    return { provider, ...clustered(tasks, (id) => value(provider, id)), tier: g === null || g.verdict === "unresolved difference" ? "top" : "below", gap: g };
  });
}

export function summarizeFairness(input: V3Rows) {
  const rows: Rows = v3RowsSchema.parse(input);
  const eligible = rows.tasks.filter((t) => t.window.kind === "eligible");
  const stops = new Map((rows.notRanked ?? []).map((n) => [n.provider, n]));
  const key = (provider: string, lane: Lane) => `${provider}|${lane}`;
  // v3.1 rows name their protocol (agentSeeds); only rows from before raw mode read raw evidence from an agent call.
  const harness = rows.evidence ? rows.evidence === "harness-call" : rows.agentSeeds !== undefined || (rows.raws?.length ?? 0) > 0;
  const expectedSeeds = Array.from({ length: rows.agentSeeds ?? 1 }, (_, i) => i + 1);
  const raws = new Map<string, Map<string, NonNullable<Rows["raws"]>[number]>>();
  for (const r of rows.raws ?? []) raws.set(key(r.provider, r.lane), (raws.get(key(r.provider, r.lane)) ?? new Map()).set(r.taskId, r));
  const runs = new Map<string, Map<string, Rows["attempts"][number][]>>();
  for (const a of rows.attempts) {
    const m = runs.get(key(a.provider, a.lane)) ?? new Map<string, Rows["attempts"][number][]>();
    m.set(a.taskId, [...(m.get(a.taskId) ?? []), a]);
    runs.set(key(a.provider, a.lane), m);
  }
  const keys = [...new Set([...raws.keys(), ...runs.keys(), ...(rows.roster ?? []).map((r) => key(r.provider, r.lane))])].sort();
  const rawOf = (k: string, taskId: string) => (harness ? (raws.get(k)?.get(taskId)?.raw ?? null) : (runs.get(k)?.get(taskId)?.[0]?.raw ?? null));
  // Raw applicability is the task's live key's, the same for every provider: recorded before the call since v3.1,
  // and read from any graded n/a verdict on older rows. Every provider is scored on the same applicable tasks.
  const rawApplicable = (taskId: string) => {
    const recorded = (rows.raws ?? []).find((r) => r.taskId === taskId && r.applicable !== undefined);
    if (recorded) return recorded.applicable === true;
    const verdicts = [...(rows.raws ?? []).filter((r) => r.taskId === taskId).map((r) => r.raw), ...rows.attempts.filter((a) => a.taskId === taskId).map((a) => a.raw)];
    return !verdicts.some((r) => r.kind === "graded" && r.applicability === "n/a");
  };
  const rawTasks = eligible.filter((t) => rawApplicable(t.taskId));
  // A provider error or an empty response is a failure on an applicable task.
  const rawValue = (k: string, taskId: string) => {
    const r = rawOf(k, taskId);
    return r?.kind === "graded" && r.applicability === "graded" && r.fields.length > 0 && r.fields.every((f) => f.pass) ? 1 : 0;
  };
  const rawCovered = (k: string, taskId: string) => (harness ? (raws.get(k)?.get(taskId)?.call ?? null) !== null : (runs.get(k)?.get(taskId)?.length ?? 0) > 0);
  const seedSuccess = (k: string, taskId: string, seed: number) => ((runs.get(k)?.get(taskId) ?? []).some((a) => a.seed === seed && a.success) ? 1 : 0);
  // The same denominator for the mean and the spread: every expected run, a missing one counted as a failure.
  const agentValue = (k: string, taskId: string) => expectedSeeds.reduce((s, seed) => s + seedSuccess(k, taskId, seed), 0) / expectedSeeds.length;
  const agentComplete = (k: string, taskId: string) => expectedSeeds.every((seed) => (runs.get(k)?.get(taskId) ?? []).some((a) => a.seed === seed));

  const entries: Entry[] = keys.map((k) => {
    const [provider = "", laneText = "default"] = k.split("|");
    const lane: Lane = laneText === "recommended" ? "recommended" : "default";
    const covered = rawTasks.filter((t) => rawCovered(k, t.taskId)).length;
    const agentCovered = eligible.filter((t) => agentComplete(k, t.taskId)).length;
    const stop = stops.get(provider);
    const held = rows.held?.find((h) => h.provider === provider);
    const stopped: EntryStatus | null = held
      ? { kind: "incomplete", reason: held.reason }
      : stop
      ? { kind: "incomplete", reason: `ran out of credits or quota mid-run (HTTP ${stop.status} from ${stop.firstRefusalAt.replace(/\.\d+Z$/, "Z")}); finished ${stop.finishedTaskIds.filter((id) => eligible.some((t) => t.taskId === id)).length} of ${eligible.length} eligible tasks` }
      : null;
    const status: EntryStatus =
      stopped ?? (rawTasks.length === 0 ? { kind: "incomplete", reason: "no raw-applicable eligible task" } : covered < rawTasks.length ? { kind: "incomplete", reason: `raw call made on ${covered} of ${rawTasks.length} raw-applicable eligible tasks` } : { kind: "complete" });
    const agentStatus: EntryStatus =
      stopped ?? (eligible.length === 0 ? { kind: "incomplete", reason: "no eligible task" } : agentCovered < eligible.length ? { kind: "incomplete", reason: `all ${expectedSeeds.length} agent ${expectedSeeds.length === 1 ? "run" : "runs"} on ${agentCovered} of ${eligible.length} eligible tasks` } : { kind: "complete" });
    const perSeed = expectedSeeds.map((seed) => ({ seed, score: score(eligible.map((t) => seedSuccess(k, t.taskId, seed))) }));
    const rates = perSeed.flatMap((s) => (s.score.rate === null ? [] : [s.score.rate]));
    const rawScore = score(rawTasks.map((t) => rawValue(k, t.taskId)));
    const calls = eligible.flatMap((t) => {
      const c = raws.get(k)?.get(t.taskId)?.call;
      return c ? [c] : [];
    });
    const failed = calls.filter((c) => c.errorClass !== null);
    const byClass: Record<string, number> = {};
    for (const c of failed) byClass[c.errorClass ?? "other"] = (byClass[c.errorClass ?? "other"] ?? 0) + 1;
    const spend = rows.spend?.find((s) => s.provider === provider && s.lane === lane);
    const rawUsd = harness ? calls.reduce((s, c) => s + c.billedUsd, 0) : null;
    const totalUsd = rows.spend ? (spend?.usd ?? 0) : null;
    const agentSolved = eligible.reduce((s, t) => s + agentValue(k, t.taskId), 0);
    return {
      provider,
      lane,
      status,
      agentStatus,
      covered,
      agentCovered,
      raw: { ...rawScore, notApplicable: eligible.length - rawTasks.length },
      agent: { mean: mean(rates), runs: perSeed, min: rates.length ? Math.min(...rates) : null, max: rates.length ? Math.max(...rates) : null, sd: sd(rates) },
      latency: { calls: calls.length, p50Ms: quantile(calls.map((c) => c.ms), 0.5), p95Ms: quantile(calls.map((c) => c.ms), 0.95) },
      errors: { calls: calls.length, failed: failed.length, rate: calls.length ? failed.length / calls.length : null, byClass },
      cost: {
        rawUsd,
        totalUsd,
        physicalCalls: rows.spend ? (spend?.physicalCalls ?? 0) : null,
        interruptedCalls: rows.spend ? (spend?.interruptedCalls ?? 0) : null,
        perSolvedRaw: rawUsd !== null && rawScore.successes ? rawUsd / rawScore.successes : null,
        perSolvedAgent: totalUsd !== null && agentSolved ? totalUsd / agentSolved : null,
      },
    };
  });

  const lanes = LANES.map((lane) => {
    const onLane = entries.filter((e) => e.lane === lane);
    return {
      lane,
      raw: rank(rawTasks, onLane.filter((e) => e.status.kind === "complete").map((e) => e.provider), (p, id) => rawValue(key(p, lane), id)),
      agent: rank(eligible, onLane.filter((e) => e.agentStatus.kind === "complete").map((e) => e.provider), (p, id) => agentValue(key(p, lane), id)),
    };
  }).filter((l) => entries.some((e) => e.lane === l.lane));
  const drift = rows.keyDrift ?? null;
  return {
    eligibleTasks: eligible.length,
    rawTasks: rawTasks.length,
    agentRuns: expectedSeeds.length,
    rawMode: harness ? "harness-call" : "agent-first-call",
    entries,
    lanes,
    incomplete: entries.flatMap((e) => [
      ...(e.status.kind === "incomplete" ? [{ provider: e.provider, lane: e.lane, mode: "raw" as const, reason: e.status.reason }] : []),
      ...(e.agentStatus.kind === "incomplete" ? [{ provider: e.provider, lane: e.lane, mode: "agent" as const, reason: e.agentStatus.reason }] : []),
    ]),
    priorCores: rows.priorCores ?? [],
    settingsNotes: rows.settingsNotes ?? [],
    keyDrift: drift === null ? null : { fields: drift.length, tasks: new Set(drift.map((d) => d.taskId)).size, compared: rows.keyDriftCompared ?? null, items: drift },
  };
}
export type Fairness = ReturnType<typeof summarizeFairness>;
