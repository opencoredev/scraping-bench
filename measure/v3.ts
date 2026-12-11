// v3 scrape analysis: per-field scoring, operator- and platform-clustered intervals, the per-label rule after
// exclusions, spread per label, exclusion breakdowns and control denominators. Pure apart from the input parse.
import { z } from "zod";
import { random } from "../src/run/limits.ts";
import { quantile } from "../src/stats/index.ts";
import { LABELS, poolView, POOL_SOURCES, type LabelView } from "../src/v3/pool.ts";
import type { Label } from "../src/v3/match.ts";
import { clusteredInterval, DRAWS, pairedGap, SEED, type Interval, type Outcome } from "./stats.ts";

/** Symmetric task exclusions from the live-key protocol (plan: Live keys). Each counts against the 85% gate. */
export const EXCLUSIONS = ["unstable", "page-lag", "reference-unavailable", "oracle-unavailable", "window-interrupted"] as const;
export type Exclusion = (typeof EXCLUSIONS)[number];
export const FIELD_KINDS = ["text", "identifier", "date", "text-set"] as const;
export const CONTROLS = ["no-tool", "correct-page"] as const;
/** v3 lanes: the frozen settings matrix, and each provider's own documented config (src/v3/lanes.ts). */
export const LANES = ["default", "recommended"] as const;

const field = z.object({ name: z.string(), kind: z.enum(FIELD_KINDS), pass: z.boolean() });
const fields = z.tuple([field, field, field]).readonly();
const excluded = z.object({ kind: z.literal("excluded"), exclusion: z.enum(EXCLUSIONS) });
/**
 * The answer-in-response check on an attempt's first dispatched call (src/v3/window.ts), no model involved: per field,
 * whether the provider's response contains the live key under src/raw's v3 rules. `n/a` means the response can't
 * establish some field; `no-response` means the first call returned no scrape (an error, or nothing dispatched).
 */
export const rawCheckSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("graded"), applicability: z.enum(["graded", "n/a"]), fields: z.array(z.object({ name: z.string(), pass: z.boolean() })) }),
  z.object({ kind: z.literal("no-response"), reason: z.string() }),
]);
export type RawCheckRow = z.infer<typeof rawCheckSchema>;

/** An entity the freeze replaced: the drawn entity, why it was unusable, and the entity and task drawn in its place. */
const freezeReplacement = z.object({
  set: z.enum(["core", "pilot"]),
  stratum: z.string().min(1),
  dropped: z.string().min(1),
  reason: z.string().min(1),
  replacement: z.object({ entity: z.string().min(1), taskId: z.string().min(1) }).nullable(),
});
export type FreezeReplacement = z.infer<typeof freezeReplacement>;

/** The phase a rows file reports. */
export const V3_PHASES = ["pilot", "core"] as const;

/**
 * A provider whose run hit a billing or quota refusal (HTTP 402 Payment Required on a provider call). Its attempts stay in the rows
 * but count toward no score, as the v2 rule for a native API budget stop has it. `firstRefusalAt` is the start of the
 * attempt that got the first refusal, `refusedCalls` every refused call in the run's calls.jsonl, and
 * `finishedTaskIds` the tasks whose final attempt started before that.
 */
export const notRankedSchema = z.object({
  provider: z.string().min(1),
  kind: z.literal("billing-stop"),
  /** The first refusal's HTTP status: 402, or a 403 or 429 whose message named credits, quota or payment. */
  status: z.union([z.literal(402), z.literal(403), z.literal(429)]),
  firstRefusalAt: z.iso.datetime(),
  refusedCalls: z.number().int().min(1),
  finishedTaskIds: z.array(z.string().min(1)),
});
/** A provider held on resume: a call was interrupted with no recorded outcome, so a billing refusal can't be ruled out. */
export const heldSchema = z.object({ provider: z.string().min(1), reason: z.string().min(1) });
export type NotRanked = z.infer<typeof notRankedSchema>;

