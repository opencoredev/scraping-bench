// `node --experimental-strip-types src/v3/gradability.ts`: runs the gradability gate over every admitted core and dev
// key in results/campaign-v3/candidates.jsonl and writes results/campaign-v3/gradability.json. No network.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { z } from "zod";
import { CASE_RULES, gateField, type FieldGate } from "./grading.ts";
import { keyFieldSchema } from "./freeze.ts";
import { POOL_SOURCES } from "./pool.ts";

const DIR = new URL("../../results/campaign-v3/", import.meta.url).pathname;
const admittedRow = z.object({
  source: z.enum(POOL_SOURCES),
  id: z.string(),
  status: z.literal("admitted"),
  group: z.enum(["core", "dev"]),
  outcome: z.object({ result: z.object({ kind: z.literal("admitted"), fields: z.array(keyFieldSchema).length(3) }) }),
});

type Counts = { fields: number; passed: number; failed: number };
const tally = (gates: readonly FieldGate[]): Counts => ({ fields: gates.length, passed: gates.filter((g) => g.pass).length, failed: gates.filter((g) => !g.pass).length });

async function main() {
  const body = await readFile(`${DIR}candidates.jsonl`, "utf8");
  const rows = body
    .split("\n")
    .filter(Boolean)
    .map((line): unknown => JSON.parse(line))
    .flatMap((raw) => {
      const status = z.object({ status: z.string() }).parse(raw).status;
      return status === "admitted" ? [admittedRow.parse(raw)] : [];
    });
  const tasks = rows.map((r) => ({ source: r.source, id: r.id, group: r.group, fields: r.outcome.result.fields.map((f) => ({ key: f, gate: gateField(r.source, f) })) }));
  const all = tasks.flatMap((t) => t.fields.map((f) => ({ source: t.source, id: t.id, group: t.group, ...f })));
  const bySourceField = new Map<string, typeof all>();
  for (const x of all) bySourceField.set(`${x.source}/${x.gate.name}`, [...(bySourceField.get(`${x.source}/${x.gate.name}`) ?? []), x]);

  const out = {
    generatedBy: "src/v3/gradability.ts",
    code: {
      commit: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
      gradingDirty: execFileSync("git", ["status", "--porcelain", "--", "src/core", "src/grade", "src/raw", "src/v3"], { encoding: "utf8" }).trim() !== "",
    },
    input: { path: "results/campaign-v3/candidates.jsonl", sha256: createHash("sha256").update(body).digest("hex"), admitted: rows.length },
    rule: "Each admitted key field must pass its grader on the key value and on every preregistered variant, must not be vacuous after normalization, must fail one deliberately wrong value (and, for a set, one with an extra item), and, for identifiers, must fail every punctuation collision of the key (each . - _ swapped or dropped, and a trailing digit added). Raw presence (v3 rules) must find the value in each display form and must not find it in the wrong value. A failing field is reported here and dropped like any other screening failure; it is never silently kept.",
    caseRules: CASE_RULES,
    totals: {
      all: tally(all.map((x) => x.gate)),
      core: tally(all.filter((x) => x.group === "core").map((x) => x.gate)),
      dev: tally(all.filter((x) => x.group === "dev").map((x) => x.gate)),
      checks: all.reduce((n, x) => n + x.gate.checks.length, 0),
      collisionsChecked: all.reduce((n, x) => n + x.gate.checks.filter((c) => c.check === "collision").length, 0),
      tasks: { all: tasks.length, everyFieldGradable: tasks.filter((t) => t.fields.every((f) => f.gate.pass)).length },
    },
    failures: all
      .filter((x) => !x.gate.pass)
      .map((x) => ({ source: x.source, id: x.id, group: x.group, field: x.gate.name, kind: x.gate.kind, failedChecks: x.gate.checks.filter((c) => c.passed !== c.mustPass) })),
    bySourceField: Object.fromEntries(
      [...bySourceField].map(([key, xs]) => [
        key,
        {
          kind: xs[0]?.gate.kind ?? null,
          caseRule: xs[0]?.gate.caseRule ?? null,
          ...tally(xs.map((x) => x.gate)),
          collisionsChecked: xs.reduce((n, x) => n + x.gate.checks.filter((c) => c.check === "collision").length, 0),
          keysWithoutSeparators: xs[0]?.key.kind === "identifier" ? xs.filter((x) => x.key.kind === "identifier" && !/[._-]/u.test(x.key.value)).length : null,
          formsNotAccepted: xs.flatMap((x) => x.gate.formsNotAccepted.map((form) => ({ id: x.id, form }))),
        },
      ]),
    ),
    fields: all.map((x) => ({ source: x.source, id: x.id, group: x.group, field: x.gate.name, kind: x.gate.kind, checks: x.gate.checks.length, pass: x.gate.pass })),
  };
  await writeFile(`${DIR}gradability.json`, `${JSON.stringify(out, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify({ totals: out.totals, failures: out.failures.length }, null, 2)}\n`);
}

await main();
