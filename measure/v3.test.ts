import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fixtureRows } from "./v3-fixture.ts";
import { renderV3Report } from "./v3-report.ts";
import { summarizeV3, v3RowsSchema, type V3Rows } from "./v3.ts";

type Task = V3Rows["tasks"][number];
const f = (pass: boolean, kind: "text" | "identifier" | "date" | "text-set" = "text") => ({ name: "x", kind, pass });
const three = (a: boolean, b = a, c = a) => [f(a), f(b, "identifier"), f(c, "date")] as const;
const allPass = (fs: readonly { readonly pass: boolean }[]) => fs.every((x) => x.pass);
const NO_FREEZE: V3Rows["freeze"] = { replacements: [], replacedFields: [] };
const NO_RAW: V3Rows["attempts"][number]["raw"] = { kind: "no-response", reason: "not part of this test" };
const task = (taskId: string, over: Partial<Task> = {}): Task => ({ taskId, source: "appstore", operator: "apple", platform: "appstore", label: "static", labelDrift: false, window: { kind: "eligible" }, ...over });

test("schema: rejects duplicate tasks, unknown tasks and duplicate attempts", () => {
  const base = { campaign: "t", tasks: [task("t1")], attempts: [], controlCore: ["t1"], controls: [], freeze: NO_FREEZE };
  assert.ok(v3RowsSchema.safeParse(base).success);
  assert.equal(v3RowsSchema.safeParse({ ...base, tasks: [task("t1"), task("t1")] }).success, false);
  assert.equal(v3RowsSchema.safeParse({ ...base, attempts: [{ taskId: "nope", provider: "a", success: allPass(three(true)), fields: three(true), staleContent: false, raw: NO_RAW }] }).success, false);
  const a = { taskId: "t1", provider: "a", success: allPass(three(true)), fields: three(true), staleContent: false, raw: NO_RAW };
  assert.equal(v3RowsSchema.safeParse({ ...base, attempts: [a, a] }).success, false);
  assert.equal(v3RowsSchema.safeParse({ ...base, attempts: [{ ...a, fields: three(true).slice(0, 2) }] }).success, false, "exactly 3 fields");
  assert.equal(v3RowsSchema.safeParse({ ...base, tasks: [task("t1", { window: { kind: "excluded", exclusion: "late" } as never })] }).success, false);
});

test("schema: not-ranked and not-run lists are optional, unique, and name known tasks; a not-run provider has no attempts", () => {
  const a = { taskId: "t1", provider: "a", success: true, fields: three(true), staleContent: false, raw: NO_RAW };
  const base = { campaign: "t", tasks: [task("t1"), task("t2")], attempts: [a], controlCore: [], controls: [], freeze: NO_FREEZE };
  const stop = { provider: "a", kind: "billing-stop", status: 402, firstRefusalAt: "2026-11-09T21:08:55.972Z", refusedCalls: 3, finishedTaskIds: ["t1"] };
  const spider = { provider: "spider", reason: "balance", balance: "1,133 credits", worstCasePerCall: null };
  assert.ok(v3RowsSchema.safeParse(base).success, "older rows files without the lists still parse");
  assert.ok(v3RowsSchema.safeParse({ ...base, phase: "core", notRanked: [stop], notRun: [spider] }).success);
  assert.equal(v3RowsSchema.safeParse({ ...base, phase: "controls" }).success, false);
  assert.equal(v3RowsSchema.safeParse({ ...base, notRanked: [stop, stop] }).success, false, "listed twice");
  assert.equal(v3RowsSchema.safeParse({ ...base, notRanked: [{ ...stop, finishedTaskIds: ["nope"] }] }).success, false, "unknown task");
  assert.equal(v3RowsSchema.safeParse({ ...base, notRanked: [{ ...stop, finishedTaskIds: ["t2"] }] }).success, false, "finished without an attempt");
  assert.equal(v3RowsSchema.safeParse({ ...base, notRanked: [{ ...stop, refusedCalls: 0 }] }).success, false);
  assert.equal(v3RowsSchema.safeParse({ ...base, notRanked: [{ ...stop, status: 418 }] }).success, false);
  assert.ok(v3RowsSchema.safeParse({ ...base, notRanked: [{ ...stop, status: 429 }] }).success, "a quota refusal (429 naming credits or quota) is a billing stop too");
  assert.equal(v3RowsSchema.safeParse({ ...base, notRanked: [{ ...stop, firstRefusalAt: "yesterday" }] }).success, false);
  assert.equal(v3RowsSchema.safeParse({ ...base, notRun: [spider, spider] }).success, false, "listed twice");
  assert.equal(v3RowsSchema.safeParse({ ...base, notRun: [{ ...spider, provider: "a" }] }).success, false, "a not-run provider with attempts");
});

