// `node --experimental-strip-types measure/efficiency-cli.ts [--check]`: builds site/src/data/scrape-efficiency.json
// (per-provider summary, which the site imports) and scrape-efficiency-pages.json (one record per provider and task)
// from the stored v2 scrape responses and the SCB-8 measure build that added String. Offline: fetch is disabled.
// Every input is checked against the hash the measure build recorded, every stored response against its call's
// responseHash, and every rendered size and noise ratio against the published row, so the numbers here describe
// exactly the responses the published scores came from. `--check` compares instead of writing.
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";
import { outcomeSchema, taskSchema } from "../src/core/schema.ts";
import type { Task } from "../src/core/types.ts";
import { ANSWER_MODEL, MODEL_PRICING } from "../src/model/index.ts";
import { reference } from "./coverage.ts";
import { RESULTS_ROOT } from "./inputs.ts";
import { renderOutcome } from "./render.ts";
import { buildEfficiency, charCount, utf8Bytes, type PageInput, type ProviderInput, type QualityInput } from "./efficiency.ts";

const { values } = parseArgs({
  options: {
    "results-root": { type: "string", default: RESULTS_ROOT },
    "measure-root": { type: "string" },
    "string-root": { type: "string", default: "/home/leo/web-bench-wt/v2-string/results" },
    "input-usd-per-mtok": { type: "string" },
    out: { type: "string", default: new URL("../site/src/data/scrape-efficiency.json", import.meta.url).pathname },
    "pages-out": { type: "string", default: new URL("../site/src/data/scrape-efficiency-pages.json", import.meta.url).pathname },
    check: { type: "boolean", default: false },
  },
});
const resultsRoot = values["results-root"];
const measureRoot = values["measure-root"] ?? join(resultsRoot, "measure-v2-string");
const stringRoot = values["string-root"];
const inputUsd = values["input-usd-per-mtok"] === undefined ? MODEL_PRICING[ANSWER_MODEL].input : z.coerce.number().positive().parse(values["input-usd-per-mtok"]);

// String's runs as scripts/v2-string-measure-root.mjs added them, in its order. Only scrape is read here; the other two
// are needed to reproduce the build's selected-runs.json hash.
const STRING_RUNS = { "full/scrape/string": "wb-v2-full-scrape-string-v1", "full/search/string": "wb-v2-core-search-string-v1", "full/map/string": "wb-v2-full-map-string-v1" };

globalThis.fetch = async () => {
  throw new Error("efficiency-cli is offline");
};
const log = (s: string) => process.stderr.write(`${s}\n`);
const sha256 = (body: Buffer | string) => createHash("sha256").update(body).digest("hex");
const lines = (text: string): unknown[] => text.split("\n").filter(Boolean).map((l) => JSON.parse(l));

const summarySchema = z.object({
  sourceHashes: z.record(z.string(), z.string()),
  tracks: z.array(
    z.object({
      track: z.string(),
      coreTasks: z.number(),
      providers: z.array(z.object({ provider: z.string(), coverage: z.object({ pages: z.number(), mean: z.number().nullable() }).nullable(), medianNoise: z.number().nullable(), medianBytes: z.number().nullable() })),
    }),
  ),
});
const siteSchema = z.object({ tracks: z.array(z.object({ id: z.string(), providers: z.array(z.object({ id: z.string(), label: z.string(), cohort: z.string() })) })) });
const rowSchema = z.object({
  track: z.string(),
  provider: z.string(),
  taskId: z.string(),
  site: z.string(),
  family: z.string(),
  core: z.boolean(),
  retrieval: z.boolean().nullable(),
  firstCallOk: z.boolean(),
  bytes: z.number(),
  coverage: z.number().nullable(),
  noise: z.number().nullable(),
  agent: z.object({ success: z.boolean(), inputTokens: z.number(), outputTokens: z.number() }),
});
const callSchema = z.object({ kind: z.string(), mode: z.string().optional(), taskId: z.string().optional() }).passthrough();
const providerCallSchema = z.object({ kind: z.literal("provider"), mode: z.literal("agent"), taskId: z.string(), provider: z.string(), status: z.union([z.number(), z.string()]), ms: z.number(), responseHash: z.string(), privatePath: z.string() });

