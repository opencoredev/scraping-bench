import { test } from "node:test";
import assert from "node:assert/strict";
import type { Label } from "./match.ts";
import {
  allocate, drawView, overlapsV2, poolView, QUOTAS, quotaMet, splitSource, unitOf, v2EntityKeys, walk,
  type Admitted, type PoolSource, type Step,
} from "./pool.ts";
import { raiseHostGap, waitTurn } from "./sources.ts";

const SEED = "v3-screen-20261109";
const app = (id: string, label: Label = "static"): Admitted => ({ source: "appstore", id, operator: "apple", stack: "appstore", label });
const toot = (server: string, label: Label = "js"): Admitted => ({ source: "mastodon", id: `${server}/1`, operator: server, stack: "mastodon", label });

test("the split is a pure function of the seed and the admitted set, whatever the input order", () => {
  const admitted = Array.from({ length: 14 }, (_, i) => app(String(1000 + i)));
  const a = splitSource(SEED, admitted, { dev: 2 });
  const b = splitSource(SEED, [...admitted].reverse(), { dev: 2 });
  assert.deepEqual(a, b);
  assert.equal(a.dev.length, 2);
  assert.equal(a.core.length, 12);
  const other = splitSource("another-seed", admitted, { dev: 2 });
  assert.notDeepEqual(other.dev.map((x) => x.id), a.dev.map((x) => x.id));
});

test("dev and core are disjoint and cover every admitted entity; dev fills first when a source is short", () => {
  const admitted = Array.from({ length: 5 }, (_, i) => toot(`s${i}.social`));
  const { dev, core } = splitSource(SEED, admitted, { dev: 2 });
  assert.equal(dev.length, 2);
  assert.equal(core.length, 3);
  const devUnits = new Set(dev.map(unitOf));
  assert.ok(core.every((c) => !devUnits.has(unitOf(c))));
  assert.deepEqual(new Set([...dev, ...core].map((x) => x.id)), new Set(admitted.map((x) => x.id)));
  assert.deepEqual(splitSource(SEED, admitted.slice(0, 1), { dev: 2 }), { dev: admitted.slice(0, 1), core: [] });
});

test("per-task-operator sources split by operator, and a repeated operator is refused", () => {
  assert.equal(unitOf(toot("a.social")), "a.social");
  assert.equal(unitOf(app("42")), "42");
  const twice = [toot("a.social"), { ...toot("a.social"), id: "a.social/2" }];
  assert.throws(() => splitSource(SEED, twice, { dev: 1 }), /admitted twice/);
});

type Fake = { readonly id: string; readonly kind: Step<string>["kind"] };
const fakeStep = (seen: string[]) => async (e: Fake): Promise<Step<string>> => {
  seen.push(e.id);
  if (e.kind === "admitted") return { kind: "admitted", row: e.id, admitted: app(e.id) };
  return { kind: e.kind, row: e.id };
};
const entries = (kinds: Fake["kind"][]) => kinds.map((kind, i) => ({ id: String(i), kind }));

test("the walk stops as soon as the quota is met after splitting", async () => {
  const seen: string[] = [];
  const r = await walk({ seed: SEED, entries: entries(Array(10).fill("admitted")), quota: { core: 3, dev: 2, cap: 60, capCounts: "in-frame" }, step: fakeStep(seen) });
  assert.equal(r.stop, "quota-met");
  assert.equal(r.admitted.length, 5);
  assert.deepEqual(seen, ["0", "1", "2", "3", "4"]);
  assert.ok(quotaMet(SEED, r.admitted, { core: 3, dev: 2 }));
  assert.equal(quotaMet(SEED, r.admitted.slice(0, 4), { core: 3, dev: 2 }), false);
});

test("the walk stops at the screening cap; with an in-frame cap, entries outside the frame don't count against it", async () => {
  const seen: string[] = [];
  const kinds: Fake["kind"][] = ["outside-frame", "rejected", "admitted", "outside-frame", "rejected", "admitted", "admitted", "admitted"];
  const r = await walk({ seed: SEED, entries: entries(kinds), quota: { core: 12, dev: 2, cap: 4, capCounts: "in-frame" }, step: fakeStep(seen) });
  assert.equal(r.stop, "cap-reached");
  assert.equal(r.screened, 4);
  assert.equal(r.walked, 6);
  assert.deepEqual(r.rows, ["0", "1", "2", "3", "4", "5"]);
  assert.equal(r.admitted.length, 2);
});

