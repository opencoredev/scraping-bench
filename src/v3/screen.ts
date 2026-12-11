// v3 phase 1b: screen each source's discovery list in seeded order until it meets its pool quota after splitting or hits
// its screening cap, split admitted candidates into held-out dev and core groups, and apply the per-label rule to the
// actual core pool. No provider calls.
// Usage: node --experimental-strip-types src/v3/screen.ts [--out-dir results/campaign-v3] [--only hn,steam]
//        [--merge-from results/campaign-v3 [--replay]]
import { appendFile, readFile, rm, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";
import { launchBrowser } from "./browse.ts";
import { checkAdmitted, checkOperators } from "./evidence.ts";
import type { Label } from "./match.ts";
import {
  allocate, drawView, LABELS, OPERATOR_PER_TASK, overlapsV2, poolView, POOL_SOURCES, QUOTAS, SHOPIFY_MIN_STORES, splitSource,
  v2EntityKeys, walk, type Admitted, type Group, type PoolSource, type Quota, type Step,
} from "./pool.ts";
import { screenCandidate, type ScreenOutcome } from "./screening.ts";
import {
  discoverAppStore, discoverBluesky, discoverCrates, discoverGitHub, discoverHn, discoverHuggingFace, discoverMastodon,
  discoverNpm, discoverShopify, discoverSteam, type Candidate, type Discovery, type Frame,
} from "./sources.ts";

const { values: args } = parseArgs({
  options: {
    "out-dir": { type: "string", default: "results/campaign-v3" },
    seed: { type: "string", default: "v3-screen-20261109" },
    "tranco-id": { type: "string", default: "8P8NV" },
    "shopify-max-domains": { type: "string", default: "30000" },
    only: { type: "string" },
    // Smoke runs only: shrink every core quota to this many entities. Never used for the recorded pool.
    "smoke-core": { type: "string" },
    // Keep every source of an earlier run in this directory that `--only` doesn't rescreen, and split the union. Kept
    // sources are replayed from their saved rows under the current walk rules (quota and screening cap), never re-fetched.
    "merge-from": { type: "string" },
    // With --merge-from: rescreen nothing, only replay every saved source and rebuild the split and pool.
    replay: { type: "boolean", default: false },
  },
});
const seed = args.seed;
const outDir = args["out-dir"];
const smokeCore = args["smoke-core"] === undefined ? null : Number(args["smoke-core"]);
const quotaOf = (s: PoolSource): Quota => (smokeCore === null ? QUOTAS[s] : { ...QUOTAS[s], core: Math.min(smokeCore, QUOTAS[s].core) });

/** Why a discovery entry had no candidate, per source: what the resolver's empty result means there. */
const NO_KEY: Readonly<Record<PoolSource, string>> = {
  shopify: "store has no products",
  mastodon: "public local timeline unavailable or no eligible status",
  appstore: "lookup returned no app",
  steam: "appdetails unsuccessful",
  github: "no latest release",
  hn: "item has no URL",
  crates: "crate document unavailable",
  npm: "registry document unavailable",
  bluesky: "no original post of at least 20 characters",
  huggingface: "model document unavailable",
};

type Outcome =
  | { readonly kind: "no-key"; readonly detail: string }
  | { readonly kind: "v2-overlap" }
  | { readonly kind: "duplicate-operator" }
  | ScreenOutcome;

type Line = {
  readonly source: PoolSource;
  readonly walkIndex: number;
  readonly discoveryId: string;
  readonly status: Step<unknown>["kind"];
  readonly reason: string;
  readonly id: string;
  readonly operator: string;
  readonly stack: string;
  readonly pageUrl: string;
  readonly outcome: Outcome;
  readonly keyEvidence: Candidate["keyEvidence"];
};

function reasonOf(o: Outcome): string {
  switch (o.kind) {
    case "no-key":
      return `no-key: ${o.detail}`;
    case "v2-overlap":
    case "duplicate-operator":
      return o.kind;
    case "robots-disallowed":
      return "robots-disallowed";
    case "off-entity-page":
      return `off-entity-page:${o.reason}`;
    case "screened":
      return o.result.kind === "admitted" ? `admitted:${o.result.label}` : o.result.reason;
    default: {
      const _exhaustive: never = o;
      return _exhaustive;
    }
  }
}

const DISCOVER: Readonly<Record<PoolSource, () => Promise<Discovery & { probe?: unknown }>>> = {
  shopify: () => discoverShopify(seed, { want: QUOTAS.shopify.cap, maxDomains: Number(args["shopify-max-domains"]), trancoId: args["tranco-id"] }),
  appstore: () => discoverAppStore(seed),
  npm: () => discoverNpm(seed),
  steam: () => discoverSteam(seed),
  github: () => discoverGitHub(seed),
  hn: () => discoverHn(seed),
  crates: () => discoverCrates(seed),
  mastodon: () => discoverMastodon(seed),
  bluesky: () => discoverBluesky(seed),
  huggingface: () => discoverHuggingFace(seed),
};

// v2 task entities, so no v3 candidate repeats one (plan: Candidate discovery).
const V2_TASK_FILES = ["tasks/scrape-web.json", "tasks/crawl-web.json", "tasks/map-web.json", "tasks/search.json"] as const;
const v2Files = await Promise.all(V2_TASK_FILES.map(async (path) => ({ path, body: await readFile(path, "utf8") })));
const v2Keys = v2EntityKeys(v2Files.flatMap((f) => f.body.match(/https?:\/\/[^\s"'<>\\;]+/g) ?? []));
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
// The code that produced the pool: the commit and whether src/v3 had uncommitted changes.
const git = (...a: string[]) => execFileSync("git", a, { encoding: "utf8" }).trim();
const code = { commit: git("rev-parse", "HEAD"), srcV3Dirty: git("status", "--porcelain", "--", "src/v3") !== "" };

if (args.replay && !args["merge-from"]) throw new Error("--replay needs --merge-from");
const sources = args.replay ? [] : (args.only?.split(",") ?? [...POOL_SOURCES]).filter((s): s is PoolSource => (POOL_SOURCES as readonly string[]).includes(s));
const partialPath = join(outDir, "candidates.partial.jsonl");
await rm(partialPath, { force: true });

/** A saved candidate line from an earlier run, parsed for the fields the split reads and kept whole otherwise. */
const keptLine = z.looseObject({
  // Keys in the order screen.ts writes them, since the parsed line is written back as it comes out of the schema.
  source: z.enum(POOL_SOURCES), id: z.string(), operator: z.string(), stack: z.string(),
  status: z.enum(["admitted", "rejected", "outside-frame"]), reason: z.string(), walkIndex: z.number(),
});
type KeptLine = z.infer<typeof keptLine>;
const keptLabel = z.object({ outcome: z.object({ result: z.object({ label: z.enum(LABELS) }) }) });
const keptSummary = z.looseObject({
  frame: z.looseObject({ url: z.string(), sha256: z.string(), at: z.string(), entries: z.number() }),
  walked: z.number(), screened: z.number(), stop: z.string(), screenedBy: z.string().optional(),
});
const keptSplit = z.object({ seed: z.string(), code: z.object({ commit: z.string() }), smokeCore: z.number().nullable(), sources: z.record(z.string(), z.unknown()) });

type SourceRun = {
  readonly frame: Frame & { readonly probe?: unknown };
  readonly walked: number;
  readonly screened: number;
  readonly stop: string;
  readonly lines: readonly (Line | KeptLine)[];
  readonly admitted: Admitted[];
  /** Commit of the code that screened this source. */
  readonly screenedBy: string;
  /** Set when the source was replayed from an earlier run's rows: how many rows were saved and how many the walk kept. */
  readonly replay?: { readonly fromCommit: string; readonly savedRows: number; readonly keptRows: number };
};
const runs = new Map<PoolSource, SourceRun>();
const failures: Record<string, string> = {};
if (args["merge-from"]) {
  const dir = args["merge-from"];
  const prev = keptSplit.parse(JSON.parse(await readFile(join(dir, "split.json"), "utf8")));
  if (prev.seed !== seed || prev.smokeCore !== smokeCore) throw new Error(`merge-from ${dir}: seed or smoke setting differs`);
  const prevLines = (await readFile(join(dir, "candidates.jsonl"), "utf8")).split("\n").filter(Boolean).map((l) => keptLine.parse(JSON.parse(l)));
  for (const source of POOL_SOURCES.filter((s) => !sources.includes(s) && s in prev.sources)) {
    const summary = keptSummary.parse(prev.sources[source]);
    // The group is recomputed below from the merged admitted set.
    const own = prevLines.filter((l) => l.source === source).map(({ group: _group, ...l }) => l).sort((a, b) => a.walkIndex - b.walkIndex);
    if (own.some((l, i) => l.walkIndex !== i)) throw new Error(`merge-from ${dir}: ${source} rows are not a contiguous walk`);
    // Replay the saved rows, in walk order, through the current walk rules: the saved outcome is the step result.
    const result = await walk({
      seed,
      entries: own,
      quota: quotaOf(source),
      step: async (l): Promise<Step<KeptLine>> => {
        switch (l.status) {
          case "admitted":
            return { kind: "admitted", row: l, admitted: { source, id: l.id, operator: l.operator, stack: l.stack, label: keptLabel.parse(l).outcome.result.label } };
          case "rejected":
          case "outside-frame":
            return { kind: l.status, row: l };
          default: {
            const _exhaustive: never = l.status;
            return _exhaustive;
          }
        }
      },
    });
    // The saved rows end where the earlier walk stopped. If the current rules would walk past them, replay can't decide.
    if (result.stop === "list-exhausted" && summary.stop !== "list-exhausted") {
      throw new Error(`merge-from ${dir}: ${source} would walk past its ${own.length} saved rows; rescreen it with --only`);
    }
    runs.set(source, {
      frame: summary.frame, walked: result.walked, screened: result.screened, stop: result.stop, lines: result.rows, admitted: result.admitted,
      screenedBy: summary.screenedBy ?? prev.code.commit,
      replay: { fromCommit: prev.code.commit, savedRows: own.length, keptRows: result.rows.length },
    });
  }
  console.error(`merged ${[...runs.keys()].join(",")} from ${dir} (commit ${prev.code.commit})`);
}
const browser = sources.length > 0 ? await launchBrowser() : null;
try {
  // Sources run concurrently; requests stay sequential per host through the shared gate.
  await Promise.all(
    sources.map(async (source) => {
      try {
        const d = await DISCOVER[source]();
        const seenOperators = new Set<string>();
        let walkIndex = 0;
        const result = await walk({
          seed,
          entries: d.ordered,
          quota: quotaOf(source),
          step: async (entry): Promise<Step<Line>> => {
            const index = walkIndex++;
            const base = { source, walkIndex: index, discoveryId: entry.id };
            const finish = async (s: Step<Line>) => {
              await appendFile(partialPath, `${JSON.stringify(s.row)}\n`);
              console.error(`${source} #${index} ${s.row.id || entry.id}: ${s.row.reason}`);
              return s;
            };
            const outside = (outcome: Outcome, c: Candidate | null) =>
              finish({
                kind: "outside-frame",
                row: {
                  ...base, status: "outside-frame", reason: reasonOf(outcome), id: c?.id ?? entry.id, operator: c?.operator ?? "",
                  stack: c?.stack ?? "", pageUrl: c?.pageUrl ?? "", outcome, keyEvidence: c?.keyEvidence ?? [],
                },
              });
            let c: Candidate | null;
            try {
              c = await entry.resolve();
            } catch (e) {
              return outside({ kind: "no-key", detail: `key fetch failed: ${e instanceof Error ? e.message.split("\n")[0] : "error"}` }, null);
            }
            if (!c) return outside({ kind: "no-key", detail: NO_KEY[source] }, null);
            if (overlapsV2(v2Keys, c)) return outside({ kind: "v2-overlap" }, c);
            if (OPERATOR_PER_TASK.has(source) && seenOperators.has(c.operator)) return outside({ kind: "duplicate-operator" }, c);
            seenOperators.add(c.operator);
            if (!browser) throw new Error("no browser");
            const outcome = await screenCandidate(browser, c);
            const row: Line = {
              ...base, status: "rejected", reason: reasonOf(outcome), id: c.id, operator: c.operator, stack: c.stack, pageUrl: c.pageUrl,
              outcome, keyEvidence: c.keyEvidence,
            };
            if (outcome.kind === "screened" && outcome.result.kind === "admitted") {
              return finish({
                kind: "admitted",
                row: { ...row, status: "admitted" },
                admitted: { source, id: c.id, operator: c.operator, stack: c.stack, label: outcome.result.label },
              });
            }
            return finish({ kind: "rejected", row });
          },
        });
        runs.set(source, {
          frame: { ...d.frame, ...(d.probe === undefined ? {} : { probe: d.probe }) },
          walked: result.walked, screened: result.screened, stop: result.stop, lines: result.rows, admitted: result.admitted,
          screenedBy: code.commit,
        });
        console.error(`${source}: ${result.stop}, ${result.admitted.length} admitted of ${result.screened} screened (${result.walked} walked)`);
      } catch (e) {
        failures[source] = e instanceof Error ? e.message : String(e);
        console.error(`${source} failed: ${failures[source]}`);
      }
    }),
  );
} finally {
  await browser?.close();
}

// --- Split, before anything else uses the pool.
const groupOf = new Map<string, Group>();
const sourceSummary: Record<string, unknown> = {};
const corePool: Admitted[] = [];
for (const source of POOL_SOURCES) {
  const run = runs.get(source);
  if (!run) continue;
  const quota = quotaOf(source);
  const { dev, core } = splitSource(seed, run.admitted, quota);
  for (const a of dev) groupOf.set(`${source}:${a.id}`, "dev");
  for (const a of core) groupOf.set(`${source}:${a.id}`, "core");
  const included = source !== "shopify" || run.admitted.length >= SHOPIFY_MIN_STORES;
  if (included) corePool.push(...core);
  const tally = (pick: (l: SourceRun["lines"][number]) => boolean) => {
    const out: Record<string, number> = {};
    for (const l of run.lines.filter(pick)) out[l.reason] = (out[l.reason] ?? 0) + 1;
    return out;
  };
  sourceSummary[source] = {
    quota, screenedBy: run.screenedBy, ...(run.replay ? { replay: run.replay } : {}), frame: run.frame, walked: run.walked, screened: run.screened, stop: run.stop,
    admitted: run.admitted.length,
    admittedByLabel: Object.fromEntries(LABELS.map((l) => [l, run.admitted.filter((a) => a.label === l).length])),
    rejected: tally((l) => l.status === "rejected"),
    outsideFrame: tally((l) => l.status === "outside-frame"),
    dev: dev.length, core: core.length,
    meetsQuota: dev.length >= quota.dev && core.length >= quota.core,
    includedInCorePool: included,
    ...(included ? {} : { notIncludedReason: `fewer than ${SHOPIFY_MIN_STORES} admitted stores` }),
  };
}

const lines = POOL_SOURCES.flatMap((s) => runs.get(s)?.lines ?? []).map((l) => ({ ...l, group: groupOf.get(`${l.source}:${l.id}`) ?? null }));
await writeFile(join(outDir, "candidates.jsonl"), lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
await rm(partialPath, { force: true });

const entities = Object.fromEntries(
  POOL_SOURCES.flatMap((s) => runs.get(s)?.admitted ?? []).map((a) => [`${a.source}:${a.id}`, { group: groupOf.get(`${a.source}:${a.id}`), source: a.source, operator: a.operator, label: a.label }]),
);
const generatedAt = new Date().toISOString();
const split = {
  generatedAt, seed, code,
  rule: "Per source, admitted candidates ordered by SHA-256(seed + unit); the first `dev` units go to dev, the rest to core. The unit is the store (Shopify) or server (Mastodon), else the entity id.",
  smokeCore,
  v2Overlap: { files: v2Files.map((f) => ({ path: f.path, sha256: sha(f.body) })), keys: v2Keys.size },
  failures,
  sources: sourceSummary,
  entities,
};
await writeFile(join(outDir, "split.json"), `${JSON.stringify(split, null, 2)}\n`);

// --- Per-label rule on the actual core pool, and on the planned draw from it.
const poolByLabel = new Map<PoolSource, Record<Label, number>>();
for (const a of corePool) {
  const counts = poolByLabel.get(a.source) ?? { static: 0, js: 0, protected: 0 };
  counts[a.label]++;
  poolByLabel.set(a.source, counts);
}
const allocation = allocate({ seed, pool: poolByLabel });
const perLabel = LABELS.map((label) => ({ label, pool: poolView(corePool, label), draw: drawView(allocation, label) }));

// --- Re-check the saved files instead of trusting what was just written.
const savedRow = z.object({ source: z.string(), id: z.string(), operator: z.string(), status: z.enum(["admitted", "rejected", "outside-frame"]), group: z.enum(["dev", "core"]).nullable(), outcome: z.object({ kind: z.string() }) });
const savedRaw: unknown[] = (await readFile(join(outDir, "candidates.jsonl"), "utf8")).split("\n").filter(Boolean).map((l) => JSON.parse(l));
const saved = savedRaw.map((r) => savedRow.parse(r));
saved.forEach((r, i) => {
  if (r.status === "admitted") checkAdmitted(savedRaw[i]);
  if ((r.status === "admitted") !== (r.group !== null)) throw new Error(`${r.source} ${r.id}: group ${r.group} for a ${r.status} row`);
});
checkOperators(saved.filter((r) => r.status !== "outside-frame"), OPERATOR_PER_TASK);
const savedSplit = z.object({ entities: z.record(z.string(), z.object({ group: z.enum(["dev", "core"]), source: z.string(), operator: z.string() })) }).parse(JSON.parse(await readFile(join(outDir, "split.json"), "utf8")));
for (const source of OPERATOR_PER_TASK) {
  const groups = new Map<string, Set<string>>();
  for (const e of Object.values(savedSplit.entities).filter((e) => e.source === source)) groups.set(e.operator, (groups.get(e.operator) ?? new Set()).add(e.group));
  for (const [op, g] of groups) if (g.size > 1) throw new Error(`${source} operator ${op} is in both groups`);
}
for (const r of saved.filter((x) => x.status === "admitted")) {
  if (savedSplit.entities[`${r.source}:${r.id}`]?.group !== r.group) throw new Error(`${r.source} ${r.id}: split.json and candidates.jsonl disagree`);
}

const pool = {
  generatedAt, seed,
  rule: "per-label rule: >=10 tasks, >=6 operators, >=3 stacks, largest operator <=30%. The draw view applies the plan's allocation: effective cap = min(draw cap, core pool) with draw caps 20 Shopify, 16 Mastodon, 8 per single-operator source; shares of 60 (or of the effective caps' sum if smaller) proportional to effective caps, rounded down, leftovers to the largest remainders, ties by SHA-256(seed + source)",
  allocation: Object.fromEntries(allocation), perLabel,
};
await writeFile(join(outDir, "pool.json"), `${JSON.stringify(pool, null, 2)}\n`);
console.log(JSON.stringify({ sources: sourceSummary, perLabel, failures }, null, 2));