/** A provider the budget worksheet ruled out before any call, or one the run's manifest left out. */
export const notRunSchema = z.object({ provider: z.string().min(1), reason: z.string().min(1), balance: z.string().min(1).nullable(), worstCasePerCall: z.string().min(1).nullable() });
export type NotRun = z.infer<typeof notRunSchema>;

/**
 * The v3 rows file. `tasks` is the whole frozen core, excluded tasks included; every row is kept. `platform` is the
 * rendering stack (all Shopify stores share one, all Mastodon servers share one). An attempt is one provider on one
 * task in that task's window; `success` is the attempt's own verdict (an answer past the deadline, a protocol or
 * budget stop, or an unparsable reply fails even when every field matches), `fields` the per-field verdicts,
 * `staleContent` tags a failure that showed an older oracle value, and `raw` is the answer-in-response check. `controlCore` is every task admitted to the
 * control round that decided, so each control keeps its own denominator even for tasks later dropped for lacking a
 * valid result from both controls. `freeze` records the entities and fields the freeze replaced. `phase`,
 * `notRanked` and `notRun` came later and are optional, so older rows files still parse: a missing `notRanked`
 * means none was detected, a missing `notRun` or `phase` means unknown.
 */
export const v3RowsSchema = z
  .object({
    campaign: z.string().min(1),
    phase: z.enum(V3_PHASES).optional(),
    tasks: z
      .array(
        z.object({
          taskId: z.string().min(1),
          source: z.enum(POOL_SOURCES),
          operator: z.string().min(1),
          platform: z.string().min(1),
          label: z.enum(LABELS),
          labelDrift: z.boolean(),
          window: z.discriminatedUnion("kind", [z.object({ kind: z.literal("eligible") }), excluded]),
        }),
      )
      .min(1),
    attempts: z.array(z.object({ taskId: z.string(), provider: z.string().min(1), lane: z.enum(LANES).default("default"), seed: z.number().int().min(1).default(1), success: z.boolean(), fields, staleContent: z.boolean(), raw: rawCheckSchema })),
    /** Raw mode (v3.1 on): the harness's own provider call per task, lane and provider, graded with no model. */
    raws: z.array(z.object({ taskId: z.string(), provider: z.string().min(1), lane: z.enum(LANES), applicable: z.boolean().optional(), raw: rawCheckSchema, call: z.object({ ms: z.number().nonnegative(), status: z.union([z.number(), z.literal("ok"), z.null()]), errorClass: z.string().nullable(), billedUsd: z.number() }).nullable() })).optional(),
    /**
     * Provider spend per lane over the eligible tasks' final windows: every physical call (raw and agent) at its billed
     * amount, an unfinished one at its kept reservation; the raw calls' share apart.
     */
    spend: z.array(z.object({ provider: z.string().min(1), lane: z.enum(LANES), usd: z.number(), physicalCalls: z.number().int().nonnegative(), rawUsd: z.number().optional(), rawCalls: z.number().int().nonnegative().optional(), interruptedCalls: z.number().int().nonnegative().optional() })).optional(),
    /** Where raw evidence comes from: the harness's own call (v3.1 runs) or the agent's first call (earlier runs). */
    evidence: z.enum(["harness-call", "agent-first-call"]).optional(),
    /** v3.1 protocol: the agent runs expected per provider, lane and task (seeds 1..n). Absent on earlier rows. */
    agentSeeds: z.number().int().min(1).optional(),
    /** v3.1: every provider and lane the run planned, results or not. */
    roster: z.array(z.object({ provider: z.string().min(1), lane: z.enum(LANES) })).optional(),
    /** v3.1: earlier frozen campaigns sharing core tasks, on which the recommended lane is a post-hoc rerun. */
    priorCores: z.array(z.object({ campaign: z.string().min(1), sharedTasks: z.number().int().positive() })).optional(),
    /** v3.2: harness settings the frozen matrix sends beyond US location and cache off, for the providers that ran. */
    settingsNotes: z.array(z.string().min(1)).optional(),
    /** Tasks whose live key was compared for drift; absent on earlier rows. */
    keyDriftCompared: z.number().int().nonnegative().optional(),
    /** Fields whose live key on run day differed from the key frozen at screening (keys are refreshed per window). */
    keyDrift: z.array(z.object({ taskId: z.string(), field: z.string(), frozen: z.string(), live: z.string(), at: z.string() })).optional(),
    controlCore: z.array(z.string().min(1)),
    controls: z.array(
      z.object({
        control: z.enum(CONTROLS),
        taskId: z.string(),
        window: z.discriminatedUnion("kind", [z.object({ kind: z.literal("graded"), success: z.boolean(), fields }), excluded]),
      }),
    ),
    freeze: z.object({
      replacements: z.array(freezeReplacement),
      replacedFields: z.array(z.object({ taskId: z.string().min(1), replaced: z.array(z.object({ from: z.string(), to: z.string() })).min(1) })),
    }),
    notRanked: z.array(notRankedSchema).optional(),
    /** Providers held on resume; never ranked, like `notRanked`. Absent on earlier rows. */
    held: z.array(heldSchema).optional(),
    notRun: z.array(notRunSchema).optional(),
  })
  .superRefine((rows, ctx) => {
    const attempted = new Set(rows.attempts.map((a) => a.provider));
    const notRanked = new Set<string>();
    for (const n of rows.notRanked ?? []) {
      if (notRanked.has(n.provider)) ctx.addIssue({ code: "custom", message: `not ranked: ${n.provider} listed twice` });
      notRanked.add(n.provider);
      for (const id of n.finishedTaskIds) {
        if (!rows.tasks.some((t) => t.taskId === id)) ctx.addIssue({ code: "custom", message: `not ranked: ${n.provider} finished unknown task ${id}` });
        if (!rows.attempts.some((a) => a.provider === n.provider && a.taskId === id)) ctx.addIssue({ code: "custom", message: `not ranked: ${n.provider} finished ${id} without an attempt` });
      }
    }
    const notRun = new Set<string>();
    for (const n of rows.notRun ?? []) {
      if (notRun.has(n.provider)) ctx.addIssue({ code: "custom", message: `not run: ${n.provider} listed twice` });
      notRun.add(n.provider);
      if (attempted.has(n.provider) || notRanked.has(n.provider)) ctx.addIssue({ code: "custom", message: `not run: ${n.provider} has attempts` });
    }
    const ids = new Set<string>();
    for (const t of rows.tasks) {
      if (ids.has(t.taskId)) ctx.addIssue({ code: "custom", message: `task ${t.taskId} listed twice` });
      ids.add(t.taskId);
    }
    const controlIds = new Set(rows.controlCore);
    if (controlIds.size !== rows.controlCore.length) ctx.addIssue({ code: "custom", message: "a control-core task listed twice" });
    const seen = new Set<string>();
    for (const r of [...rows.attempts.map((a) => ({ key: `${a.provider}|${a.lane}|${a.seed}|${a.taskId}`, taskId: a.taskId, known: ids })), ...(rows.raws ?? []).map((a) => ({ key: `raw:${a.provider}|${a.lane}|${a.taskId}`, taskId: a.taskId, known: ids })), ...rows.controls.map((c) => ({ key: `control:${c.control}|${c.taskId}`, taskId: c.taskId, known: controlIds }))]) {
      if (!r.known.has(r.taskId)) ctx.addIssue({ code: "custom", message: `${r.key}: unknown task` });
      if (seen.has(r.key)) ctx.addIssue({ code: "custom", message: `${r.key}: duplicate row` });
      seen.add(r.key);
    }
  });
