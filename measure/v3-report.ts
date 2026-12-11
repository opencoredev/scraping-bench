// Renders the v3 summary as Markdown. Pure formatting; every number comes from summarizeV3.
import type { Interval } from "./stats.ts";
import { EXCLUSIONS, FIELD_KINDS, type Gap, type Score, type V3Summary } from "./v3.ts";
import type { Fairness, Ranked } from "./v3-fair.ts";

const pct = (v: number | null) => (v === null ? "n/a" : `${Math.round(v * 100)}%`);
const ci = ([a, b]: Interval) => (a === null || b === null ? "n/a" : `${Math.round(a * 100)} to ${Math.round(b * 100)}`);
const pts = (v: number | null) => (v === null ? "n/a" : `${v > 0 ? "+" : ""}${Math.round(v * 100)}`);
const points = (v: number | null) => (v === null ? "n/a" : `${Math.round(v * 100)}`);
const frac = (s: Score) => `${s.successes % 1 === 0 ? s.successes : s.successes.toFixed(1)}/${s.tasks} ${pct(s.rate)}`;
const counts = (r: Readonly<Record<string, number>>) => Object.entries(r).map(([k, n]) => `${k} ${n}`).join(", ") || "none";

/** The gap cell: always marked exploratory, and "unresolved difference" whenever the interval crosses zero. */
function gapCell(g: Gap | undefined, which: "operator" | "platform"): string {
  if (!g) return "leader";
  const interval = which === "operator" ? g.operatorCi : g.platformCi;
  const [low, high] = interval;
  const crosses = low === null || high === null || (low <= 0 && high >= 0);
  return `${pts(g.difference)} (${ci(interval)}), exploratory${crosses ? ", unresolved difference" : ""}`;
}

/** The plan's platform-sensitivity note for gaps resolved only under operator clusters, or nothing when there are none. */
function operatorOnlyNote(gaps: readonly Gap[]): readonly string[] {
  const operatorOnly = gaps.filter((g) => g.verdict === "resolved under operator clusters only");
  return operatorOnly.length ? ["", `Resolved under operator clusters only, so the difference rests mainly on Shopify stores and Mastodon servers: ${operatorOnly.map((g) => g.provider).join(", ")}.`] : [];
}

/** An ISO time to the second, as `2026-11-09T21:08:55Z`. */
const second = (iso: string) => iso.replace(/\.\d+Z$/, "Z");

/**
 * Providers outside every score: billing stops (ran, then refused for payment) and providers that never ran. Empty
 * when there are none, so a report without them is unchanged.
 */
function notRankedSection(s: V3Summary): readonly string[] {
  const notRun = s.notRun ?? [];
  if (!s.notRanked.length && !s.held.length && !notRun.length) return [];
  const out = [
    "## Not ranked",
    "",
    "None of these providers appears in any score, interval, gap, spread or exclusion count in this report. A provider whose run hit a billing or quota refusal is incomplete: the harness stopped calling it at the first refusal, its unfinished core disqualifies it, and its attempts stay in the rows file without counting.",
    "",
    "| Provider | Status | Reason |",
    "|---|---|---|",
  ];
  for (const n of s.notRanked)
    out.push(`| ${n.provider} | incomplete | ran out of credits or quota mid-run: HTTP ${n.status} from ${second(n.firstRefusalAt)} on; ${n.refusedCalls} refused ${n.refusedCalls === 1 ? "call" : "calls"}; finished ${n.finishedEligible} of the ${n.of} eligible tasks before the stop |`);
  for (const n of s.held) out.push(`| ${n.provider} | incomplete | ${n.reason} |`);
  for (const n of notRun) out.push(`| ${n.provider} | not run | ${n.reason} |`);
  out.push("");
  return out;
}

const ms = (v: number | null) => (v === null ? "n/a" : v >= 1000 ? `${(v / 1000).toFixed(1)} s` : `${Math.round(v)} ms`);
const usd = (v: number | null) => (v === null ? "n/a" : v < 0.01 ? `$${v.toFixed(4)}` : `$${v.toFixed(3)}`);
const laneName = (lane: string) => (lane === "recommended" ? "recommended lane (each provider's documented config)" : "default lane (settings matrix)");

