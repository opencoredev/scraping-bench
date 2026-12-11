// v3 phase 1a: screen the first N candidates of each source and project whether a hard label can support rankings.
// No provider calls. Usage: node --experimental-strip-types src/v3/feasibility.ts --out results/campaign-v3/feasibility.json
import { readFile, writeFile } from "node:fs/promises";
import { z } from "zod";
import { parseArgs } from "node:util";
import type { Browser } from "playwright-core";
import { launchBrowser } from "./browse.ts";
import { checkAdmitted, checkOperators } from "./evidence.ts";
import type { Label } from "./match.ts";
import { describeOutcome, screenCandidate, type Row } from "./screening.ts";
import {
  discoverAppStore, discoverBluesky, discoverCrates, discoverGitHub, discoverHn, discoverHuggingFace,
  discoverMastodon, discoverNpm, discoverShopify, discoverStackExchange, discoverSteam,
  type Candidate, type Discovery, type SourceId,
} from "./sources.ts";

const { values: args } = parseArgs({
  options: {
    out: { type: "string", default: "results/campaign-v3/feasibility.json" },
    seed: { type: "string", default: "v3-feasibility-20261109" },
    "per-source": { type: "string", default: "5" },
    "tranco-id": { type: "string", default: "8P8NV" },
    "shopify-max-domains": { type: "string", default: "3000" },
    only: { type: "string" },
    // Recompute the projection of an existing report under the current caps, without any network request.
    reproject: { type: "string" },
  },
});
const seed = args.seed;
const perSource = Number(args["per-source"]);

/**
 * Planned core cap per source (plan: Size and allocation). Sources where every task has its own operator (Shopify
 * stores, Mastodon servers) get larger caps than single-operator sources.
 */
const CORE_CAP: Record<SourceId, number> = {
  shopify: 20, mastodon: 16, appstore: 8, stackexchange: 8, npm: 8, steam: 8, github: 8, hn: 8, crates: 8, bluesky: 8, huggingface: 8,
};
/** Sources whose every task has its own operator. */
const OPERATOR_PER_TASK = new Set<SourceId>(["shopify", "mastodon"]);

async function screenSource(browser: Browser, source: SourceId, discovery: Discovery): Promise<Row[]> {
  const rows: Row[] = [];
  let screened = 0;
  for (const entry of discovery.ordered.slice(0, perSource * 4)) {
    if (screened >= perSource) break;
    let c: Candidate | null = null;
    try {
      c = await entry.resolve();
    } catch {
      c = null;
    }
    if (!c) {
      rows.push({ source, id: entry.id, operator: "", stack: "", pageUrl: "", outcome: { kind: "no-key" }, keyEvidence: [] });
      continue;
    }
    screened++;
    const outcome = await screenCandidate(browser, c);
    rows.push({ source, id: c.id, operator: c.operator, stack: c.stack, pageUrl: c.pageUrl, keyEvidence: c.keyEvidence, outcome });
    console.error(`${source} ${c.id}: ${describeOutcome(outcome)}`);
  }
  return rows;
}

/**
 * Projects each label onto the planned core: a source's share of a label among its screened candidates times its core
 * cap. Per-task-operator sources (Shopify, Mastodon) spread their projected tasks over that many operators; every other
 * source is one operator holding all of its projected tasks. The per-label rule needs at least 10 tasks, 6 operators,
 * 3 stacks, and no operator above 30% of the label's tasks.
 */
/** The part of a row the projection reads, so a saved report can be re-projected after parsing only these fields. */
const projectedRow = z.object({
  source: z.enum(["shopify", "appstore", "stackexchange", "npm", "steam", "github", "hn", "crates", "mastodon", "bluesky", "huggingface"]),
  operator: z.string(),
  outcome: z.union([
    z.object({ kind: z.literal("screened"), result: z.union([z.object({ kind: z.literal("admitted"), label: z.enum(["static", "js", "protected"]) }), z.object({ kind: z.literal("excluded") })]) }),
    z.object({ kind: z.enum(["no-key", "robots-disallowed", "off-entity-page"]) }),
  ]),
});
type ProjectedRow = z.infer<typeof projectedRow>;