/** The rows file as written; parsing fills an attempt's missing lane (default) and seed (1). */
export type V3Rows = z.input<typeof v3RowsSchema>;
type TaskRow = V3Rows["tasks"][number];

export type Score = { readonly successes: number; readonly tasks: number; readonly rate: number | null };
export type ClusteredScore = Score & { readonly operatorCi: Interval; readonly platformCi: Interval };
export type GapVerdict = "resolved" | "unresolved difference" | "resolved under operator clusters only";
export type Gap = {
  readonly provider: string;
  readonly leader: string;
  readonly difference: number | null;
  readonly operatorCi: Interval;
  readonly platformCi: Interval;
  readonly verdict: GapVerdict;
};

export const operatorCluster = (t: Pick<TaskRow, "source" | "operator">) => `${t.source}:${t.operator}`;
/** Every Shopify store shares one platform cluster, as does every Mastodon server. */
export const platformCluster = (t: Pick<TaskRow, "platform">) => t.platform;
const rate = (successes: number, tasks: number) => (tasks ? successes / tasks : null);
export const score = (values: readonly number[]): Score => {
  const successes = values.reduce((a, b) => a + b, 0);
  return { successes, tasks: values.length, rate: rate(successes, values.length) };
};
const countBy = <T>(items: readonly T[], key: (t: T) => string): Record<string, number> => {
  const out: Record<string, number> = {};
  for (const item of [...items].sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0))) out[key(item)] = (out[key(item)] ?? 0) + 1;
  return out;
};

