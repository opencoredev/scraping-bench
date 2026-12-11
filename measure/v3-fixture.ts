// A small, fake v3 rows file for building and testing the report before real rows exist. Providers are fake
// (alpha to epsilon); sources, operators, platforms and field kinds follow the real v3 pool. Deterministic.
import { createHash } from "node:crypto";
import type { Label } from "../src/v3/match.ts";
import type { PoolSource } from "../src/v3/pool.ts";
import type { Exclusion, V3Rows } from "./v3.ts";

type Kind = V3Rows["attempts"][number]["fields"][number]["kind"];
const FIELDS: Readonly<Record<PoolSource, readonly [readonly [string, Kind], readonly [string, Kind], readonly [string, Kind]]>> = {
  shopify: [["title", "text"], ["options", "text-set"], ["sku", "identifier"]],
  mastodon: [["display-name", "text"], ["username", "identifier"], ["posted", "date"]],
  github: [["release", "identifier"], ["license", "identifier"], ["language", "text"]],
  crates: [["version", "identifier"], ["description", "text"], ["license", "identifier"]],
  bluesky: [["display-name", "text"], ["handle", "identifier"], ["post", "text"]],
  appstore: [["version", "identifier"], ["seller", "text"], ["genre", "text"]],
  steam: [["developer", "text"], ["publisher", "text"], ["released", "date"]],
  hn: [["title", "text"], ["author", "identifier"], ["site", "text"]],
  huggingface: [["task", "text"], ["library", "text"], ["license", "identifier"]],
  npm: [["version", "identifier"], ["description", "text"], ["license", "identifier"]],
};

type Spec = { readonly id: string; readonly source: PoolSource; readonly operator: string; readonly label: Label; readonly exclusion?: Exclusion; readonly labelDrift?: true };
const TASKS: readonly Spec[] = [
  ...["mastodon.social", "hachyderm.io", "fosstodon.org", "infosec.exchange", "mstdn.business", "rail.chat"].map((op, i): Spec => ({ id: `m${i + 1}`, source: "mastodon", operator: op, label: "js", ...(i === 5 ? { exclusion: "window-interrupted" } : {}) })),
  { id: "s1", source: "shopify", operator: "nanit.com", label: "js" },
  { id: "s2", source: "shopify", operator: "lockly.com", label: "js" },
  { id: "g1", source: "github", operator: "github", label: "js" },
  { id: "g2", source: "github", operator: "github", label: "js", labelDrift: true },
  { id: "c1", source: "crates", operator: "rust-foundation", label: "js", exclusion: "unstable" },
  { id: "c2", source: "crates", operator: "rust-foundation", label: "js" },
  { id: "b1", source: "bluesky", operator: "bluesky", label: "js" },
  { id: "b2", source: "bluesky", operator: "bluesky", label: "js" },
  ...[1, 2, 3, 4].map((i): Spec => ({ id: `a${i}`, source: "appstore", operator: "apple", label: "static" })),
  ...[1, 2, 3, 4].map((i): Spec => ({ id: `st${i}`, source: "steam", operator: "valve", label: "static", ...(i === 1 ? { exclusion: "page-lag" } : {}) })),
  ...[1, 2, 3, 4].map((i): Spec => ({ id: `h${i}`, source: "hn", operator: "ycombinator", label: "static", ...(i === 3 ? { exclusion: "oracle-unavailable" } : {}) })),
  ...[1, 2, 3].map((i): Spec => ({ id: `hf${i}`, source: "huggingface", operator: "huggingface", label: "static" })),
  { id: "s3", source: "shopify", operator: "elev8.com", label: "static" },
  { id: "s4", source: "shopify", operator: "wyze.com", label: "static" },
  ...[1, 2, 3].map((i): Spec => ({ id: `n${i}`, source: "npm", operator: "npm", label: "protected", ...(i === 3 ? { exclusion: "reference-unavailable" } : {}) })),
];