test("summary: a not-ranked provider's attempts leave every score, and phase and not-run pass through", () => {
  const rows = v3RowsSchema.parse({
    campaign: "t",
    phase: "core",
    tasks: [task("t1"), task("t2"), task("t3", { window: { kind: "excluded", exclusion: "page-lag" } })],
    attempts: ["t1", "t2", "t3"].flatMap((id) => [
      { taskId: id, provider: "a", success: true, fields: three(true), staleContent: false, raw: NO_RAW },
      { taskId: id, provider: "stopped", success: id === "t1", fields: three(id === "t1"), staleContent: id === "t2", raw: NO_RAW },
    ]),
    controlCore: [],
    controls: [],
    freeze: NO_FREEZE,
    notRanked: [{ provider: "stopped", kind: "billing-stop", status: 402, firstRefusalAt: "2026-11-09T21:08:55.972Z", refusedCalls: 4, finishedTaskIds: ["t1", "t3"] }],
    notRun: [{ provider: "spider", reason: "balance", balance: null, worstCasePerCall: null }],
  });
  const s = summarizeV3(rows);
  assert.deepEqual(s.providers, { complete: ["a"], incomplete: [] });
  assert.deepEqual(s.headline.map((h) => h.provider), ["a"]);
  assert.deepEqual(s.exclusions.staleContent.byProvider, {}, "its stale attempts are not counted either");
  assert.equal(s.phase, "core");
  assert.deepEqual(s.notRun, [{ provider: "spider", reason: "balance", balance: null, worstCasePerCall: null }]);
  assert.deepEqual(s.notRanked.map((n) => [n.finishedEligible, n.of]), [[1, 2]], "finished tasks count over the eligible core");
  const report = renderV3Report(s);
  assert.match(report, /## Not ranked[\s\S]*\| stopped \| incomplete \| ran out of credits or quota mid-run: HTTP 402 from 2026-11-09T21:08:55Z on; 4 refused calls; finished 1 of the 2 eligible tasks before the stop \|\n\| spider \| not run \| balance \|\n\n## Per-field accuracy/);
  // Without either list, the summary says so and the report has no such section.
  const plain = summarizeV3(v3RowsSchema.parse({ ...rows, phase: undefined, notRanked: undefined, notRun: undefined }));
  assert.deepEqual([plain.phase, plain.notRun, plain.notRanked], [null, null, []]);
  assert.equal(renderV3Report(plain).includes("## Not ranked"), false);
});

test("headline and per-field accuracy count only eligible tasks; label drift stays in the headline", () => {
  const rows: V3Rows = {
    campaign: "t",
    freeze: NO_FREEZE,
    tasks: [task("t1"), task("t2", { labelDrift: true }), task("t3", { window: { kind: "excluded", exclusion: "page-lag" } })],
    attempts: [
      { taskId: "t1", provider: "a", success: allPass(three(true)), fields: three(true), staleContent: false, raw: NO_RAW },
      { taskId: "t2", provider: "a", success: allPass(three(true, true, false)), fields: three(true, true, false), staleContent: true, raw: NO_RAW },
      { taskId: "t3", provider: "a", success: allPass(three(true)), fields: three(true), staleContent: false, raw: NO_RAW },
      { taskId: "t1", provider: "b", success: allPass(three(false)), fields: three(false), staleContent: false, raw: NO_RAW },
    ],
    controlCore: [],
    controls: [],
  };
  const s = summarizeV3(rows);
  assert.deepEqual(s.providers, { complete: ["a"], incomplete: [{ provider: "b", ran: 1, of: 2 }] });
  const a = s.headline[0];
  assert.ok(a);
  assert.deepEqual([a.allFields.successes, a.allFields.tasks], [1, 2]);
  assert.ok(Math.abs((a.fieldAccuracy.rate ?? 0) - 5 / 6) < 1e-12);
  assert.deepEqual(a.byKind.date, { successes: 1, tasks: 2, rate: 0.5 });
  assert.equal(a.staleContent, 1);
  assert.equal(s.gate85.eligibleShare, 2 / 3);
  assert.equal(s.gate85.pass, false);
  assert.equal(s.labels.find((l) => l.label === "static")?.view.tasks, 1, "label drift leaves label inference");
  assert.equal(s.exclusions.windows.find((e) => e.category === "page-lag")?.total, 1);
  assert.deepEqual(s.exclusions.staleContent.byProvider, { a: 1 });
});

test("a gap that rests on Shopify stores is resolved under operator clusters only", () => {
  const stores = Array.from({ length: 10 }, (_, i) => task(`s${i}`, { source: "shopify", operator: `store${i}.com`, platform: "shopify" }));
  const others = [...Array.from({ length: 5 }, (_, i) => task(`a${i}`)), ...Array.from({ length: 5 }, (_, i) => task(`st${i}`, { source: "steam", operator: "valve", platform: "steam" }))];
  const tasks = [...stores, ...others];
  const rows: V3Rows = {
    campaign: "t",
    freeze: NO_FREEZE,
    tasks,
    attempts: tasks.flatMap((t) => [
      { taskId: t.taskId, provider: "a", success: allPass(three(true)), fields: three(true), staleContent: false, raw: NO_RAW },
      { taskId: t.taskId, provider: "b", success: allPass(three(t.source !== "shopify")), fields: three(t.source !== "shopify"), staleContent: false, raw: NO_RAW },
    ]),
    controlCore: [],
    controls: [],
  };
  const s = summarizeV3(rows);
  assert.equal(s.leader, "a");
  const [gap] = s.gaps;
  assert.equal(gap?.verdict, "resolved under operator clusters only");
  assert.equal(s.eligible.operatorClusters, 12);
  assert.equal(s.eligible.platformClusters, 3);
  const report = renderV3Report(s);
  assert.match(report, /rests mainly on Shopify stores and Mastodon servers: b\./);
  assert.match(report, /\| b \| below \(exploratory\) \|/);

  // The same tasks form a passing static label, so the label gets the same platform sensitivity as the headline.
  const label = s.labels.find((l) => l.label === "static");
  assert.ok(label?.view.passes);
  assert.equal(label.gaps[0]?.verdict, "resolved under operator clusters only");
  assert.ok(label.spread.operatorCi[0] !== null && label.spread.platformCi[0] !== null, "spread bootstrapped under both clusterings");
  assert.ok((label.spread.platformCi[1] ?? 0) - (label.spread.platformCi[0] ?? 0) > (label.spread.operatorCi[1] ?? 0) - (label.spread.operatorCi[0] ?? 0), "3 platform clusters give a wider spread interval than 12 operator clusters");
  const section = report.slice(report.indexOf("### static"));
  assert.match(section, /Gap to label leader, operator clusters \| Gap to label leader, platform clusters \|/);
  assert.match(section, /\| b \| below \(exploratory\) \| [^\n]*\| -50 \(-\d+ to -\d+\), exploratory \| -50 \(-?\d+ to -?\d+\), exploratory, unresolved difference \|/);
  assert.match(section, /rests mainly on Shopify stores and Mastodon servers: b\./);
  assert.match(section, /Spread: 50 points \(operator clusters \d+ to \d+; platform clusters \d+ to \d+\), exploratory\./);
  assert.match(report, /\| Fields right \| Fields in response \| 95% interval, operator clusters \| 95% interval, platform clusters \|/);
});

test("labels that fail the rule get counts only: no intervals, no gaps, a descriptive spread", () => {
  const tasks = [task("n1", { source: "npm", operator: "npm", platform: "npm", label: "protected" }), task("n2", { source: "npm", operator: "npm", platform: "npm", label: "protected" })];
  const rows: V3Rows = {
    campaign: "t",
    freeze: NO_FREEZE,
    tasks,
    attempts: tasks.flatMap((t, i) => [
      { taskId: t.taskId, provider: "a", success: allPass(three(i === 0)), fields: three(i === 0), staleContent: false, raw: NO_RAW },
      { taskId: t.taskId, provider: "b", success: allPass(three(true)), fields: three(true), staleContent: false, raw: NO_RAW },
    ]),
    controlCore: [],
    controls: [],
  };
  const s = summarizeV3(rows);
  const protectedLabel = s.labels.find((l) => l.label === "protected");
  assert.ok(protectedLabel);
  assert.equal(protectedLabel.inference, "counts-only");
  assert.deepEqual(protectedLabel.gaps, []);
  assert.deepEqual(protectedLabel.spread, { value: 0.5, operatorCi: [null, null], platformCi: [null, null] });
  assert.ok(protectedLabel.providers.every((p) => p.operatorCi[0] === null && p.platformCi[0] === null));
  assert.deepEqual(protectedLabel.providers.map((p) => p.provider), ["a", "b"], "alphabetical even though b scores higher");
  assert.match(renderV3Report(s), /### protected, counts only[\s\S]*alphabetically, not ranked\.\n\n\| Provider \| Score \|\n\|---\|---\|\n\| a \| 1\/2 50% \|\n\| b \| 2\/2 100% \|/);
});

test("controls: denominators, excluded windows and the eligible-subset rescore", () => {
  const tasks = [task("t1"), task("t2"), task("t3", { window: { kind: "excluded", exclusion: "unstable" } })];
  const rows: V3Rows = {
    campaign: "t",
    freeze: NO_FREEZE,
    tasks,
    attempts: [],
    controlCore: tasks.map((t) => t.taskId),
    controls: [
      { control: "correct-page", taskId: "t1", window: { kind: "graded", success: allPass(three(true)), fields: three(true) } },
      { control: "correct-page", taskId: "t2", window: { kind: "excluded", exclusion: "reference-unavailable" } },
      { control: "correct-page", taskId: "t3", window: { kind: "graded", success: allPass(three(true)), fields: three(true) } },
      { control: "no-tool", taskId: "t1", window: { kind: "graded", success: allPass(three(false)), fields: three(false) } },
    ],
  };
  const [noTool, page] = summarizeV3(rows).controls;
  assert.deepEqual(page && { admitted: page.admitted, valid: page.valid, excluded: page.excluded, missing: page.missing, score: page.score.rate, onEligible: page.onEligible }, {
    admitted: 3, valid: 2, excluded: { "reference-unavailable": 1 }, missing: 0, score: 1, onEligible: { successes: 1, tasks: 1, rate: 1 },
  });
  assert.equal(page?.gate.meets, true);
  assert.equal(page?.gate.everyTaskValid, false);
  assert.deepEqual(noTool && [noTool.valid, noTool.missing, noTool.gate.meets], [1, 2, true]);
});

test("the headline counts the attempt's own success; field accuracy counts the field verdicts; controls the same", () => {
  const tasks = [task("t1"), task("t2")];
  const rows: V3Rows = {
    campaign: "t",
    freeze: NO_FREEZE,
    tasks,
    attempts: [
      // Every field right, but the answer came after the deadline: the attempt failed.
      { taskId: "t1", provider: "a", success: false, fields: three(true), staleContent: false, raw: NO_RAW },
      { taskId: "t2", provider: "a", success: true, fields: three(true), staleContent: false, raw: NO_RAW },
    ],
    // t3 was admitted to the controls and dropped for lacking a valid correct-page result.
    controlCore: ["t1", "t2", "t3"],
    controls: [
      { control: "correct-page", taskId: "t1", window: { kind: "graded", success: false, fields: three(true) } },
      { control: "correct-page", taskId: "t2", window: { kind: "graded", success: true, fields: three(true) } },
      { control: "correct-page", taskId: "t3", window: { kind: "excluded", exclusion: "page-lag" } },
      { control: "no-tool", taskId: "t1", window: { kind: "graded", success: false, fields: three(false) } },
      { control: "no-tool", taskId: "t2", window: { kind: "graded", success: false, fields: three(false) } },
      { control: "no-tool", taskId: "t3", window: { kind: "graded", success: true, fields: three(true) } },
    ],
  };
  const s = summarizeV3(v3RowsSchema.parse(rows));
  const a = s.headline[0];
  assert.deepEqual(a && [a.allFields.successes, a.allFields.tasks, a.fieldAccuracy.rate], [1, 2, 1]);
  const [noTool, page] = s.controls;
  assert.deepEqual(page && { admitted: page.admitted, valid: page.valid, excluded: page.excluded, score: page.score.successes, bothValid: page.bothValid }, { admitted: 3, valid: 2, excluded: { "page-lag": 1 }, score: 1, bothValid: { successes: 1, tasks: 2, rate: 0.5 } });
  assert.deepEqual(noTool && { admitted: noTool.admitted, valid: noTool.valid, score: noTool.score.successes, bothValid: noTool.bothValid.successes, meets: noTool.gate.meets }, { admitted: 3, valid: 3, score: 1, bothValid: 0, meets: true }, "the gate uses the both-valid subset, where t3's no-tool success is not counted");
  // A control row for a task outside the control core is rejected.
  assert.equal(v3RowsSchema.safeParse({ ...rows, controlCore: ["t1", "t2"] }).success, false);
});

test("fixture report: exploratory on every tier and gap, unresolved difference when an interval crosses zero", () => {
  const report = renderV3Report(summarizeV3(v3RowsSchema.parse(fixtureRows())));
  const rows = report.split("\n").filter((l) => /^\| (alpha|beta|gamma|delta) \|/.test(l));
  assert.ok(rows.length > 0);
  for (const row of rows.filter((r) => /\| (top|below) /.test(r))) assert.match(row, /\((exploratory)\)/, row);
  for (const cell of report.match(/[-+]?\d+ \(-?\d+ to -?\d+\), exploratory[^|]*/g) ?? []) {
    const m = /\((-?\d+) to (-?\d+)\)/.exec(cell);
    const crosses = m !== null && Number(m[1]) <= 0 && Number(m[2]) >= 0;
    assert.equal(cell.includes("unresolved difference"), crosses, cell);
  }
  assert.match(report, /### protected, counts only/);
  assert.match(report, /confounded by source/);
});

test("fixture report matches the committed sample byte for byte", async () => {
  const report = renderV3Report(summarizeV3(v3RowsSchema.parse(fixtureRows())));
  assert.equal(report, await readFile(new URL("./v3-fixture-REPORT.md", import.meta.url), "utf8"));
});

test("answer in response: per provider, from each attempt's first-call raw check, shown in the report", () => {
  const tasks = [task("t1"), task("t2"), task("t3"), task("t4"), task("t5", { window: { kind: "excluded", exclusion: "page-lag" } })];
  const fs = (a: boolean, b: boolean, c: boolean) => [{ name: "p", kind: "text" as const, pass: a }, { name: "q", kind: "identifier" as const, pass: b }, { name: "r", kind: "date" as const, pass: c }] as const;
  const held = (a: boolean, b: boolean, c: boolean, applicability: "graded" | "n/a" = "graded"): V3Rows["attempts"][number]["raw"] => ({ kind: "graded", applicability, fields: [{ name: "p", pass: a }, { name: "q", pass: b }, { name: "r", pass: c }] });
  const rows: V3Rows = {
    campaign: "t",
    tasks,
    attempts: [
      // Held every value but answered one field wrong; held two of three; no response; n/a (left out of all-3); excluded task.
      { taskId: "t1", provider: "a", success: false, fields: fs(true, false, true), staleContent: false, raw: held(true, true, true) },
      { taskId: "t2", provider: "a", success: false, fields: fs(true, true, false), staleContent: false, raw: held(true, true, false) },
      { taskId: "t3", provider: "a", success: false, fields: fs(true, false, false), staleContent: false, raw: { kind: "no-response", reason: "the first call returned no scrape" } },
      { taskId: "t4", provider: "a", success: true, fields: fs(true, true, true), staleContent: false, raw: held(true, true, false, "n/a") },
      { taskId: "t5", provider: "a", success: true, fields: fs(true, true, true), staleContent: false, raw: held(true, true, true) },
    ],
    controlCore: [],
    controls: [],
    freeze: NO_FREEZE,
  };
  const s = summarizeV3(v3RowsSchema.parse(rows));
  const a = s.headline.find((h) => h.provider === "a");
  assert.deepEqual(a?.inResponse.allFields, { successes: 1, tasks: 3, rate: 1 / 3 });
  assert.deepEqual(a?.inResponse.fields, { successes: 7, tasks: 12, rate: 7 / 12 });
  const report = renderV3Report(s);
  assert.match(report, /\| Provider \| Tier \| All 3 fields \| Answer in response \|/);
  assert.match(report, /\| a \| top \(exploratory\) \| 1\/4 25% \| 1\/3 33% \|/);
  assert.match(report, /\| a \| 67% \| 7\/12 58% \|/);
  assert.equal(v3RowsSchema.safeParse({ ...rows, attempts: rows.attempts.map(({ raw: _raw, ...rest }) => rest) }).success, false, "every attempt carries its raw check");
});