function rankedTable(ranked: readonly Ranked[], valueLabel: string): readonly string[] {
  const out = [`| Provider | Tier | ${valueLabel} | 95% interval, operator clusters | 95% interval, platform clusters | Gap to leader, operator clusters |`, "|---|---|---|---|---|---|"];
  for (const r of ranked) out.push(`| ${r.provider} | ${r.tier} (exploratory) | ${frac(r)} | ${ci(r.operatorCi)} | ${ci(r.platformCi)} | ${gapCell(r.gap ?? undefined, "operator")} |`);
  return out;
}

/** The v3.1 view: raw mode first, agent mode as the mean and spread of its runs, both lanes, speed, errors and cost. */
export function renderFairness(f: Fairness): string {
  const out: string[] = [];
  const line = (...xs: string[]) => out.push(...xs);
  line(
    "## Headline: raw output, no model",
    "",
    f.rawMode === "harness-call"
      ? "Raw mode is the harness calling each provider on the task's page URL itself, with no agent, and checking that the response contains all 3 live key values (src/raw's v3 rules). It is the scrape headline. Agent mode gives Claude Haiku 5.5 the provider as its only tool; its runs replay the raw call's response, so the agent rows measure the model's reading of the same output."
      : "These rows predate raw mode: the raw check reads the agent's first provider call.",
    "",
  );
  line(`Raw mode scores the ${f.rawTasks} of ${f.eligibleTasks} eligible tasks whose live key raw page text can establish (the same tasks for every provider); a provider error or empty response on one of them is a miss.`, "");
  if (f.priorCores.length && f.lanes.some((l) => l.lane === "recommended"))
    line(`The recommended-lane settings were chosen after earlier campaigns ran on tasks this core shares (${f.priorCores.map((p) => `${p.sharedTasks} with ${p.campaign}`).join(", ")}); String's executeJS, for one, was picked after two JS pages failed there. On those tasks the recommended lane is a post-hoc rerun, not a held-out comparison.`, "");
  if (f.settingsNotes.length) line("Harness settings in this campaign's frozen settings matrix that differ from US location and cache off:", "", ...f.settingsNotes.map((n) => `- ${n}`), "");
  for (const l of f.lanes) {
    line(`### Raw mode, ${laneName(l.lane)}`, "");
    if (!l.raw.length) line("No provider completed the eligible core on this lane.", "");
    else line(...rankedTable(l.raw, "All 3 fields in the response"), "");
  }
  for (const l of f.lanes) {
    line(`### Agent mode, ${laneName(l.lane)}`, "", `Score is the mean of the ${f.agentRuns} agent ${f.agentRuns === 1 ? "run" : "runs"} per task; the spread columns are each run's own score. Both count a missing run as a failure, and only a provider with every run on every eligible task is ranked.`, "");
    if (!l.agent.length) {
      line("No provider completed the eligible core on this lane.", "");
      continue;
    }
    line(...rankedTable(l.agent, "All 3 fields right, mean of runs"), "");
    line("| Provider | Runs | Each run | Lowest to highest | SD |", "|---|---|---|---|---|");
    for (const r of l.agent) {
      const e = f.entries.find((x) => x.provider === r.provider && x.lane === l.lane);
      if (!e) continue;
      line(`| ${r.provider} | ${e.agent.runs.length} | ${e.agent.runs.map((s) => pct(s.score.rate)).join(", ")} | ${pct(e.agent.min)} to ${pct(e.agent.max)} | ${e.agent.sd === null ? "n/a" : `${(e.agent.sd * 100).toFixed(1)} points`} |`);
    }
    line("");
  }
  line(
    "## Speed, reliability and cost",
    "",
    "Latency and errors are the raw call's, over the eligible tasks. Raw spend is the raw calls on the eligible tasks, divided by raw solves. Run spend is every physical provider call in the eligible tasks' final windows (the raw call, agent calls to an allowed redirect target, and any unfinished call at the reservation it keeps); spend in excluded windows is left out. It is divided by agent solves (mean of runs). Unknown means the rows carry no spend record. Model cost is not included (the model runs on a subscription pool).",
    "",
  );
  line("| Provider | Lane | Raw status | Agent status | p50 latency | p95 latency | Error rate | Raw solved | Agent solved (mean) | Raw spend | Cost per raw solve | Run spend | Cost per agent solve |", "|---|---|---|---|---|---|---|---|---|---|---|---|---|");
  const state = (s: (typeof f.entries)[number]["status"]) => (s.kind === "complete" ? "complete" : "incomplete");
  const known = (x: number | null) => (x === null ? "unknown" : usd(x));
  for (const e of f.entries)
    line(`| ${e.provider} | ${e.lane} | ${state(e.status)} | ${state(e.agentStatus)} | ${ms(e.latency.p50Ms)} | ${ms(e.latency.p95Ms)} | ${e.errors.rate === null ? "n/a" : `${pct(e.errors.rate)} (${e.errors.failed}/${e.errors.calls})`} | ${frac(e.raw)} | ${e.agent.mean === null ? "n/a" : pct(e.agent.mean)} | ${known(e.cost.rawUsd)} | ${e.cost.rawUsd === null ? "unknown" : usd(e.cost.perSolvedRaw)} | ${known(e.cost.totalUsd)}${e.cost.interruptedCalls ? ` (${e.cost.interruptedCalls} unfinished)` : ""} | ${e.cost.totalUsd === null ? "unknown" : usd(e.cost.perSolvedAgent)} |`);
  line("");
  if (f.incomplete.length) {
    line("## Incomplete, not ranked", "", "A provider that ran out of credits or quota mid-run is stopped at the first refusal and never ranked; neither is one that didn't cover the eligible core in that mode.", "", "| Provider | Lane | Mode | Reason |", "|---|---|---|---|");
    for (const i of f.incomplete) line(`| ${i.provider} | ${i.lane} | ${i.mode} | ${i.reason} |`);
    line("");
  }
  if (f.keyDrift) {
    line("## Answer-key drift since the freeze", "", f.keyDrift.compared === 0
        ? "Keys are fetched from each source's official API in every task window, so drift never fails a provider. No live key was logged for any task, so drift was not checked."
        : `Keys are fetched from each source's official API in every task window, so drift never fails a provider. ${f.keyDrift.fields} ${f.keyDrift.fields === 1 ? "field" : "fields"} on ${f.keyDrift.tasks} ${f.keyDrift.tasks === 1 ? "task" : "tasks"}${f.keyDrift.compared === null ? "" : ` of the ${f.keyDrift.compared} compared`} had moved since screening.`, "");
    if (f.keyDrift.items.length) {
      line("| Task | Field | Frozen key | Live key on run day |", "|---|---|---|---|");
      for (const d of f.keyDrift.items) line(`| ${d.taskId} | ${d.field} | ${d.frozen.replace(/\|/g, "\\|")} | ${d.live.replace(/\|/g, "\\|")} |`);
      line("");
    }
  }
  return out.join("\n");
}