/** Per-task outcomes for one provider over a task set, with the cluster key the interval resamples. */
function outcomes(tasks: readonly TaskRow[], value: (taskId: string) => number, cluster: (t: TaskRow) => string): Outcome[] {
  return tasks.map((t) => ({ taskId: t.taskId, site: cluster(t), value: value(t.taskId) }));
}

export function clustered(tasks: readonly TaskRow[], value: (taskId: string) => number): ClusteredScore {
  return {
    ...score(tasks.map((t) => value(t.taskId))),
    operatorCi: clusteredInterval(outcomes(tasks, value, operatorCluster)),
    platformCi: clusteredInterval(outcomes(tasks, value, platformCluster)),
  };
}

export function gap(input: { readonly tasks: readonly TaskRow[]; readonly provider: string; readonly leader: string; readonly value: (provider: string, taskId: string) => number }): Gap {
  const { tasks, provider, leader, value } = input;
  const byOperator = pairedGap(outcomes(tasks, (id) => value(provider, id), operatorCluster), outcomes(tasks, (id) => value(leader, id), operatorCluster));
  const byPlatform = pairedGap(outcomes(tasks, (id) => value(provider, id), platformCluster), outcomes(tasks, (id) => value(leader, id), platformCluster));
  const verdict: GapVerdict = !byOperator.resolved ? "unresolved difference" : byPlatform.resolved ? "resolved" : "resolved under operator clusters only";
  return { provider, leader, difference: byOperator.difference, operatorCi: byOperator.ci, platformCi: byPlatform.ci, verdict };
}

const NO_INTERVAL: Interval = [null, null];

export type Spread = { readonly value: number | null; readonly operatorCi: Interval; readonly platformCi: Interval };

/**
 * Highest minus lowest provider score. When asked for, it gets a cluster bootstrap interval under operator clusters
 * and again under platform clusters, so the spread has the same platform sensitivity as every other interval.
 */