function project(rows: readonly ProjectedRow[]) {
  const labels: Label[] = ["static", "js", "protected"];
  const bySource = new Map<SourceId, ProjectedRow[]>();
  for (const r of rows) bySource.set(r.source, [...(bySource.get(r.source) ?? []), r]);
  return labels.map((label) => {
    let tasks = 0;
    let operators = 0;
    let largestOperator = 0;
    const stacks = new Set<string>();
    const observed = { tasks: 0, operators: new Set<string>() };
    for (const [source, list] of bySource) {
      const screened = list.filter((r) => r.outcome.kind !== "no-key");
      if (screened.length === 0) continue;
      const hits = screened.filter((r) => r.outcome.kind === "screened" && r.outcome.result.kind === "admitted" && r.outcome.result.label === label);
      observed.tasks += hits.length;
      for (const h of hits) observed.operators.add(h.operator);
      const share = hits.length / screened.length;
      if (share === 0) continue;
      const projected = share * CORE_CAP[source];
      tasks += projected;
      if (OPERATOR_PER_TASK.has(source)) {
        operators += projected;
        largestOperator = Math.max(largestOperator, 1);
      } else {
        operators += 1;
        largestOperator = Math.max(largestOperator, projected);
      }
      stacks.add(source);
    }
    const largestShare = tasks > 0 ? largestOperator / tasks : 0;
    const passes = tasks >= 10 && operators >= 6 && stacks.size >= 3 && largestShare <= 0.3;
    const round = (n: number) => Math.round(n * 10) / 10;
    return {
      label,
      observed: { tasks: observed.tasks, operators: observed.operators.size },
      projected: { tasks: round(tasks), operators: round(operators), stacks: [...stacks], largestOperatorShare: Math.round(largestShare * 1000) / 1000 },
      passesPerLabelRule: passes,
    };
  });
}

const DISCOVER: Record<SourceId, () => Promise<Discovery>> = {
  shopify: () => discoverShopify(seed, { want: perSource, maxDomains: Number(args["shopify-max-domains"]), trancoId: args["tranco-id"] }),
  appstore: () => discoverAppStore(seed),
  stackexchange: () => discoverStackExchange(seed, ["stackoverflow", "superuser", "askubuntu", "serverfault"]),
  npm: () => discoverNpm(seed),
  steam: () => discoverSteam(seed),
  github: () => discoverGitHub(seed),
  hn: () => discoverHn(seed),
  crates: () => discoverCrates(seed),
  mastodon: () => discoverMastodon(seed),
  bluesky: () => discoverBluesky(seed),
  huggingface: () => discoverHuggingFace(seed),
};

if (args.reproject) {
  const saved = z.object({ rows: z.array(z.unknown()), failures: z.unknown().optional() }).passthrough().parse(JSON.parse(await readFile(args.reproject, "utf8")));
  const rows = saved.rows.map((r) => projectedRow.parse(r));
  saved.rows.forEach((r, i) => {
    const row = rows[i];
    if (row?.outcome.kind === "screened" && row.outcome.result.kind === "admitted") checkAdmitted(r);
  });
  checkOperators(rows, OPERATOR_PER_TASK);
  const projection = project(rows);
  await writeFile(args.reproject, `${JSON.stringify({ ...saved, projection, reprojectedAt: new Date().toISOString(), coreCap: CORE_CAP }, null, 2)}\n`);
  console.log(JSON.stringify({ projection, failures: saved.failures ?? {} }, null, 2));
  process.exit(0);
}

const sources = (args.only?.split(",") ?? Object.keys(DISCOVER)).filter((s): s is SourceId => s in DISCOVER);
const browser = await launchBrowser();
const frames: Record<string, unknown> = {};
const failures: Record<string, string> = {};
const rows: Row[] = [];
try {
  // Sources run concurrently; requests stay sequential per host through the shared gate.
  await Promise.all(
    sources.map(async (source) => {
      try {
        const d = await DISCOVER[source]();
        frames[source] = { ...d.frame, ...("probed" in d ? { probed: d.probed } : {}) };
        rows.push(...(await screenSource(browser, source, d)));
      } catch (e) {
        failures[source] = e instanceof Error ? e.message : String(e);
        console.error(`${source} failed: ${failures[source]}`);
      }
    }),
  );
} finally {
  await browser.close();
}
const projection = project(rows);
const report = { generatedAt: new Date().toISOString(), seed, perSource, sources, frames, failures, projection, rows };
await writeFile(args.out, `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({ projection, failures }, null, 2));
