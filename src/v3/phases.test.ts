import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderV3Report } from "../../measure/v3-report.ts";
import { summarizeV3, v3RowsSchema } from "../../measure/v3.ts";
import type { Adapter } from "../core/types.ts";
import { createHash } from "node:crypto";
import { Gate } from "../run/limits.ts";
import { Storage } from "../run/storage.ts";
import { ORACLE_BODIES } from "../testing/v3-oracle-bodies.ts";
import { evidence, evidenceReply, fakeProvider, hnTask, virtualClock } from "../testing/v3-harness.ts";
import { scriptedModel } from "../testing/v3-model.ts";
import { fakeSite, type FakeSite } from "../testing/v3-site.ts";
import { controlVerdict, decide, repairDrops } from "./controls.ts";
import { freeze, frozenTasksSchema, taskFieldName } from "./freeze.ts";
import { unitKey, type UnitOutcome } from "./campaign.ts";
import type { KeyField } from "./match.ts";
import { oracleRequests, parseOracle } from "./oracle.ts";
import { buildRows, runControls, runCore, runIds, runPilot, unrepaired, type Deps } from "./phases.ts";
import { RECOMMENDED_FILES } from "./lanes.ts";
import type { PoolSource } from "./pool.ts";

const REPO = new URL("../../", import.meta.url).pathname;
/** Six single-operator sources at 8 tasks each give a 48-task core, above the 40-task minimum. */
const SOURCES = ["hn", "npm", "crates", "appstore", "steam", "huggingface"] as const satisfies readonly PoolSource[];
const ID: Readonly<Record<(typeof SOURCES)[number], (i: number) => string>> = { hn: (i) => String(1000 + i), npm: (i) => `pkg-${i}`, crates: (i) => `crate-${i}`, appstore: (i) => String(5000 + i), steam: (i) => String(7000 + i), huggingface: (i) => `org/model-${i}` };
const bodiesFor = (source: (typeof SOURCES)[number], id: string): readonly unknown[] => {
  const template = ORACLE_BODIES[source].bodies;
  if (source !== "steam") return template;
  const [first] = template;
  return [{ [id]: Object.values(first && typeof first === "object" ? first : {})[0] }];
};
/** What a page shows for a key field: its value as one element, a set's items one per element. */
const shown = (f: KeyField) => (f.kind === "text-set" ? [...f.items] : [f.value]);

type Entity = { readonly source: (typeof SOURCES)[number]; readonly id: string; readonly pageUrl: string; readonly fields: readonly KeyField[] };
function entities(): Entity[] {
  return SOURCES.flatMap((source) =>
    Array.from({ length: 12 }, (_, i) => {
      const id = ID[source](i);
      return { source, id, pageUrl: `https://pages.test/${source}/${i}`, fields: parseOracle(source, id, bodiesFor(source, id).map((b) => JSON.stringify(b))).slice(0, 3) };
    }),
  );
}