function spread(input: { readonly tasks: readonly TaskRow[]; readonly providers: readonly string[]; readonly value: (provider: string, taskId: string) => number; readonly withInterval: boolean }): Spread {
  const { tasks, providers, value } = input;
  const of = (ids: readonly string[]) => {
    const rates = providers.map((p) => ids.reduce((s, id) => s + value(p, id), 0) / ids.length);
    return Math.max(...rates) - Math.min(...rates);
  };
  if (!tasks.length || providers.length < 2) return { value: null, operatorCi: NO_INTERVAL, platformCi: NO_INTERVAL };
  const point = of(tasks.map((t) => t.taskId));
  if (!input.withInterval) return { value: point, operatorCi: NO_INTERVAL, platformCi: NO_INTERVAL };
  const bootstrap = (cluster: (t: TaskRow) => string): Interval => {
    const clusters = [...new Set(tasks.map(cluster))];
    const groups = new Map(clusters.map((c) => [c, tasks.filter((t) => cluster(t) === c).map((t) => t.taskId)]));
    const rng = random(SEED);
    const estimates: number[] = [];
    for (let b = 0; b < DRAWS; b++) estimates.push(of(clusters.flatMap(() => groups.get(clusters[Math.floor(rng() * clusters.length)] ?? "") ?? [])));
    return [quantile(estimates, 0.025), quantile(estimates, 0.975)];
  };
  return { value: point, operatorCi: bootstrap(operatorCluster), platformCi: bootstrap(platformCluster) };
}

export const rankProviders = (providers: readonly string[], scoreOf: (p: string) => number | null) =>
  [...providers].sort((a, b) => (scoreOf(b) ?? -1) - (scoreOf(a) ?? -1) || (a < b ? -1 : 1));
const alphabetical = (providers: readonly string[]) => [...providers].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

export type LabelSummary = {
  readonly label: Label;
  readonly view: LabelView;
  readonly platforms: number;
  readonly labelDriftLeftOut: number;
  readonly inference: "intervals" | "counts-only";
  readonly providers: readonly (ClusteredScore & { readonly provider: string })[];
  readonly gaps: readonly Gap[];
  readonly spread: Spread;
};

const CONTROL_GATES = { "correct-page": { comparator: ">=", threshold: 0.95 }, "no-tool": { comparator: "<=", threshold: 0.1 } } as const;

