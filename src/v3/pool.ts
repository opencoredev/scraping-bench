// Phase 1b pool rules: per-source quotas and screening caps, the quota-stopping walk, the held-out dev/core split, the
// planned core allocation and the per-label rule. Pure apart from the injected screening step, so every rule is testable.
import { createHash } from "node:crypto";
import type { Label } from "./match.ts";
import type { SourceId } from "./sources.ts";

/** Sources screened in phase 1b. Stack Exchange is dropped (plan: Status). */
export type PoolSource = Exclude<SourceId, "stackexchange">;
export const POOL_SOURCES = ["shopify", "mastodon", "appstore", "steam", "github", "hn", "crates", "npm", "bluesky", "huggingface"] as const satisfies readonly PoolSource[];

/**
 * What a source's screening cap counts, as its discovery recipe defines it. `attempted`: every entry walked, including
 * ones with no key, a v2 overlap or a repeated operator (Mastodon's 30 servers count servers whose public timeline is
 * unavailable; Shopify's 60 stores count every store found). `in-frame`: only entries the recipe's frame admits, where
 * the frame is defined by the key itself (GitHub repos with a release, HN items with a URL, Bluesky original posts).
 */
export type CapCounts = "attempted" | "in-frame";

/** Pool quota (core and dev entities) and screening cap per source, from the plan's phase 1b and discovery table. */
export type Quota = { readonly core: number; readonly dev: number; readonly cap: number; readonly capCounts: CapCounts };
export const QUOTAS: Readonly<Record<PoolSource, Quota>> = {
  shopify: { core: 30, dev: 4, cap: 60, capCounts: "attempted" },
  mastodon: { core: 24, dev: 2, cap: 30, capCounts: "attempted" },
  appstore: { core: 12, dev: 2, cap: 60, capCounts: "attempted" },
  steam: { core: 12, dev: 2, cap: 60, capCounts: "attempted" },
  github: { core: 12, dev: 2, cap: 60, capCounts: "in-frame" },
  hn: { core: 12, dev: 2, cap: 60, capCounts: "in-frame" },
  npm: { core: 12, dev: 2, cap: 60, capCounts: "attempted" },
  crates: { core: 12, dev: 2, cap: 40, capCounts: "attempted" },
  bluesky: { core: 12, dev: 2, cap: 40, capCounts: "in-frame" },
  huggingface: { core: 12, dev: 2, cap: 40, capCounts: "attempted" },
};

/** Planned core draw caps (plan: Size and allocation). */
export const DRAW_CAP: Readonly<Record<PoolSource, number>> = {
  shopify: 20, mastodon: 16, appstore: 8, steam: 8, github: 8, hn: 8, npm: 8, crates: 8, bluesky: 8, huggingface: 8,
};
export const CORE_TOTAL = 60;
/** Shopify is kept only with at least this many admitted stores (plan: Status). */
export const SHOPIFY_MIN_STORES = 8;

/** Sources whose every task has its own operator; for these the operator is the split unit. */
export const OPERATOR_PER_TASK: ReadonlySet<SourceId> = new Set<SourceId>(["shopify", "mastodon"]);

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

/** An admitted candidate, as the split and the per-label rule see it. */
export type Admitted = { readonly source: PoolSource; readonly id: string; readonly operator: string; readonly stack: string; readonly label: Label };
export type Group = "dev" | "core";

/** The split unit: the store or server for per-task-operator sources, else the entity. */
export const unitOf = (a: Pick<Admitted, "source" | "id" | "operator">) => (OPERATOR_PER_TASK.has(a.source) ? a.operator : a.id);

/**
 * Splits one source's admitted candidates: order by SHA-256(seed + unit), the first `dev` go to dev and the rest to core.
 * Dev fills first, so a short source keeps its pilot entities and loses core ones. Units are distinct by construction of
 * the walk; a repeated unit throws rather than straddling the groups.
 */
export function splitSource(seed: string, admitted: readonly Admitted[], quota: Pick<Quota, "dev">): { readonly dev: Admitted[]; readonly core: Admitted[] } {
  const units = admitted.map(unitOf);
  const dup = units.find((u, i) => units.indexOf(u) !== i);
  if (dup !== undefined) throw new Error(`unit ${dup} admitted twice`);
  const ordered = [...admitted].sort((a, b) => (sha(seed + unitOf(a)) < sha(seed + unitOf(b)) ? -1 : 1));
  return { dev: ordered.slice(0, quota.dev), core: ordered.slice(quota.dev) };
}

/** Whether a source's admitted set meets its pool quota after splitting. */
export function quotaMet(seed: string, admitted: readonly Admitted[], quota: Pick<Quota, "dev" | "core">): boolean {
  const { dev, core } = splitSource(seed, admitted, quota);
  return dev.length >= quota.dev && core.length >= quota.core;
}