test("with an attempted cap, every entry walked counts against it, key-less ones included", async () => {
  const seen: string[] = [];
  const kinds: Fake["kind"][] = ["outside-frame", "rejected", "admitted", "outside-frame", "rejected", "admitted", "admitted", "admitted"];
  const r = await walk({ seed: SEED, entries: entries(kinds), quota: { core: 12, dev: 2, cap: 4, capCounts: "attempted" }, step: fakeStep(seen) });
  assert.equal(r.stop, "cap-reached");
  assert.equal(r.walked, 4);
  assert.equal(r.screened, 2);
  assert.deepEqual(seen, ["0", "1", "2", "3"]);
  assert.equal(r.admitted.length, 1);
  // A list that ends exactly at the cap reports the cap, not an exhausted list.
  const exact = await walk({ seed: SEED, entries: entries(["outside-frame", "rejected"]), quota: { core: 12, dev: 2, cap: 2, capCounts: "attempted" }, step: fakeStep([]) });
  assert.equal(exact.stop, "cap-reached");
});

test("the walk reports an exhausted list, and a quota met on the last entry", async () => {
  const short = await walk({ seed: SEED, entries: entries(["admitted", "rejected"]), quota: { core: 12, dev: 2, cap: 60, capCounts: "attempted" }, step: fakeStep([]) });
  assert.equal(short.stop, "list-exhausted");
  const exact = await walk({ seed: SEED, entries: entries(["admitted", "admitted"]), quota: { core: 1, dev: 1, cap: 60, capCounts: "attempted" }, step: fakeStep([]) });
  assert.equal(exact.stop, "quota-met");
});

test("plan quotas: Mastodon 24+2 of 30 servers attempted, Shopify 30+4 of 60 stores found, others 12+2", () => {
  assert.deepEqual(QUOTAS.mastodon, { core: 24, dev: 2, cap: 30, capCounts: "attempted" });
  assert.deepEqual(QUOTAS.shopify, { core: 30, dev: 4, cap: 60, capCounts: "attempted" });
  for (const s of ["appstore", "steam", "npm"] as const) assert.deepEqual(QUOTAS[s], { core: 12, dev: 2, cap: 60, capCounts: "attempted" });
  // The recipe's frame is defined by the key: repos with a release, items with a URL, accounts with an original post.
  for (const s of ["github", "hn"] as const) assert.deepEqual(QUOTAS[s], { core: 12, dev: 2, cap: 60, capCounts: "in-frame" });
  for (const s of ["crates", "huggingface"] as const) assert.deepEqual(QUOTAS[s], { core: 12, dev: 2, cap: 40, capCounts: "attempted" });
  assert.deepEqual(QUOTAS.bluesky, { core: 12, dev: 2, cap: 40, capCounts: "in-frame" });
  assert.equal("stackexchange" in QUOTAS, false);
});

const counts = (staticN: number, js: number, prot = 0): Record<Label, number> => ({ static: staticN, js, protected: prot });
const total = (a: ReadonlyMap<PoolSource, Record<Label, number>>) => [...a.values()].reduce((t, c) => t + c.static + c.js + c.protected, 0);

const sizeOf = (c: Record<Label, number> | undefined) => (c ? c.static + c.js + c.protected : 0);

test("allocation: shares of 60 proportional to effective caps, leftovers to the largest remainders", () => {
  // The phase 1b core pool: Shopify 5 (effective cap 5), Mastodon 24 (16), eight single-operator sources with 8+ (8 each).
  const pool = new Map<PoolSource, Record<Label, number>>([
    ["shopify", counts(5, 0)], ["mastodon", counts(0, 24)], ["appstore", counts(12, 0)], ["steam", counts(12, 0)],
    ["github", counts(0, 12)], ["hn", counts(12, 0)], ["crates", counts(0, 12)], ["npm", counts(0, 0, 8)],
    ["bluesky", counts(6, 6)], ["huggingface", counts(12, 0)],
  ]);
  const a = allocate({ seed: SEED, pool });
  assert.equal(total(a), 60);
  // Effective caps sum to 85: Mastodon 60*16/85 = 11.29, Shopify 3.53, single-operator 5.65. Floors give 54; the six
  // leftovers go to six of the eight single-operator sources (remainder .65 beats Shopify's .53 and Mastodon's .29).
  assert.deepEqual(Object.fromEntries([...a].map(([s, c]) => [s, sizeOf(c)])), {
    shopify: 3, mastodon: 11, appstore: 6, steam: 5, github: 6, hn: 5, crates: 6, npm: 6, bluesky: 6, huggingface: 6,
  });
  // Within a source, labels follow the pool's proportions: Bluesky's even pool splits evenly.
  assert.deepEqual(a.get("bluesky"), counts(3, 3));
  assert.deepEqual(allocate({ seed: SEED, pool: new Map([...pool].reverse()) }), a);
  // The tie among equal remainders is broken by SHA-256(seed + source), so another seed can pick other sources.
  const other = allocate({ seed: "another-seed", pool });
  assert.equal(total(other), 60);
  assert.equal(sizeOf(other.get("mastodon")), 11);
});