/** A scratch repo with a synthetic screening pool: 2 dev and 10 core entities per source, every field visible without JS. */
async function scratchRepo(all: readonly Entity[]) {
  const repo = await mkdtemp(join(tmpdir(), "web-bench-v3-phases-"));
  for (const p of ["src", "measure", "package.json", "package-lock.json"]) await symlink(join(REPO, p), join(repo, p));
  await mkdir(join(repo, "results/campaign-v3"), { recursive: true });
  await mkdir(join(repo, "docs"));
  await mkdir(join(repo, "providers/v3-recommended"), { recursive: true });
  for (const p of ["results/campaign-v3/pool.json", "results/campaign-v3/settings-matrix.json", "results/campaign-v3/budget-worksheet.md", "results/campaign-v3/budget-worksheet-v3.1.md", "results/campaign-v3/starting-balances.json", "results/campaign-v3/balances-20261125.json", "results/campaign-v3/settings-matrix-v3.2.json", "results/campaign-v3/budget-worksheet-v3.2.md", "results/campaign-v3/balances-20261125b.json", "docs/PLAN-v3.md", ...RECOMMENDED_FILES]) await writeFile(join(repo, p), await readFile(join(REPO, p)));
  const lines = all.map((e, i) => ({
    source: e.source, id: e.id, operator: e.source, stack: e.source, status: "admitted", group: Number(e.pageUrl.split("/").pop()) < 2 ? "dev" : "core", walkIndex: i, discoveryId: e.id, pageUrl: e.pageUrl,
    outcome: { kind: "screened", plain: { status: 200, challenge: { kind: "none" }, finalUrl: e.pageUrl }, noJs: "ok", js: "ok", keyFields: e.fields.map((f) => f.name), observations: e.fields.map((f) => ({ field: f.name, js: shown(f).join(" | "), noJs: shown(f).join(" | ") })), result: { kind: "admitted", label: "static", fields: e.fields, embeddedData: [] } },
  }));
  await writeFile(join(repo, "results/campaign-v3/candidates.jsonl"), lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  await writeFile(join(repo, "results/campaign-v3/split.json"), JSON.stringify({ seed: "s", sources: Object.fromEntries(SOURCES.map((s) => [s, { includedInCorePool: true }])) }));
  await writeFile(join(repo, "results/campaign-v3/gradability.json"), JSON.stringify({ failures: [] }));
  return repo;
}

function serve(site: FakeSite, all: readonly Entity[], footer: (e: Entity) => string | null) {
  for (const e of all) {
    oracleRequests(e.source, e.id).forEach((r, i) => site.oracle.set(r.url, { status: 200, body: JSON.stringify(bodiesFor(e.source, e.id)[i]) }));
    const texts = [...e.fields.flatMap(shown), ...(footer(e) === null ? [] : [footer(e) ?? ""])];
    site.pages.set(e.pageUrl, { js: texts, noJs: texts });
  }
}

/** A provider that returns the right answer for every synthetic page. */
const answerFor = (all: readonly Entity[]) => (url: string) => {
  const e = all.find((x) => x.pageUrl === url);
  if (!e) return "nothing here";
  return evidence(Object.fromEntries(e.fields.map((k) => [taskFieldName(k.name), k.kind === "text-set" ? k.items : k.value])));
};
const ZERO_INTERVALS = { shopify: 0, mastodon: 0, appstore: 0, steam: 0, github: 0, hn: 0, crates: 0, npm: 0, bluesky: 0, huggingface: 0 };

test("controls gate the core, a failing gate gets exactly one repair round, then the core runs and the rows parse", { timeout: 180_000 }, async () => {
  const all = entities();
  const repo = await scratchRepo(all);
  const site = await fakeSite();
  const model = await scriptedModel({ reply: evidenceReply });
  try {
    const frozen = await freeze({ repo, campaign: "t1" });
    assert.equal(frozen.manifest.core.tasks, 48);
    // App Store pages carry a footer line, so the correct-page control's answer is off on every App Store task.
    serve(site, all, (e) => (e.source === "appstore" ? "Extra footer line" : null));
    const deps: Deps = {
      repo, client: "test", pages: site.pageAccess, transport: site.transport, model: { baseUrl: model.baseUrl, token: "not-secret", gate: new Gate(4, 1000) },
      adapters: { firecrawl: fakeProvider({ id: "firecrawl", markdown: answerFor(all) }).provider.adapter },
      clock: virtualClock(), oracleIntervalMs: ZERO_INTERVALS,
      oracleRetryMs: 1, renderRetryMs: 1, only: ["firecrawl"],
    };
    const controls = await runControls({ deps, campaign: "t1" });
    assert.equal(controls.rounds.length, 2, "one repair round, never more");
    const [r0, r1] = controls.rounds;
    assert.equal(r0?.decision.kind, "repair");
    assert.equal(r0?.gates["correct-page"].pass, false);
    assert.equal(r0?.gates["no-tool"].pass, true);
    assert.deepEqual([r0?.gates["correct-page"].valid, r0?.gates["correct-page"].successes], [48, 40]);
    const drops = r0?.decision.kind === "repair" ? r0.decision.drops : [];
    assert.equal(drops.length, 8);
    assert.ok(drops.every((d) => d.taskId.startsWith("appstore/") && /correct-page control failed/.test(d.reason)));
    // Two App Store core entities were left in the pool; both come in as replacements, and both controls rerun on all 42.
    assert.deepEqual([r1?.gates["correct-page"].valid, r1?.gates["correct-page"].successes, r1?.gates["correct-page"].pass], [42, 40, true]);
    assert.equal(controls.final.kind, "providers-may-run");
    assert.equal(controls.coreFile, "core-tasks-repair1.json");
    // A second controls run resumes both rounds and reaches the same decision without new windows.
    const again = await runControls({ deps, campaign: "t1" });
    assert.deepEqual(again.final, controls.final);

    const core = await runCore({ deps, campaign: "t1" });
    assert.equal(core.outcomes.size, 42);
    const rows = v3RowsSchema.parse(await buildRows({ deps, campaign: "t1", phase: "core" }));
    assert.equal(rows.tasks.length, 42);
    assert.equal(rows.controls.length, 84);
    const summary = summarizeV3(rows);
    assert.equal(summary.eligible.tasks, 42);
    assert.equal(summary.headline[0]?.provider, "firecrawl");
    assert.equal(summary.headline[0]?.allFields.successes, 42);
    assert.deepEqual(summary.controls.map((c) => [c.control, c.score.successes, c.valid]), [["no-tool", 0, 42], ["correct-page", 40, 42]]);

    // A campaign derived from t1 reruns t1's 42 provider-eligible tasks in their order, with no draw and no repair.
    await freeze({ repo, campaign: "t1d", from: "t1" });
    const derived = await runControls({ deps, campaign: "t1d" });
    assert.equal(derived.rounds.length, 1);
    assert.equal(derived.final.kind, "providers-may-run");
    assert.deepEqual(derived.final.kind === "providers-may-run" ? derived.final.core : [], controls.final.kind === "providers-may-run" ? controls.final.core : ["t1 final"]);
    const derivedCore = await runCore({ deps, campaign: "t1d" });
    assert.equal(derivedCore.outcomes.size, 42);
  } finally {
    await site.close();
    await model.close();
    await rm(repo, { recursive: true, force: true });
  }
});

test("the pilot runs only dev tasks and refuses a second provider set on resume", { timeout: 120_000 }, async () => {
  const all = entities();
  const repo = await scratchRepo(all);
  const site = await fakeSite();
  const model = await scriptedModel({ reply: evidenceReply });
  try {
    const frozen = await freeze({ repo, campaign: "t2" });
    serve(site, all, () => null);
    const pilot = frozenTasksSchema.parse(JSON.parse(await readFile(frozen.paths.pilot, "utf8")));
    const fc = fakeProvider({ id: "firecrawl", markdown: answerFor(all) });
    const deps: Deps = {
      repo, client: "test", pages: site.pageAccess, transport: site.transport, model: { baseUrl: model.baseUrl, token: "not-secret", gate: new Gate(4, 1000) },
      adapters: { firecrawl: fc.provider.adapter }, clock: virtualClock(), oracleIntervalMs: ZERO_INTERVALS,
      oracleRetryMs: 1, renderRetryMs: 1, only: ["firecrawl"],
    };
    const out = await runPilot({ deps, campaign: "t2" });
    assert.equal(out.outcomes.size, 12);
    assert.ok(fc.calls.every((u) => pilot.some((t) => t.task.pageUrl === u)));
    const plan = out.plans.find((p) => p.provider === "firecrawl");
    assert.equal(plan?.kind, "run");
    if (plan?.kind === "run") assert.deepEqual(plan.calls, { run: 24, reservedAfter: 100 });
    const rows = v3RowsSchema.parse(await buildRows({ deps, campaign: "t2", phase: "pilot" }));
    assert.equal(rows.tasks.filter((t) => t.window.kind === "eligible").length, 12);
    // The window's answer-in-response check reaches the rows file (the 20261109c pilot's v3-rows.json lacked it).
    // Three agent runs per task, each replaying the window's one raw call: 12 physical calls for 36 attempts.
    assert.equal(rows.attempts.length, 36);
    assert.deepEqual([...new Set(rows.attempts.map((a) => a.seed))].sort(), [1, 2, 3]);
    assert.equal(fc.calls.length, 12, "the agent runs replay the raw call instead of calling again");
    assert.equal(rows.raws?.length, 12);
    assert.ok(rows.raws?.every((r) => r.raw.kind === "graded" && r.raw.fields.every((f) => f.pass) && r.call !== null));
    assert.ok(rows.attempts.every((a) => a.raw.kind === "graded" && a.raw.fields.length === 3 && a.raw.fields.every((f) => f.pass)));
    await assert.rejects(runPilot({ deps: { ...deps, adapters: { ...deps.adapters, linkup: fc.provider.adapter }, only: ["firecrawl", "linkup"] }, campaign: "t2" }), /linkup|other units/);
    // The core run is refused before the controls ran.
    await assert.rejects(runCore({ deps, campaign: "t2" }), /ENOENT|controls/);
  } finally {
    await site.close();
    await model.close();
    await rm(repo, { recursive: true, force: true });
  }
});

test("an unchanged multi-provider run resumes in its saved order; another provider set is refused", { timeout: 120_000 }, async () => {
  const all = entities();
  const repo = await scratchRepo(all);
  const site = await fakeSite();
  const model = await scriptedModel({ reply: evidenceReply });
  try {
    await freeze({ repo, campaign: "t5" });
    serve(site, all, () => null);
    const lk = fakeProvider({ id: "linkup", markdown: answerFor(all) });
    const fc = fakeProvider({ id: "firecrawl", markdown: answerFor(all) });
    const deps = (only?: Deps["only"]): Deps => ({
      repo, client: "test", pages: site.pageAccess, transport: site.transport, model: { baseUrl: model.baseUrl, token: "not-secret", gate: new Gate(4, 1000) },
      adapters: { linkup: lk.provider.adapter, firecrawl: fc.provider.adapter }, clock: virtualClock(), oracleIntervalMs: ZERO_INTERVALS,
      oracleRetryMs: 1, renderRetryMs: 1, ...(only ? { only } : {}),
    });
    // Started in an order that isn't sorted, so a resume that sorted the roster would change the run's identity.
    await runPilot({ deps: deps(["linkup", "firecrawl"]), campaign: "t5" });
    const calls = lk.calls.length + fc.calls.length;
    assert.ok(calls > 0);
    await runPilot({ deps: deps(["firecrawl", "linkup"]), campaign: "t5" });
    await runPilot({ deps: deps(), campaign: "t5" });
    assert.equal(lk.calls.length + fc.calls.length, calls, "both resumes found every window closed and called nobody");
    await assert.rejects(runPilot({ deps: deps(["firecrawl"]), campaign: "t5" }), /other units/);
  } finally {
    await site.close();
    await model.close();
    await rm(repo, { recursive: true, force: true });
  }
});

test("a derived campaign never repairs: a round that needs a repair stops providers, a passing one goes ahead", () => {
  const stop = unrepaired({ kind: "repair", drops: [{ taskId: "hn/1", reason: "x" }] }, "src");
  assert.equal(stop.kind, "feasibility-only");
  assert.match(stop.kind === "feasibility-only" ? stop.reason : "", /reruns campaign src's tasks/);
  const go = { kind: "providers-may-run" as const, round: 0 as const, core: ["hn/1"] };
  assert.deepEqual(unrepaired(go, "src"), go, "a passing round runs on the tasks with both controls valid, as any campaign does");
});

test("decisions: a passing round goes ahead, a failing repaired round stops providers, too few tasks stops them too", () => {
  const closed = (taskId: string, subject: "control:correct-page" | "control:no-tool", success: boolean): UnitOutcome => ({
    kind: "closed",
    windowId: `${taskId}-${subject}`,
    close: { kind: "window-close", windowId: `${taskId}-${subject}`, taskId, subject, status: { kind: "eligible" }, labelDrift: false, attempts: [{ provider: subject === "control:no-tool" ? "none" : "oracle", success, staleContent: false }] },
  });
  const verdict = (cp: number, nt: number, n: number) => {
    const core = Array.from({ length: n }, (_, i) => hnTask(i));
    const outcomes = new Map<string, UnitOutcome>();
    core.forEach((t, i) => {
      outcomes.set(unitKey(t.task.id, "control:correct-page"), closed(t.task.id, "control:correct-page", i < cp));
      outcomes.set(unitKey(t.task.id, "control:no-tool"), closed(t.task.id, "control:no-tool", i < nt));
    });
    return controlVerdict({ core, outcomes });
  };
  assert.equal(decide({ round: 0, verdict: verdict(48, 0, 48) }).kind, "providers-may-run");
  assert.equal(decide({ round: 0, verdict: verdict(46, 4, 48) }).kind, "providers-may-run", "95.8% and 8.3% pass");
  const noTool = verdict(48, 10, 48);
  assert.equal(noTool.gates["no-tool"].pass, false);
  assert.deepEqual(repairDrops(noTool).map((d) => d.taskId), Array.from({ length: 10 }, (_, i) => `hn/${i}`));
  assert.equal(decide({ round: 1, verdict: noTool }).kind, "feasibility-only");
  const small = decide({ round: 0, verdict: verdict(39, 0, 39) });
  assert.match(small.kind === "feasibility-only" ? small.reason : "", /minimum core gate/);
  // A task with an excluded control window is ineligible and dropped.
  const missing = controlVerdict({ core: [hnTask(1)], outcomes: new Map([[unitKey("hn/1", "control:no-tool"), closed("hn/1", "control:no-tool", false)]]) });
  assert.deepEqual(missing.ineligible, [{ taskId: "hn/1", reason: "correct-page not run" }]);
});

test("report rows keep each attempt's and control's own success apart from its fields, and each control's own denominator", { timeout: 60_000 }, async () => {
  const all = entities();
  const repo = await scratchRepo(all);
  try {
    const frozen = await freeze({ repo, campaign: "t3" });
    const coreBody = await readFile(frozen.paths.core, "utf8");
    const core = frozenTasksSchema.parse(JSON.parse(coreBody));
    assert.equal(core.length, 48);
    const [noPage, lateControl, lateProvider] = core;
    if (!noPage || !lateControl || !lateProvider) throw new Error("tasks expected");
    const ids = runIds("t3");
    const results = join(repo, "results");
    const allPass = (t: (typeof core)[number]) => t.task.fields.map((f) => ({ name: f.name, pass: true }));
    const at = new Date(0).toISOString();
    /** One closed window with one attempt, and its results row: every field right, success as given. */
    const window = async ({ storage, t, subject, provider, success, status }: { storage: Storage; t: (typeof core)[number]; subject: string; provider: string; success: boolean; status: "eligible" | "page-lag" }) => {
      const windowId = `${t.task.id}|${subject}`;
      await storage.jsonl("windows.jsonl", { kind: "window-open", windowId, taskId: t.task.id, subject, order: [provider], retryOf: null, at });
      const eligible = status === "eligible";
      // As window.ts writes them: a control's row has no raw check, a provider's has the first call's.
      const raw = subject === "providers" ? { kind: "graded", applicability: "graded", fields: allPass(t) } : null;
      if (eligible) await storage.jsonl("results.jsonl", { taskId: t.task.id, provider, windowId, startedAt: at, success, fields: allPass(t), raw });
      await storage.jsonl("windows.jsonl", { kind: "window-close", windowId, taskId: t.task.id, subject, status: eligible ? { kind: "eligible" } : { kind: "excluded", exclusion: status }, labelDrift: false, attempts: eligible ? [{ provider, success, staleContent: false }] : [] });
    };
    // Controls, round 0: the correct-page window of one task is excluded, so that task leaves the core; another
    // task's correct-page answer has every field right but missed the deadline.
    const ctl = new Storage(results, ids.controls[0]);
    await ctl.init();
    for (const t of core) {
      await window({ storage: ctl, t, subject: "control:no-tool", provider: "none", success: false, status: "eligible" });
      await window({ storage: ctl, t, subject: "control:correct-page", provider: "oracle", success: t !== lateControl, status: t === noPage ? "page-lag" : "eligible" });
    }
    const allowed = core.filter((t) => t !== noPage).map((t) => t.task.id);
    await writeFile(join(frozen.paths.dir, "controls-verdict.json"), JSON.stringify({ final: { kind: "providers-may-run", round: 0, core: allowed }, coreFile: "core-tasks.json", coreSha256: createHash("sha256").update(coreBody).digest("hex") }));
    // The core run: one provider; one answer has every field right but missed the deadline.
    const run = new Storage(results, ids.core);
    await run.init();
    for (const t of core.filter((x) => x !== noPage)) await window({ storage: run, t, subject: "providers", provider: "firecrawl", success: t !== lateProvider, status: "eligible" });

    const deps: Deps = { repo, client: "test", pages: { render: async () => ({ kind: "unavailable", why: "offline" }), plainGet: async () => ({ kind: "unavailable", why: "offline" }) }, transport: async () => { throw new Error("offline"); }, model: {}, adapters: {}, clock: virtualClock() };
    const rows = v3RowsSchema.parse(await buildRows({ deps, campaign: "t3", phase: "core" }));
    assert.equal(rows.tasks.length, 47);
    const s = summarizeV3(rows);
    const fc = s.headline.find((h) => h.provider === "firecrawl");
    assert.deepEqual(fc && [fc.allFields.successes, fc.allFields.tasks], [46, 47], "the late answer is a failure in the headline");
    assert.equal(fc?.fieldAccuracy.rate, 1, "and every field of it still counts as right");
    const page = s.controls.find((c) => c.control === "correct-page");
    const noTool = s.controls.find((c) => c.control === "no-tool");
    assert.deepEqual(page && { admitted: page.admitted, valid: page.valid, excluded: page.excluded, missing: page.missing, successes: page.score.successes }, { admitted: 48, valid: 47, excluded: { "page-lag": 1 }, missing: 0, successes: 46 }, "the dropped task stays in the control's own denominator; the late control answer fails");
    assert.deepEqual(noTool && [noTool.admitted, noTool.valid, noTool.missing], [48, 48, 0]);
    assert.ok(s.controls.every((c) => "bothValid" in c && c.bothValid.tasks === 47), "the gates' both-valid subset is reported next to it");
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

test("a provider refused with HTTP 402 partway through the core is a billing stop: listed, never scored", { timeout: 180_000 }, async () => {
  const all = entities();
  const repo = await scratchRepo(all);
  const site = await fakeSite();
  const model = await scriptedModel({ reply: evidenceReply });
  try {
    await freeze({ repo, campaign: "t4" });
    serve(site, all, () => null);
    // Browserbase answers its first 10 calls, then its free quota is gone: every later call is HTTP 402.
    const PAID = 10;
    const good = fakeProvider({ id: "browserbase", markdown: answerFor(all) }).provider.adapter;
    const bbCalls: string[] = [];
    const browserbase: Adapter = {
      ...good,
      scrape: async (args, ctx) => {
        bbCalls.push(args.url);
        if (bbCalls.length <= PAID) return good.scrape ? good.scrape(args, ctx) : Promise.reject(new Error("fake has no scrape"));
        return { kind: "error", error: "http-4xx", message: "Payment Required", status: 402, providerStatus: 402, billingRefusal: true, ms: 1, billing: { usd: 0, basis: "list-price", credits: null } };
      },
    };
    const deps: Deps = {
      repo, client: "test", pages: site.pageAccess, transport: site.transport, model: { baseUrl: model.baseUrl, token: "not-secret", gate: new Gate(4, 1000) },
      adapters: { firecrawl: fakeProvider({ id: "firecrawl", markdown: answerFor(all) }).provider.adapter, browserbase },
      clock: virtualClock(), oracleIntervalMs: ZERO_INTERVALS,
      oracleRetryMs: 1, renderRetryMs: 1, only: ["firecrawl", "browserbase"],
    };
    const controls = await runControls({ deps, campaign: "t4" });
    assert.equal(controls.final.kind, "providers-may-run");
    await runCore({ deps, campaign: "t4" });

    const rows = v3RowsSchema.parse(await buildRows({ deps, campaign: "t4", phase: "core" }));
    const eligible = rows.tasks.filter((t) => t.window.kind === "eligible").length;
    assert.equal(eligible, 48);
    assert.equal(rows.phase, "core");
    const paidTasks = new Set(bbCalls.slice(0, PAID).map((url) => all.find((e) => e.pageUrl === url)).map((e) => e && rows.tasks.find((t) => t.taskId.endsWith(`/${e.id}`))?.taskId));
    assert.equal(rows.notRanked?.length, 1);
    const stop = rows.notRanked?.[0];
    assert.equal(stop?.provider, "browserbase");
    assert.equal(stop?.status, 402);
    assert.equal(bbCalls.length, PAID + 1, "the first refusal stops the provider for the rest of the run");
    assert.equal(stop?.refusedCalls, 1, "every refused call in calls.jsonl counts");
    assert.deepEqual(new Set(stop?.finishedTaskIds), paidTasks, "the tasks it finished are the ones its paid calls served");
    // Its attempts stay in the rows: 3 agent runs on each task it finished.
    assert.equal(rows.attempts.filter((a) => a.provider === "browserbase").length, PAID * 3);
    assert.deepEqual(rows.notRun?.map((n) => n.provider), ["spider", "scrapfly", "jina", "you", "exa", "tavily", "brightdata", "perplexity"], "the frozen v3.2 worksheet's not-run rows");

    const summary = summarizeV3(rows);
    assert.deepEqual(summary.providers, { complete: ["firecrawl"], incomplete: [] }, "the rest of the report is computed without it");
    assert.deepEqual(summary.headline.map((h) => [h.provider, h.allFields.successes]), [["firecrawl", 48]]);
    assert.ok(summary.labels.every((l) => l.providers.every((p) => p.provider === "firecrawl")));
    assert.equal(summary.phase, "core");
    assert.deepEqual(summary.notRanked.map((n) => [n.provider, n.finishedEligible, n.of]), [["browserbase", PAID, 48]]);

    const report = renderV3Report(summary);
    const section = report.slice(report.indexOf("## Not ranked"), report.indexOf("## Per-field accuracy"));
    assert.match(section, new RegExp(`\\| browserbase \\| incomplete \\| ran out of credits or quota mid-run: HTTP 402 from \\S+Z on; 1 refused call; finished ${PAID} of the 48 eligible tasks before the stop \\|`));
    assert.match(section, /\| you \| not run \| further calls not authorized since v2, and no v3 settings-matrix row \|/);
    assert.equal(report.replace(section, "").includes("browserbase"), false, "no other part of the report mentions it");
  } finally {
    await site.close();
    await model.close();
    await rm(repo, { recursive: true, force: true });
  }
});