/** Reads a file and checks it against the hash the measure build recorded for it. */
async function verified(root: string, rel: string, hashes: Readonly<Record<string, string>>): Promise<Buffer> {
  const body = await readFile(join(root, rel));
  const expected = hashes[rel];
  if (!expected) throw new Error(`The measure build recorded no hash for ${rel}`);
  if (sha256(body) !== expected) throw new Error(`Hash mismatch: ${rel}`);
  return body;
}

async function main() {
  const inputs: Record<string, string> = {};
  const read = async (rel: string) => {
    const body = await readFile(join(measureRoot, rel));
    inputs[`measure-v2-string/${rel}`] = sha256(body);
    return body.toString();
  };
  const summary = summarySchema.parse(JSON.parse(await read("summary.json")));
  const site = siteSchema.parse(JSON.parse(await read("site-results.json")));
  const rows = lines(await read("rows.jsonl")).flatMap((r) => {
    const row = z.object({ track: z.string(), core: z.boolean() }).passthrough().parse(r);
    return row.track === "scrape" && row.core ? [rowSchema.parse(r)] : [];
  });
  const hashes = summary.sourceHashes;

  // The run selection the measure build used: the frozen file plus String's runs.
  const frozenSelected = z.record(z.string(), z.string()).parse(JSON.parse((await readFile(join(resultsRoot, "campaign-v2/selected-runs.json"))).toString()));
  const selected: Record<string, string> = { ...frozenSelected, ...STRING_RUNS };
  if (sha256(`${JSON.stringify(selected, null, 2)}\n`) !== hashes["campaign-v2/selected-runs.json"]) throw new Error("Selected runs differ from the measure build's");
  inputs["campaign-v2/selected-runs.json"] = sha256(`${JSON.stringify(selected, null, 2)}\n`);

  const tasks = new Map(
    z
      .array(taskSchema)
      .parse(JSON.parse((await verified(resultsRoot, "wb-v2-corrected/tasks/scrape.json", hashes)).toString()))
      .map((t): [string, Task] => [t.id, t]),
  );
  inputs["wb-v2-corrected/tasks/scrape.json"] = hashes["wb-v2-corrected/tasks/scrape.json"] ?? "";

  const scrape = summary.tracks.find((t) => t.track === "scrape");
  const labels = site.tracks.find((t) => t.id === "scrape")?.providers ?? [];
  if (!scrape) throw new Error("No scrape track in summary.json");
  const refDir = join(resultsRoot, "raw-private", "measure-v2", "reference");

  const providers: ProviderInput[] = [];
  for (const published of scrape.providers) {
    const id = published.provider;
    const runId = selected[`full/scrape/${id}`];
    const label = labels.find((l) => l.id === id);
    if (!runId || !label) throw new Error(`No run or label for ${id}`);
    const root = id === "string" ? stringRoot : resultsRoot;
    const callsRel = `${runId}/calls.jsonl`;
    const events = lines((await verified(root, callsRel, hashes)).toString()).map((e) => callSchema.parse(e));
    inputs[callsRel] = hashes[callsRel] ?? "";
    // The first call is the first agent `provider` event for the task in file order; provider-reuse events don't count.
    const firstCalls = new Map<string, z.infer<typeof providerCallSchema>>();
    for (const e of events) {
      if (e.kind !== "provider" || e.mode !== "agent") continue;
      const call = providerCallSchema.parse(e);
      if (call.provider !== id) throw new Error(`${runId} holds a call for ${call.provider}`);
      if (!firstCalls.has(call.taskId)) firstCalls.set(call.taskId, call);
    }

    const pages: PageInput[] = [];
    for (const row of rows.filter((r) => r.provider === id)) {
      const call = firstCalls.get(row.taskId);
      const task = tasks.get(row.taskId);
      if (!call || !task || task.input.track !== "scrape") throw new Error(`No first call or task for ${id} ${row.taskId}`);
      if (!call.privatePath.startsWith(`raw-private/${runId}/`) || call.privatePath.includes("..")) throw new Error(`Invalid private path ${call.privatePath}`);
      const body = await readFile(join(root, call.privatePath));
      if (sha256(body) !== call.responseHash) throw new Error(`Stored response hash mismatch: ${id} ${row.taskId}`);
      const outcome = outcomeSchema.parse(JSON.parse(body.toString()));
      const renderedBytes = utf8Bytes(renderOutcome(outcome));
      if (renderedBytes !== row.bytes) throw new Error(`Rendered bytes differ from the published row: ${id} ${row.taskId}`);
      if ((outcome.kind === "ok") !== row.firstCallOk) throw new Error(`First-call outcome differs from the published row: ${id} ${row.taskId}`);

      let firstCall: PageInput["firstCall"];
      if (outcome.kind === "ok") {
        if (outcome.data.track !== "scrape") throw new Error(`Not a scrape response: ${id} ${row.taskId}`);
        firstCall = { kind: "ok", latencyMs: call.ms, markdownChars: charCount(outcome.data.markdown), markdownBytes: utf8Bytes(outcome.data.markdown), renderedBytes };
      } else {
        firstCall = { kind: "error", latencyMs: call.ms, errorClass: outcome.error, httpStatus: outcome.status, renderedBytes };
      }

      let quality: QualityInput;
      if (task.source.kind === "fixture") quality = { kind: "excluded", reason: "fixture-page" };
      else if (row.noise === null) quality = { kind: "excluded", reason: "reference-changed" };
      else if (row.coverage === null) quality = { kind: "excluded", reason: "no-probe-sentences" };
      else {
        const ref = await reference({ url: task.input.url, dir: refDir, fetchMissing: false });
        if (!ref || ref.status !== 200 || !ref.text) throw new Error(`No usable reference for measured page ${row.taskId}`);
        const referenceBytes = utf8Bytes(ref.text);
        // The published noise ratio is rendered bytes over reference bytes; reproducing it proves the same reference.
        if (Math.abs(row.noise - renderedBytes / referenceBytes) > 1e-9) throw new Error(`Noise ratio differs from the published row: ${id} ${row.taskId}`);
        quality = { kind: "measured", coverage: row.coverage, noiseRatio: row.noise, referenceChars: charCount(ref.text), referenceBytes };
      }
      pages.push({
        taskId: row.taskId,
        url: task.input.url,
        site: row.site,
        family: row.family,
        firstCall,
        quality,
        agentSuccess: row.agent.success,
        retrievalPass: row.retrieval,
        replayInputTokens: row.agent.inputTokens,
        replayOutputTokens: row.agent.outputTokens,
      });
    }
    if (pages.length !== scrape.coreTasks) throw new Error(`${id}: ${pages.length} core rows, expected ${scrape.coreTasks}`);
    providers.push({
      id,
      label: label.label,
      cohort: label.cohort,
      runId,
      pages,
      published: { coverageMean: published.coverage?.mean ?? null, coveragePages: published.coverage?.pages ?? 0, medianNoise: published.medianNoise, medianBytes: published.medianBytes },
    });
  }

  const { summary: data, pages } = buildEfficiency({
    providers,
    price: { model: ANSWER_MODEL, inputUsdPerMillionTokens: inputUsd, basis: MODEL_PRICING[ANSWER_MODEL].basis },
    inputs: Object.fromEntries(Object.entries(inputs).sort(([a], [b]) => a.localeCompare(b))),
  });
  // Published per-provider coverage must come out the same from the per-page values.
  for (const p of data.providers)
    if (p.published.coverageMean === null || Math.abs(p.quality.coverageMean - p.published.coverageMean) > 1e-12 || p.quality.pages !== p.published.coveragePages)
      throw new Error(`Coverage differs from the published summary: ${p.id}`);

  const files = [
    { path: values.out, text: `${JSON.stringify(data, null, 2)}\n` },
    { path: values["pages-out"], text: `${JSON.stringify(pages, null, 2)}\n` },
  ];
  for (const { path, text } of files) if (/\/home\/|raw-private|privatePath|"markdown"|nativeErrorBody/.test(text)) throw new Error(`Private path or response text in ${path}`);
  if (values.check) {
    for (const { path, text } of files) {
      const current = await readFile(path, "utf8").catch(() => "");
      log(`${path} is ${current === text ? "current" : "out of date"}`);
      if (current !== text) process.exitCode = 1;
    }
    return;
  }
  for (const { path, text } of files) {
    await writeFile(path, text);
    log(`wrote ${path}: sha256 ${sha256(text)}`);
  }
  log(`${data.providers.length} providers, ${pages.pages.length} page records`);
}

await main();