test("allocation: no source gets more than its core pool, and small pools leave the core under 60", () => {
  const small = allocate({ seed: SEED, pool: new Map<PoolSource, Record<Label, number>>([["shopify", counts(25, 5)], ["github", counts(0, 3)], ["mastodon", counts(0, 24)]]) });
  // Effective caps 20 + 3 + 16 = 39 < 60: every source gets its effective cap.
  assert.deepEqual([sizeOf(small.get("shopify")), sizeOf(small.get("github")), sizeOf(small.get("mastodon"))], [20, 3, 16]);
  assert.equal(total(small), 39);
  // A source with a pool under its cap is limited by the pool before shares are computed.
  const pool = new Map<PoolSource, Record<Label, number>>([["shopify", counts(30, 0)], ["mastodon", counts(0, 30)], ["npm", counts(0, 0, 2)], ...(["appstore", "steam", "github", "hn", "crates", "bluesky", "huggingface"] as const).map((s) => [s, counts(10, 0)] as const)]);
  const a = allocate({ seed: SEED, pool });
  assert.equal(total(a), 60);
  for (const [s, c] of a) assert.ok(sizeOf(c) <= sizeOf(pool.get(s)), `${s} got ${sizeOf(c)}`);
  // Effective caps 20 + 16 + 2 + 7 * 8 = 94: npm 60*2/94 = 1.28 rounds to 1 or 2, never more than its 2.
  assert.ok(sizeOf(a.get("npm")) <= 2);
  assert.equal(total(allocate({ seed: SEED, pool: new Map() })), 0);
});

test("per-label rule on the draw: GitHub's share counts once per task, each Mastodon task is its own operator", () => {
  const passing = drawView(new Map<PoolSource, Record<Label, number>>([["github", counts(0, 7)], ["crates", counts(0, 7)], ["bluesky", counts(0, 3)], ["mastodon", counts(0, 7)]]), "js");
  assert.equal(passing.tasks, 24);
  assert.equal(passing.operators, 10);
  assert.deepEqual(passing.stacks, ["bluesky", "crates", "github", "mastodon"]);
  assert.equal(passing.largestOperator?.share, 0.292);
  assert.equal(passing.passes, true);
  const tooConcentrated = drawView(new Map<PoolSource, Record<Label, number>>([["github", counts(0, 8)], ["crates", counts(0, 8)], ["mastodon", counts(0, 6)]]), "js");
  assert.equal(tooConcentrated.passes, false);
  const tooFew = drawView(new Map<PoolSource, Record<Label, number>>([["npm", counts(0, 0, 3)]]), "protected");
  assert.deepEqual([tooFew.tasks, tooFew.operators, tooFew.passes], [3, 1, false]);
  assert.equal(drawView(new Map(), "static").largestOperator, null);
});

test("per-label rule on the pool counts every core entity", () => {
  const core = [...Array.from({ length: 12 }, (_, i) => app(String(i))), ...Array.from({ length: 3 }, (_, i) => toot(`s${i}.social`, "static"))];
  const v = poolView(core, "static");
  assert.deepEqual([v.tasks, v.operators, v.stacks.length, v.largestOperator?.operator, v.passes], [15, 4, 2, "appstore:apple", false]);
});

test("v2 overlap: repos, crates, npm packages and hosts from the v2 task bank are recognised", () => {
  const keys = v2EntityKeys([
    "https://api.github.com/repos/Vercel/next.js/releases/latest",
    "https://github.com/astral-sh/uv/releases/tag/0.13.1",
    "https://crates.io/api/v1/crates/serde",
    "https://registry.npmjs.org/@types%2Fnode",
    "https://www.npmjs.com/package/react",
    "https://mastodon.social/@someone",
    "not a url",
  ]);
  assert.equal(overlapsV2(keys, { source: "github", id: "vercel/next.js", operator: "github" }), true);
  assert.equal(overlapsV2(keys, { source: "github", id: "astral-sh/uv", operator: "github" }), true);
  assert.equal(overlapsV2(keys, { source: "github", id: "astral-sh/ruff", operator: "github" }), false);
  assert.equal(overlapsV2(keys, { source: "crates", id: "serde", operator: "rust-foundation" }), true);
  assert.equal(overlapsV2(keys, { source: "crates", id: "serde_json", operator: "rust-foundation" }), false);
  assert.equal(overlapsV2(keys, { source: "npm", id: "@types/node", operator: "npm" }), true);
  assert.equal(overlapsV2(keys, { source: "npm", id: "react", operator: "npm" }), true);
  assert.equal(overlapsV2(keys, { source: "mastodon", id: "mastodon.social/1", operator: "mastodon.social" }), true);
  assert.equal(overlapsV2(keys, { source: "mastodon", id: "hachyderm.io/1", operator: "hachyderm.io" }), false);
});

test("a raised host gap (a robots.txt Crawl-delay) paces later requests to that host", async () => {
  const host = `gap-test-${process.pid}.invalid`;
  raiseHostGap(host, 150);
  raiseHostGap(host, 50); // never lowers
  await waitTurn(host, 10);
  const start = Date.now();
  await waitTurn(host, 10);
  assert.ok(Date.now() - start >= 140, `waited ${Date.now() - start} ms`);
});