/**
 * What screening one discovery entry gave. `rejected` and `admitted` entries are screened and always count against the
 * screening cap; `outside-frame` entries (no key, v2 overlap, a repeated operator) are logged and count against it only
 * where the source's cap counts every attempt (`Quota.capCounts`).
 */
export type Step<R> =
  | { readonly kind: "outside-frame"; readonly row: R }
  | { readonly kind: "rejected"; readonly row: R }
  | { readonly kind: "admitted"; readonly row: R; readonly admitted: Admitted };

export type StopReason = "quota-met" | "cap-reached" | "list-exhausted";

/**
 * Walks entries in discovery order, one at a time, until the admitted set meets the quota after splitting, the entries
 * counted against the cap (per `Quota.capCounts`) reach it, or the list runs out. `screened` counts only entries that were
 * screened, whatever the cap counts.
 */
export async function walk<E, R>(input: {
  readonly seed: string;
  readonly entries: readonly E[];
  readonly quota: Quota;
  readonly step: (entry: E) => Promise<Step<R>>;
}): Promise<{ readonly rows: R[]; readonly admitted: Admitted[]; readonly screened: number; readonly walked: number; readonly stop: StopReason }> {
  const rows: R[] = [];
  const admitted: Admitted[] = [];
  let screened = 0;
  let walked = 0;
  const counted = () => (input.quota.capCounts === "attempted" ? walked : screened);
  for (const entry of input.entries) {
    if (quotaMet(input.seed, admitted, input.quota)) return { rows, admitted, screened, walked, stop: "quota-met" };
    if (counted() >= input.quota.cap) return { rows, admitted, screened, walked, stop: "cap-reached" };
    walked++;
    const s = await input.step(entry);
    rows.push(s.row);
    if (s.kind === "outside-frame") continue;
    screened++;
    if (s.kind === "admitted") admitted.push(s.admitted);
  }
  const stop = quotaMet(input.seed, admitted, input.quota) ? "quota-met" : counted() >= input.quota.cap ? "cap-reached" : "list-exhausted";
  return { rows, admitted, screened, walked, stop };
}

/**
 * Planned core allocation (plan: Size and allocation). Each source's effective cap is its draw cap limited by its core
 * pool. The core is 60 tasks, or the sum of effective caps if that is smaller; each source's share of it is proportional
 * to its effective cap, rounded down, and the tasks left go one each to the largest remainders, ties broken by
 * SHA-256(seed + source). A share never exceeds the effective cap, so no source gets more than its core pool. Within a
 * source, tasks go to labels in proportion to the pool by largest remainder (ties: static, js, protected).
 */
export function allocate(input: { readonly seed: string; readonly pool: ReadonlyMap<PoolSource, Readonly<Record<Label, number>>> }): Map<PoolSource, Record<Label, number>> {
  const caps = [...input.pool].map(([source, byLabel]) => ({ source, cap: Math.min(DRAW_CAP[source], LABELS.reduce((n, l) => n + byLabel[l], 0)) }));
  const capTotal = caps.reduce((n, c) => n + c.cap, 0);
  const core = Math.min(CORE_TOTAL, capTotal);
  // Integer arithmetic: share = floor(core * cap / capTotal), remainder = (core * cap) mod capTotal.
  const shares = caps.map((c) => ({
    source: c.source,
    n: capTotal === 0 ? 0 : Math.floor((core * c.cap) / capTotal),
    remainder: capTotal === 0 ? 0 : (core * c.cap) % capTotal,
    tie: sha(input.seed + c.source),
  }));
  const left = core - shares.reduce((n, s) => n + s.n, 0);
  const byRemainder = [...shares].sort((a, b) => b.remainder - a.remainder || (a.tie < b.tie ? -1 : 1));
  for (const s of byRemainder.slice(0, left)) s.n++;
  return new Map(shares.map((s) => [s.source, byLargestRemainder(s.n, input.pool.get(s.source) ?? zeroLabels())] as const));
}

export const LABELS = ["static", "js", "protected"] as const satisfies readonly Label[];
const zeroLabels = (): Record<Label, number> => ({ static: 0, js: 0, protected: 0 });

function byLargestRemainder(n: number, weights: Readonly<Record<Label, number>>): Record<Label, number> {
  const total = LABELS.reduce((t, l) => t + weights[l], 0);
  const out = zeroLabels();
  if (total === 0 || n === 0) return out;
  const exact = LABELS.map((l) => ({ l, q: (n * weights[l]) / total }));
  for (const { l, q } of exact) out[l] = Math.floor(q);
  let rest = n - LABELS.reduce((t, l) => t + out[l], 0);
  const byRemainder = [...exact].sort((a, b) => b.q - Math.floor(b.q) - (a.q - Math.floor(a.q)));
  for (const { l } of byRemainder) {
    if (rest === 0) break;
    out[l]++;
    rest--;
  }
  return out;
}