/** Chance that a provider gets all three fields of a task right, by label. */
const SKILL: Readonly<Record<string, Readonly<Record<Label, number>>>> = {
  alpha: { static: 0.95, js: 0.9, protected: 0.9 },
  beta: { static: 0.95, js: 0.55, protected: 0.4 },
  gamma: { static: 0.9, js: 0.8, protected: 0 },
  delta: { static: 0.6, js: 0.25, protected: 0 },
  epsilon: { static: 0.9, js: 0.9, protected: 0.9 },
};
const STALE = new Set(["beta|c2", "delta|a1"]);

const uniform = (key: string) => Number.parseInt(createHash("sha256").update(key).digest("hex").slice(0, 12), 16) / 2 ** 48;

const graded = (spec: Spec, pass: (name: string) => boolean): V3Rows["attempts"][number]["fields"] => {
  const [a, b, c] = FIELDS[spec.source].map(([name, kind]) => ({ name, kind, pass: pass(name) }));
  if (!a || !b || !c) throw new Error("three fields per source");
  return [a, b, c];
};

export function fixtureRows(): V3Rows {
  const tasks = TASKS.map((t) => ({
    taskId: `v3-${t.source}-${t.id}`,
    source: t.source,
    operator: t.operator,
    platform: t.source,
    label: t.label,
    labelDrift: t.labelDrift === true,
    window: t.exclusion ? { kind: "excluded" as const, exclusion: t.exclusion } : { kind: "eligible" as const },
  }));
  const attempts = Object.keys(SKILL).flatMap((provider) =>
    TASKS.flatMap((t) => {
      // epsilon ran only the static tasks, so it is outside the identical provider set.
      if (provider === "epsilon" && t.label !== "static") return [];
      const p = Math.cbrt(SKILL[provider]?.[t.label] ?? 0);
      const stale = STALE.has(`${provider}|${t.id}`);
      const fields = graded(t, (name) => !(stale && name === FIELDS[t.source][0][0]) && uniform(`${provider}|${t.id}|${name}`) < p);
      // gamma answered b2 correctly but past the deadline: every field matches, and the attempt still fails.
      const late = provider === "gamma" && t.id === "b2";
      const answer = late ? graded(t, () => true) : fields;
      // The first response held every field the agent got right, and some it missed; delta's crates.io response was an error.
      const raw: V3Rows["attempts"][number]["raw"] =
        provider === "delta" && t.source === "crates"
          ? { kind: "no-response", reason: "the first call returned no scrape" }
          : { kind: "graded", applicability: "graded", fields: answer.map((f) => ({ name: f.name, pass: f.pass || uniform(`raw|${provider}|${t.id}|${f.name}`) < 0.5 })) };
      return [{ taskId: `v3-${t.source}-${t.id}`, provider, success: !late && fields.every((f) => f.pass), fields: answer, staleContent: stale, raw }];
    }),
  );
  const scored = (fields: V3Rows["attempts"][number]["fields"]) => ({ kind: "graded" as const, success: fields.every((f) => f.pass), fields });
  const controls = TASKS.flatMap((t) => [
    // No tool: the model alone gets one Hugging Face task right from memory.
    { control: "no-tool" as const, taskId: `v3-${t.source}-${t.id}`, window: scored(graded(t, (name) => t.id === "hf1" || (t.id === "a2" && name === "genre"))) },
    t.id === "s4"
      ? { control: "correct-page" as const, taskId: `v3-${t.source}-${t.id}`, window: { kind: "excluded" as const, exclusion: "page-lag" as const } }
      : { control: "correct-page" as const, taskId: `v3-${t.source}-${t.id}`, window: scored(graded(t, (name) => !(t.id === "h2" && name === "site"))) },
  ]);
  const freeze: V3Rows["freeze"] = {
    replacements: [{ set: "core", stratum: "mastodon/js", dropped: "mastodon:example.social/1", reason: "field display-name fails the gradability gate and no visible, gradable replacement with a saved key is left", replacement: { entity: "mastodon:hachyderm.io/1", taskId: "v3-mastodon-m2" } }],
    replacedFields: [],
  };
  return { campaign: "fixture (fake rows)", tasks, attempts, controlCore: tasks.map((t) => t.taskId), controls, freeze };
}