export function renderV3Report(s: V3Summary, fairness?: Fairness): string {
  const out: string[] = [];
  const line = (...xs: string[]) => out.push(...xs);
  line(
    `# scraping-bench v3: ${s.campaign}`,
    "",
    fairness && fairness.lanes.some((l) => l.lane === "recommended")
      ? "Scores on the default lane measure each provider's default extraction (US location and cache off where the API allows); the recommended lane adds each provider's own documented settings. Every interval is a pairwise, unadjusted 95% cluster bootstrap interval and is exploratory: gaps compare each provider with the observed leader, so leader selection and multiplicity bias apply. No ranking here is a confirmatory claim."
      : "Every score measures each provider's default extraction (US location and cache off where the API allows), not its best configuration. Every interval is a pairwise, unadjusted 95% cluster bootstrap interval and is exploratory: gaps compare each provider with the observed leader, so leader selection and multiplicity bias apply. No ranking here is a confirmatory claim.",
    "",
  );
  if (fairness) line(renderFairness(fairness), "");

  line("## Gates", "", "| Gate | Result | Detail |", "|---|---|---|");
  line(`| Eligible share of the frozen core at least 85% | ${s.gate85.pass ? "PASS" : "FAIL"} | ${s.eligible.tasks}/${s.frozenCore} (${pct(s.gate85.eligibleShare)}) |`);
  for (const c of s.controls)
    line(`| ${c.control === "correct-page" ? "Correct-page control at least 95%" : "No-tool control at most 10%"} | ${c.gate.meets ? "PASS" : "FAIL"} | ${frac(c.bothValid)} on the tasks with a valid result from both controls; ${c.valid} valid of ${c.admitted} admitted${c.gate.everyTaskValid ? "" : "; tasks without both valid results leave the core"} |`);
  line("");

  line(
    "## Headline: all 3 fields right",
    "",
    `${s.eligible.tasks} eligible core tasks from ${s.eligible.operatorClusters} operator clusters and ${s.eligible.platformClusters} platform clusters. Operator clusters treat each Shopify store and each Mastodon server as its own cluster; platform clusters put every Shopify store in one cluster and every Mastodon server in one cluster. Tiers and gaps are exploratory.`,
    "",
    "Answer in response: tasks where the provider's initial response to the task's page URL contains all 3 key values (the raw check, no model), over the tasks whose response can establish every field. Agents can also fetch an allowed redirect target, so this is initial-response evidence, not a bound on what the agent read; it is a diagnostic, not a score.",
    "",
    "| Provider | Tier | All 3 fields | Answer in response | 95% interval, operator clusters | 95% interval, platform clusters | Gap to leader, operator clusters | Gap to leader, platform clusters |",
    "|---|---|---|---|---|---|---|---|",
  );
  for (const h of s.headline) {
    const g = s.gaps.find((x) => x.provider === h.provider);
    line(`| ${h.provider} | ${h.tier} (exploratory) | ${frac(h.allFields)} | ${frac(h.inResponse.allFields)} | ${ci(h.allFields.operatorCi)} | ${ci(h.allFields.platformCi)} | ${gapCell(g, "operator")} | ${gapCell(g, "platform")} |`);
  }
  line(...operatorOnlyNote(s.gaps));
  if (s.providers.incomplete.length)
    line("", `Outside the identical provider set (did not run the full eligible core), not ranked: ${s.providers.incomplete.map((p) => `${p.provider} (${p.ran} of ${p.of})`).join(", ")}.`);
  line("");
  line(...notRankedSection(s));

  line("## Per-field accuracy", "", "Share of the 3 fields right per task, over the eligible core; by-kind columns are descriptive.", "");
  line(`| Provider | Fields right | Fields in response | 95% interval, operator clusters | 95% interval, platform clusters | ${FIELD_KINDS.join(" | ")} | Stale-content failures |`, `|---|---|---|---|---|${FIELD_KINDS.map(() => "---|").join("")}---|`);
  for (const h of s.headline)
    line(`| ${h.provider} | ${pct(h.fieldAccuracy.rate)} | ${frac(h.inResponse.fields)} | ${ci(h.fieldAccuracy.operatorCi)} | ${ci(h.fieldAccuracy.platformCi)} | ${FIELD_KINDS.map((k) => (h.byKind[k]?.tasks ? frac(h.byKind[k]) : "n/a")).join(" | ")} | ${h.staleContent} |`);
  line("");

  line(
    "## Difficulty labels",
    "",
    "After exclusions, with label-drift tasks left out. A label gets intervals and a ranking only if it has at least 10 tasks from at least 6 operator clusters and 3 platform stacks, with no operator above 30% of its tasks. Spread is the highest minus the lowest score over the identical provider set. Comparisons across labels are descriptive and confounded by source, even when every label passes.",
    "",
    "| Label | Tasks | Operator clusters | Platform stacks | Largest operator | Label-drift left out | Rule |",
    "|---|---|---|---|---|---|---|",
  );
  for (const l of s.labels) {
    const top = l.view.largestOperator;
    line(`| ${l.label} | ${l.view.tasks} | ${l.view.operators} | ${l.view.stacks.length} | ${top ? `${top.operator} ${pct(top.share)}` : "n/a"} | ${l.labelDriftLeftOut} | ${l.view.passes ? "passes" : "counts only"} |`);
  }
  for (const l of s.labels) {
    line("", `### ${l.label}${l.view.passes ? "" : ", counts only"}`, "");
    if (!l.view.tasks) {
      line("No eligible tasks.");
      continue;
    }
    if (l.view.passes) {
      line("| Provider | Tier | Score | 95% interval, operator clusters | 95% interval, platform clusters | Gap to label leader, operator clusters | Gap to label leader, platform clusters |", "|---|---|---|---|---|---|---|");
      for (const p of l.providers) {
        const g = l.gaps.find((x) => x.provider === p.provider);
        const tier = !g || g.verdict === "unresolved difference" ? "top" : "below";
        line(`| ${p.provider} | ${tier} (exploratory) | ${frac(p)} | ${ci(p.operatorCi)} | ${ci(p.platformCi)} | ${gapCell(g, "operator")} | ${gapCell(g, "platform")} |`);
      }
      line(...operatorOnlyNote(l.gaps));
      line("", `Spread: ${points(l.spread.value)} points (operator clusters ${ci(l.spread.operatorCi)}; platform clusters ${ci(l.spread.platformCi)}), exploratory.`);
    } else {
      line(`Fails the per-label rule, so scores are descriptive, with no intervals or ranking, and its difference from other labels is confounded by source.`, "");
      line("Providers are listed alphabetically, not ranked.", "", "| Provider | Score |", "|---|---|");
      for (const p of l.providers) line(`| ${p.provider} | ${frac(p)} |`);
      line("", `Spread: ${points(l.spread.value)} points, descriptive only.`);
    }
  }
  line("");

  line("## Exclusions", "", "Every excluded task stays in the rows. Window exclusions are symmetric (every provider loses the task) and count against the 85% gate. Label-drift tasks stay in the headline but leave label inference. Stale-content attempts are provider failures, not exclusions.", "");
  line("| Category | Tasks | By source | By label |", "|---|---|---|---|");
  for (const e of s.exclusions.windows) line(`| ${e.category} | ${e.total} | ${counts(e.bySource)} | ${counts(e.byLabel)} |`);
  line(`| label-drift (kept in headline) | ${s.exclusions.labelDrift.total} | ${counts(s.exclusions.labelDrift.bySource)} | ${counts(s.exclusions.labelDrift.byLabel)} |`);
  line(`| stale-content (attempts, counted as failures) | ${s.exclusions.staleContent.total} | ${counts(s.exclusions.staleContent.bySource)} | ${counts(s.exclusions.staleContent.byLabel)} |`);
  line("", `Stale-content attempts by provider: ${counts(s.exclusions.staleContent.byProvider)}.`, "");

  line("## Controls", "", "Each control has its own task windows. Admitted counts every task in the control round that decided. Scores are on the control's own valid windows, on the tasks with a valid result from both controls (what the gates use), and on the final provider-eligible subset.", "");
  line("| Control | Admitted | Valid | Excluded | Missing | Score on valid | Score on both valid | Gate (both valid) | Score on eligible subset |", "|---|---|---|---|---|---|---|---|---|");
  for (const c of s.controls)
    line(`| ${c.control} | ${c.admitted} | ${c.valid} | ${counts(c.excluded)} | ${c.missing} | ${frac(c.score)} | ${frac(c.bothValid)} | ${c.gate.comparator} ${pct(c.gate.threshold)}: ${c.gate.meets ? "met" : "not met"} | ${frac(c.onEligible)} |`);
  line("", `Window exclusion categories: ${EXCLUSIONS.join(", ")}.`, "");

  line("## Freeze replacements", "", "Entities the freeze drew but could not use, each replaced by the next usable entity in its stratum by the same seed, and fields the gradability rule replaced.", "");
  if (s.freeze.replacements.length) {
    line("| Set | Stratum | Drawn entity | Reason | Replaced by |", "|---|---|---|---|---|");
    for (const r of s.freeze.replacements) line(`| ${r.set} | ${r.stratum} | ${r.dropped} | ${r.reason} | ${r.replacement ? `${r.replacement.entity} (task ${r.replacement.taskId})` : "none: the stratum ran out"} |`);
  } else line("No entity was replaced.");
  line("", s.freeze.replacedFields.length ? `Replaced fields: ${s.freeze.replacedFields.map((f) => `${f.taskId} (${f.replaced.map((x) => `${x.from} to ${x.to}`).join(", ")})`).join("; ")}.` : "No field was replaced.");
  return `${out.join("\n")}\n`;
}