export type LabelView = {
  readonly tasks: number;
  readonly operators: number;
  readonly stacks: readonly string[];
  readonly largestOperator: { readonly operator: string; readonly tasks: number; readonly share: number } | null;
  readonly passes: boolean;
};

/** Per-label rule: at least 10 tasks, 6 operators, 3 stacks, and no operator above 30% of the label's tasks. */
export const passesRule = (v: Omit<LabelView, "passes">) =>
  v.tasks >= 10 && v.operators >= 6 && v.stacks.length >= 3 && v.largestOperator !== null && v.largestOperator.share <= 0.3;

function view(tasksByOperator: ReadonlyMap<string, number>, stacks: ReadonlySet<string>): LabelView {
  const tasks = [...tasksByOperator.values()].reduce((a, b) => a + b, 0);
  const [top] = [...tasksByOperator].filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  const largestOperator = top ? { operator: top[0], tasks: top[1], share: Math.round((top[1] / tasks) * 1000) / 1000 } : null;
  const v = { tasks, operators: [...tasksByOperator.values()].filter((n) => n > 0).length, stacks: [...stacks].sort(), largestOperator };
  return { ...v, passes: passesRule(v) };
}

/** The per-label rule on the whole core pool, every admitted core entity counted. */
export function poolView(core: readonly Admitted[], label: Label): LabelView {
  const rows = core.filter((a) => a.label === label);
  const byOp = new Map<string, number>();
  for (const r of rows) byOp.set(`${r.source}:${r.operator}`, (byOp.get(`${r.source}:${r.operator}`) ?? 0) + 1);
  return view(byOp, new Set(rows.map((r) => r.stack)));
}

/**
 * The per-label rule on the planned draw: each source's allocated tasks for the label. A per-task-operator source adds
 * one operator per task; any other source is one operator. Stacks are the sources (each source is its own stack).
 */
export function drawView(allocation: ReadonlyMap<PoolSource, Readonly<Record<Label, number>>>, label: Label): LabelView {
  const byOp = new Map<string, number>();
  const stacks = new Set<string>();
  for (const [source, byLabel] of allocation) {
    const n = byLabel[label];
    if (n === 0) continue;
    stacks.add(source);
    if (OPERATOR_PER_TASK.has(source)) for (let i = 0; i < n; i++) byOp.set(`${source}:#${i + 1}`, 1);
    else byOp.set(source, n);
  }
  return view(byOp, stacks);
}

const safeDecode = (part: string) => {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
};

/**
 * Entity keys used by the v2 task bank, so v3 can drop overlapping candidates: GitHub repositories, crates, npm
 * packages and Hugging Face models by name (case-folded), and every host for per-task-operator sources.
 */
export function v2EntityKeys(urls: readonly string[]): ReadonlySet<string> {
  const keys = new Set<string>();
  for (const raw of urls) {
    let u: URL;
    try {
      u = new URL(raw);
    } catch {
      continue;
    }
    const host = u.hostname.toLowerCase().replace(/^www\./, "");
    const parts = u.pathname.split("/").filter(Boolean).map(safeDecode);
    keys.add(`host:${host}`);
    if (host === "github.com" && parts[0] && parts[1]) keys.add(`github:${parts[0]}/${parts[1]}`.toLowerCase());
    if (host === "api.github.com" && parts[0] === "repos" && parts[1] && parts[2]) keys.add(`github:${parts[1]}/${parts[2]}`.toLowerCase());
    if (host === "crates.io") {
      const i = parts.indexOf("crates");
      if (i >= 0 && parts[i + 1]) keys.add(`crates:${parts[i + 1]}`.toLowerCase());
    }
    if (host === "npmjs.com" && parts[0] === "package") {
      const name = parts[1]?.startsWith("@") && parts[2] ? `${parts[1]}/${parts[2]}` : parts[1];
      if (name) keys.add(`npm:${name}`.toLowerCase());
    }
    if (host === "registry.npmjs.org" && parts[0] && !parts[0].startsWith("-")) {
      const name = parts[0].startsWith("@") && parts[1] ? `${parts[0]}/${parts[1]}` : parts[0];
      keys.add(`npm:${name}`.toLowerCase());
    }
    if (host === "huggingface.co" && parts[0] && parts[1] && parts[0] !== "api") keys.add(`huggingface:${parts[0]}/${parts[1]}`.toLowerCase());
  }
  return keys;
}

/** Whether a candidate names an entity (or, for per-task-operator sources, a host) the v2 task bank already uses. */
export function overlapsV2(keys: ReadonlySet<string>, c: { readonly source: SourceId; readonly id: string; readonly operator: string }): boolean {
  if (OPERATOR_PER_TASK.has(c.source)) return keys.has(`host:${c.operator.toLowerCase()}`);
  return keys.has(`${c.source}:${c.id}`.toLowerCase());
}