export function summarizeV3(rows: V3Rows) {
  const eligible = rows.tasks.filter((t) => t.window.kind === "eligible");
  const eligibleIds = new Set(eligible.map((t) => t.taskId));
  // A not-ranked provider's attempts count toward no score: everything below is computed without them.
  const notRankedIds = new Set([...(rows.notRanked ?? []), ...(rows.held ?? [])].map((n) => n.provider));
  // This summary is agent mode on the default lane; the recommended lane and raw mode are in measure/v3-fair.ts.
  const rankedAttempts = rows.attempts.filter((a) => !notRankedIds.has(a.provider) && (a.lane ?? "default") === "default");
  const runsOf = new Map<string, (typeof rankedAttempts)[number][]>();
  for (const a of rankedAttempts) runsOf.set(`${a.provider}|${a.taskId}`, [...(runsOf.get(`${a.provider}|${a.taskId}`) ?? []), a]);
  // Several agent runs (seeds) on one task count as their mean; the raw check is the window's, shared by every run.
  const attempt = new Map([...runsOf].map(([k, runs]) => [k, runs.sort((x, y) => (x.seed ?? 1) - (y.seed ?? 1))[0]]));
  const mean = (xs: readonly number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0);
  const ran = [...new Set(rankedAttempts.map((a) => a.provider))].sort();
  // The agent runs every task is expected to have (v3.1 rows name them; earlier rows have one). A task counts as run
  // only with all of them, and a missing run counts as a failure, as in measure/v3-fair.ts.
  const expectedSeeds = Array.from({ length: rows.agentSeeds ?? 1 }, (_, i) => i + 1);
  const runs = (p: string, id: string) => runsOf.get(`${p}|${id}`) ?? [];
  const hasAll = (p: string, id: string) => expectedSeeds.every((seed) => runs(p, id).some((a) => (a.seed ?? 1) === seed));
  // The identical provider set: every provider that ran the full eligible core.
  // With no eligible task there is nothing to rank: every provider is incomplete rather than a 0/0 leader.
  const complete = eligible.length === 0 ? [] : ran.filter((p) => eligible.every((t) => hasAll(p, t.taskId)));
  const incomplete = ran.filter((p) => !complete.includes(p)).map((p) => ({ provider: p, ran: eligible.filter((t) => hasAll(p, t.taskId)).length, of: eligible.length }));
  const fieldsOf = (p: string, id: string) => runs(p, id).flatMap((a) => a.fields);
  const perSeed = (p: string, id: string, value: (a: (typeof rankedAttempts)[number]) => number) =>
    mean(expectedSeeds.map((seed) => {
      const a = runs(p, id).find((x) => (x.seed ?? 1) === seed);
      return a ? value(a) : 0;
    }));
  // The headline counts the attempt's own success; field accuracy counts the per-field verdicts.
  const success = (p: string, id: string) => perSeed(p, id, (a) => (a.success ? 1 : 0));
  const fieldShare = (p: string, id: string) => perSeed(p, id, (a) => a.fields.filter((f) => f.pass).length / 3);
  // Answer in response: whether the first response held each field. A response that can't establish a field (n/a)
  // leaves the task out of the all-fields count; a missing response holds nothing.
  const inResponse = (p: string) => {
    const raws = eligible.flatMap((t) => {
      const a = attempt.get(`${p}|${t.taskId}`);
      return a ? [{ fields: a.fields, raw: a.raw }] : [];
    });
    const established = raws.filter((r) => r.raw.kind === "no-response" || r.raw.applicability === "graded");
    const held = (r: (typeof raws)[number], name: string) => r.raw.kind === "graded" && r.raw.fields.some((f) => f.name === name && f.pass);
    return {
      allFields: score(established.map((r) => (r.fields.every((f) => held(r, f.name)) ? 1 : 0))),
      fields: score(raws.flatMap((r) => r.fields.map((f) => (held(r, f.name) ? 1 : 0)))),
    };
  };

  const headline = rankProviders(complete, (p) => score(eligible.map((t) => success(p, t.taskId))).rate).map((provider) => ({
    provider,
    allFields: clustered(eligible, (id) => success(provider, id)),
    fieldAccuracy: clustered(eligible, (id) => fieldShare(provider, id)),
    byKind: Object.fromEntries(
      FIELD_KINDS.map((kind) => {
        const fs = eligible.flatMap((t) => fieldsOf(provider, t.taskId).filter((f) => f.kind === kind));
        return [kind, score(fs.map((f) => (f.pass ? 1 : 0)))];
      }),
    ),
    staleContent: eligible.filter((t) => runs(provider, t.taskId).some((a) => a.staleContent)).length,
    inResponse: inResponse(provider),
  }));
  const leader = headline[0]?.provider ?? null;
  const gaps = leader ? headline.slice(1).map((h) => gap({ tasks: eligible, provider: h.provider, leader, value: success })) : [];
  const tiers = Object.fromEntries(headline.map((h) => [h.provider, h.provider === leader || gaps.some((g) => g.provider === h.provider && g.verdict === "unresolved difference") ? "top" : "below"]));

  const labels: LabelSummary[] = LABELS.map((label) => {
    const inLabel = eligible.filter((t) => t.label === label);
    const tasks = inLabel.filter((t) => !t.labelDrift);
    const view = poolView(tasks.map((t) => ({ source: t.source, id: t.taskId, operator: t.operator, stack: t.platform, label: t.label })), label);
    const inference = view.passes ? "intervals" : "counts-only";
    // A counts-only label lists providers alphabetically, so its table never reads as a ranking.
    const ranked = view.passes ? rankProviders(complete, (p) => score(tasks.map((t) => success(p, t.taskId))).rate) : alphabetical(complete);
    const providers = ranked.map((provider) => {
      const s = clustered(tasks, (id) => success(provider, id));
      return { provider, ...(view.passes ? s : { ...s, operatorCi: NO_INTERVAL, platformCi: NO_INTERVAL }) };
    });
    const top = ranked[0];
    return {
      label,
      view,
      platforms: new Set(tasks.map((t) => t.platform)).size,
      labelDriftLeftOut: inLabel.length - tasks.length,
      inference,
      providers,
      gaps: view.passes && top ? ranked.slice(1).map((p) => gap({ tasks, provider: p, leader: top, value: success })) : [],
      spread: spread({ tasks, providers: complete, value: success, withInterval: view.passes }),
    };
  });

  const breakdown = (tasks: readonly TaskRow[]) => ({ total: tasks.length, bySource: countBy(tasks, (t) => t.source), byLabel: countBy(tasks, (t) => t.label) });
  const taskOf = new Map(rows.tasks.map((t) => [t.taskId, t]));
  const stale = rankedAttempts.filter((a) => a.staleContent && eligibleIds.has(a.taskId));
  const staleTasks = stale.flatMap((a) => taskOf.get(a.taskId) ?? []);
  const exclusions = {
    windows: EXCLUSIONS.map((category) => ({ category, ...breakdown(rows.tasks.filter((t) => t.window.kind === "excluded" && t.window.exclusion === category)) })),
    labelDrift: breakdown(eligible.filter((t) => t.labelDrift)),
    staleContent: { ...breakdown(staleTasks), byProvider: countBy(stale, (a) => a.provider) },
  };
  const eligibleShare = eligible.length / rows.tasks.length;

  // The gates use the tasks with a valid result from both controls (src/v3/controls.ts); each control also keeps its
  // own denominator over every task admitted to the deciding round.
  const gradedBy = (control: (typeof CONTROLS)[number]) => new Set(rows.controls.filter((c) => c.control === control && c.window.kind === "graded").map((c) => c.taskId));
  const [noToolValid, pageValid] = [gradedBy("no-tool"), gradedBy("correct-page")];
  const bothValid = new Set(rows.controlCore.filter((id) => noToolValid.has(id) && pageValid.has(id)));
  const controls = CONTROLS.map((control) => {
    const own = rows.controls.filter((c) => c.control === control);
    const graded = own.flatMap((c) => (c.window.kind === "graded" ? [{ taskId: c.taskId, value: c.window.success ? 1 : 0 }] : []));
    const onValid = score(graded.map((g) => g.value));
    const onBothValid = score(graded.filter((g) => bothValid.has(g.taskId)).map((g) => g.value));
    const gate = CONTROL_GATES[control];
    const meets = onBothValid.rate !== null && (gate.comparator === ">=" ? onBothValid.rate >= gate.threshold - 1e-12 : onBothValid.rate <= gate.threshold + 1e-12);
    return {
      control,
      admitted: rows.controlCore.length,
      valid: graded.length,
      excluded: countBy(own.flatMap((c) => (c.window.kind === "excluded" ? [c.window.exclusion] : [])), (e) => e),
      missing: rows.controlCore.filter((id) => !own.some((c) => c.taskId === id)).length,
      score: onValid,
      bothValid: onBothValid,
      gate: { ...gate, meets, everyTaskValid: graded.length === rows.controlCore.length },
      onEligible: score(graded.filter((g) => eligibleIds.has(g.taskId)).map((g) => g.value)),
    };
  });

  return {
    campaign: rows.campaign,
    phase: rows.phase ?? null,
    frozenCore: rows.tasks.length,
    eligible: { tasks: eligible.length, operatorClusters: new Set(eligible.map(operatorCluster)).size, platformClusters: new Set(eligible.map(platformCluster)).size },
    gate85: { eligibleShare, pass: eligibleShare >= 0.85 },
    providers: { complete, incomplete },
    headline: headline.map((h) => ({ ...h, tier: tiers[h.provider] ?? "below" })),
    leader,
    gaps,
    labels,
    exclusions,
    controls,
    freeze: rows.freeze,
    notRanked: (rows.notRanked ?? []).map((n) => ({ ...n, finishedEligible: n.finishedTaskIds.filter((id) => eligibleIds.has(id)).length, of: eligible.length })),
    held: rows.held ?? [],
    notRun: rows.notRun ?? null,
  };
}
export type V3Summary = ReturnType<typeof summarizeV3>;
