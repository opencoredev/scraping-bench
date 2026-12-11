import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { evidence, fakeProvider, harness, hnPage, hnTask, serveHn, TEST_TOKEN, virtualClock, windowEnv } from "../testing/v3-harness.ts";
import { memoryApiLedger } from "./attempt.ts";
import { readWindows, runPhase, unitKey } from "./campaign.ts";
import { configuredCredentials, findLeaks } from "./credentials.ts";
import { oracleRequests } from "./oracle.ts";
import { parseV3RunId } from "./profile.ts";
import { classify, labelDrift, rotatingOrder, runWindow, type FetchSummary } from "./window.ts";

const right = (n: number) => (url: string) => (void url, evidence({ title: `Story number ${n}`, author: "pg", site: "example.org" }));
const lines = async (path: string) => (await readFile(path, "utf8")).trim().split("\n").map((l): unknown => JSON.parse(l));
const kinds = z.array(z.object({ kind: z.string() }).passthrough());

test("a stable window: every fetch agrees, both renders agree, attempts run in seeded rotating order, then the marker", { timeout: 60_000 }, async () => {
  const h = await harness();
  try {
    const env = await windowEnv(h, "wb-v3-stable");
    serveHn(h.site, 1);
    const a = fakeProvider({ id: "firecrawl", markdown: right(1) });
    const b = fakeProvider({ id: "linkup", markdown: right(1) });
    const { close, rows } = await runWindow({ env, frozen: hnTask(1), subject: { kind: "providers", providers: [a, b] }, index: 0, retryOf: null });
    assert.deepEqual(close.status, { kind: "eligible" });
    assert.equal(close.labelDrift, false);
    // open, before and after each of 2 attempts, close.
    assert.deepEqual(close.oracle.fetches.map((f) => f.phase), ["open", "before", "after", "before", "after", "close"]);
    assert.equal(close.oracle.distinctKeys, 1);
    assert.deepEqual(close.references.map((r) => [r.phase, r.kind]), [["open", "agree"], ["close", "agree"]]);
    assert.deepEqual(close.probes.map((p) => p.label), ["static", "static"]);
    assert.equal(rows.length, 2);
    assert.ok(rows.every((r) => r.success && r.windowId === close.windowId));
    assert.ok(rows.every((r) => r.raw?.kind === "graded" && r.raw.fields.every((f) => f.pass)), "the raw check passes on the first call");
    assert.deepEqual([a.calls, b.calls], [["https://news.ycombinator.com/item?id=1"], ["https://news.ycombinator.com/item?id=1"]]);
    // The window id is persisted first and the marker last.
    const w = kinds.parse(await lines(join(env.storage.directory, "windows.jsonl")));
    assert.deepEqual(w.map((l) => l.kind), ["window-open", "window-close"]);
    // The order rotates with the task's position.
    const o0 = rotatingOrder("test-seed", ["firecrawl", "linkup", "string"], (x) => x, 0);
    const o1 = rotatingOrder("test-seed", ["firecrawl", "linkup", "string"], (x) => x, 1);
    assert.deepEqual(o1, [...o0.slice(1), o0[0]]);
    assert.deepEqual(close.attempts.map((x) => x.provider), rotatingOrder("test-seed", ["firecrawl", "linkup"], (x) => x, 0));
  } finally {
    await h.close();
    await rm(h.root, { recursive: true, force: true });
  }
});

test("per-provider fetches happen at most every interval; skipped ones are recorded as skipped", { timeout: 60_000 }, async () => {
  const h = await harness();
  try {
    const env = await windowEnv(h, "wb-v3-interval", { intervalMs: 60_000, clock: virtualClock() });
    serveHn(h.site, 2);
    const { close } = await runWindow({ env, frozen: hnTask(2), subject: { kind: "providers", providers: [fakeProvider({ id: "firecrawl", markdown: right(2) }), fakeProvider({ id: "linkup", markdown: right(2) })] }, index: 0, retryOf: null });
    assert.deepEqual(close.oracle.fetches.map((f) => f.phase), ["open", "close"]);
    assert.equal(close.oracle.skipped, 4);
    assert.deepEqual(close.status, { kind: "eligible" });
    const skipped = kinds.parse(await lines(join(env.storage.directory, "oracle.jsonl"))).filter((l) => l.kind === "oracle-skipped");
    assert.equal(skipped.length, 4);
  } finally {
    await h.close();
    await rm(h.root, { recursive: true, force: true });
  }
});

test("an unstable key: a changed value inside the window excludes it and stops further dispatch", { timeout: 60_000 }, async () => {
  const h = await harness();
  try {
    const env = await windowEnv(h, "wb-v3-unstable");
    serveHn(h.site, 3);
    const url = oracleRequests("hn", "3")[0].url;
    // The first provider's scrape coincides with the publisher editing the title.
    const first = fakeProvider({ id: "firecrawl", markdown: (u) => (h.site.oracle.set(url, { status: 200, body: JSON.stringify({ id: 3, title: "Edited title", by: "pg", url: "https://www.example.org/a/b", type: "story" }) }), right(3)(u)) });
    const second = fakeProvider({ id: "linkup", markdown: right(3) });
    const order = rotatingOrder("test-seed", ["firecrawl", "linkup"], (x) => x, 0);
    const providers = order[0] === "firecrawl" ? [first, second] : [second, first];
    const { close } = await runWindow({ env, frozen: hnTask(3), subject: { kind: "providers", providers }, index: 0, retryOf: null });
    assert.deepEqual(close.status, { kind: "excluded", exclusion: "unstable" });
    if (order[0] === "firecrawl") {
      assert.equal(second.calls.length, 0, "nothing is dispatched once the exclusion is certain");
      assert.match(close.notDispatched[0]?.reason ?? "", /key changed/);
    }
    // A failed mid-window fetch is unstable too.
    const failedLater: FetchSummary[] = [{ phase: "open", kind: "ok", keySha256: "k" }, { phase: "after", kind: "failed", keySha256: null }, { phase: "close", kind: "ok", keySha256: "k" }];
    assert.deepEqual(classify({ fetches: failedLater, references: [{ kind: "agree" }, { kind: "agree" }], retry: false }), { kind: "excluded", exclusion: "unstable" });
  } finally {
    await h.close();
    await rm(h.root, { recursive: true, force: true });
  }
});

test("page-lag when both renders load and one disagrees; reference-unavailable when a render never loads", { timeout: 60_000 }, async () => {
  const h = await harness();
  try {
    const env = await windowEnv(h, "wb-v3-lag");
    serveHn(h.site, 4);
    serveHn(h.site, 5);
    const page4 = "https://news.ycombinator.com/item?id=4";
    const page5 = "https://news.ycombinator.com/item?id=5";
    // Task 4: the page reverts to an old title before the closing render; the API doesn't.
    const lagging = fakeProvider({ id: "firecrawl", markdown: (u) => (h.site.pages.set(page4, hnPage("A different title")), right(4)(u)) });
    const lag = await runWindow({ env, frozen: hnTask(4), subject: { kind: "providers", providers: [lagging] }, index: 0, retryOf: null });
    assert.deepEqual(lag.close.status, { kind: "excluded", exclusion: "page-lag" });
    assert.deepEqual(lag.close.references.map((r) => r.kind), ["agree", "disagree"]);
    // Task 5: the closing render fails twice (one retry), which is not evidence of disagreement.
    const failing = fakeProvider({ id: "firecrawl", markdown: (u) => (h.site.pages.set(page5, { ...hnPage("Story number 5"), down: true }), right(5)(u)) });
    const unavailable = await runWindow({ env, frozen: hnTask(5), subject: { kind: "providers", providers: [failing] }, index: 1, retryOf: null });
    assert.deepEqual(unavailable.close.status, { kind: "excluded", exclusion: "reference-unavailable" });
    assert.deepEqual(unavailable.close.references.map((r) => [r.kind, r.tries]), [["agree", 1], ["unavailable", 2]]);
    // A challenged opening render: nothing is dispatched; the window still closes.
    serveHn(h.site, 6);
    h.site.pages.set("https://news.ycombinator.com/item?id=6", { ...hnPage("Story number 6"), challenge: true });
    const never = fakeProvider({ id: "firecrawl", markdown: right(6) });
    const challenged = await runWindow({ env, frozen: hnTask(6), subject: { kind: "providers", providers: [never] }, index: 2, retryOf: null });
    assert.deepEqual(challenged.close.status, { kind: "excluded", exclusion: "reference-unavailable" });
    assert.equal(never.calls.length, 0);
  } finally {
    await h.close();
    await rm(h.root, { recursive: true, force: true });
  }
});

test("label drift: a probe giving another label flags the window, which stays eligible", { timeout: 60_000 }, async () => {
  const h = await harness();
  try {
    const env = await windowEnv(h, "wb-v3-drift");
    serveHn(h.site, 7);
    const page = "https://news.ycombinator.com/item?id=7";
    // Before the closing probe the page stops server-rendering the author.
    const p = fakeProvider({ id: "firecrawl", markdown: (u) => (h.site.pages.set(page, { js: ["Story number 7", "pg", "example.org"], noJs: ["Story number 7", "example.org"] }), right(7)(u)) });
    const { close } = await runWindow({ env, frozen: hnTask(7), subject: { kind: "providers", providers: [p] }, index: 0, retryOf: null });
    assert.deepEqual(close.status, { kind: "eligible" });
    assert.deepEqual(close.probes.map((x) => x.label), ["static", "js"]);
    assert.equal(close.labelDrift, true);
    assert.equal(labelDrift("static", [{ label: null }, { label: "static" }]), false, "an inconclusive probe is never drift");
  } finally {
    await h.close();
    await rm(h.root, { recursive: true, force: true });
  }
});

test("stale content: a failure answering an older key value is tagged, a plain wrong answer is not", { timeout: 60_000 }, async () => {
  const h = await harness();
  try {
    const env = await windowEnv(h, "wb-v3-stale");
    serveHn(h.site, 8);
    // `Old story 8` is the screening key's title.
    const stale = fakeProvider({ id: "firecrawl", markdown: () => evidence({ title: "Old story 8", author: "pg", site: "example.org" }) });
    const wrong = fakeProvider({ id: "linkup", markdown: () => evidence({ title: "Something else", author: "pg", site: "example.org" }) });
    const { close } = await runWindow({ env, frozen: hnTask(8), subject: { kind: "providers", providers: [stale, wrong] }, index: 0, retryOf: null });
    assert.deepEqual(close.status, { kind: "eligible" });
    const by = Object.fromEntries(close.attempts.map((x) => [x.provider, x]));
    assert.deepEqual([by.firecrawl?.success, by.firecrawl?.staleContent], [false, true]);
    assert.deepEqual([by.linkup?.success, by.linkup?.staleContent], [false, false]);
  } finally {
    await h.close();
    await rm(h.root, { recursive: true, force: true });
  }
});

test("budget stop before dispatch: a provider whose ledger can't fund the task's worst case is never called", { timeout: 60_000 }, async () => {
  const h = await harness();
  try {
    const env = await windowEnv(h, "wb-v3-budget");
    serveHn(h.site, 9);
    // Firecrawl's worst case is 2 × $0.025; $0.04 is left.
    const broke = fakeProvider({ id: "firecrawl", markdown: right(9), ledger: memoryApiLedger({ capUsd: 0.04 }) });
    const funded = fakeProvider({ id: "linkup", markdown: right(9) });
    const { close } = await runWindow({ env, frozen: hnTask(9), subject: { kind: "providers", providers: [broke, funded] }, index: 0, retryOf: null });
    assert.equal(broke.calls.length, 0);
    assert.deepEqual(close.notDispatched, [{ provider: "firecrawl", reason: "not run: balance (the provider's ledger can't fund this task's worst case)" }]);
    assert.deepEqual(close.attempts.map((x) => x.provider), ["linkup"]);
    const calls = kinds.parse(await lines(join(env.storage.directory, "calls.jsonl")));
    assert.ok(!calls.some((c) => c.provider === "firecrawl"), "no ledger event for the provider that wasn't run");
  } finally {
    await h.close();
    await rm(h.root, { recursive: true, force: true });
  }
});

test("an oracle failure at the opening fetch defers the task; its one retry at run end decides", { timeout: 60_000 }, async () => {
  const h = await harness();
  try {
    const env = await windowEnv(h, "wb-v3-oracle-down");
    serveHn(h.site, 10);
    serveHn(h.site, 11);
    h.site.oracle.set(oracleRequests("hn", "10")[0].url, { status: 503, body: "" });
    h.site.oracle.set(oracleRequests("hn", "11")[0].url, { status: 503, body: "" });
    const p = fakeProvider({ id: "firecrawl", markdown: right(10) });
    const units = [hnTask(10), hnTask(11)].map((frozen) => ({ frozen, subject: { kind: "providers" as const, providers: [p] } }));
    // Task 11's API recovers by the end of the run; task 10's doesn't.
    let windows = 0;
    const { outcomes } = await runPhase({
      root: h.root, runId: parseV3RunId("wb-v3-oracle-down"), campaign: "t", phase: "core", freezeManifestSha256: "f", implementationSha256: "i", client: "test", units, budget: null,
      env: { ...env, oracle: () => env.oracle },
      report: () => {
        if (++windows === 2) h.site.oracle.set(oracleRequests("hn", "11")[0].url, { status: 200, body: JSON.stringify({ id: 11, title: "Story number 11", by: "pg", url: "https://www.example.org/a/b", type: "story" }) });
      },
    });
    const o10 = outcomes.get(unitKey("hn/10", "providers"));
    const o11 = outcomes.get(unitKey("hn/11", "providers"));
    assert.deepEqual(o10?.kind === "closed" ? o10.close.status : null, { kind: "excluded", exclusion: "oracle-unavailable" });
    assert.deepEqual(o11?.kind === "closed" ? o11.close.status : null, { kind: "eligible" }, "task 11's retry window found its API back");
    assert.equal(p.calls.length, 1, "only task 11's retry window dispatched");
  } finally {
    await h.close();
    await rm(h.root, { recursive: true, force: true });
  }
});

test("an interrupted window is excluded whole on resume and never rerun; the next task runs in a new window", { timeout: 60_000 }, async () => {
  const h = await harness();
  try {
    serveHn(h.site, 12);
    serveHn(h.site, 13);
    const controller = new AbortController();
    const env = await windowEnv(h, "wb-v3-resume", { signal: controller.signal });
    // The first attempt of task 12 is cut off (a crash, a Ctrl-C) before its window closes.
    const p = fakeProvider({ id: "firecrawl", markdown: (u) => (u.endsWith("12") ? controller.abort() : undefined, right(u.endsWith("12") ? 12 : 13)(u)) });
    const units = [hnTask(12), hnTask(13)].map((frozen) => ({ frozen, subject: { kind: "providers" as const, providers: [p] } }));
    const args = { root: h.root, runId: parseV3RunId("wb-v3-resume"), campaign: "t", phase: "core", freezeManifestSha256: "f", implementationSha256: "i", client: "test", units, budget: null };
    await assert.rejects(runPhase({ ...args, env: { ...env, oracle: () => env.oracle } }), /window-interrupted/);
    const fresh = await windowEnv(h, "wb-v3-resume");
    const resumed = await runPhase({ ...args, env: { ...fresh, oracle: () => fresh.oracle } });
    const o12 = resumed.outcomes.get(unitKey("hn/12", "providers"));
    const o13 = resumed.outcomes.get(unitKey("hn/13", "providers"));
    assert.equal(o12?.kind, "interrupted");
    assert.deepEqual(o13?.kind === "closed" ? o13.close.status : null, { kind: "eligible" });
    const windows = await readWindows(env.storage);
    assert.equal(windows.get(unitKey("hn/12", "providers"))?.length, 1, "never rerun");
    // The interrupted window's row is kept.
    const rows = z.array(z.object({ taskId: z.string(), windowId: z.string() }).passthrough()).parse(await lines(join(env.storage.directory, "results.jsonl")));
    assert.ok(rows.some((r) => r.taskId === "hn/12" && r.windowId === (o12?.kind === "interrupted" ? o12.windowId : "")));
    // A resume with other units is refused.
    await assert.rejects(runPhase({ ...args, units: units.slice(1), env: { ...fresh, oracle: () => fresh.oracle } }), /other units/);
  } finally {
    await h.close();
    await rm(h.root, { recursive: true, force: true });
  }
});

test("no configured credential appears anywhere under the public results directory", { timeout: 60_000 }, async () => {
  const h = await harness();
  const secrets = { WEB_BENCH_TEST_PROVIDER_API_KEY: "fc-test-credential-0123456789", WEB_BENCH_TEST_PROXY_TOKEN: TEST_TOKEN };
  Object.assign(process.env, secrets);
  try {
    const env = await windowEnv(h, "wb-v3-creds");
    serveHn(h.site, 14);
    // The oracle echoes a credential in a header and its body; the provider's page text contains one too.
    h.site.oracle.set(oracleRequests("hn", "14")[0].url, { status: 200, body: JSON.stringify({ id: 14, title: "Story number 14", by: "pg", url: "https://www.example.org/a/b", type: "story", echo: secrets.WEB_BENCH_TEST_PROVIDER_API_KEY }), headers: { "x-echo": secrets.WEB_BENCH_TEST_PROVIDER_API_KEY } });
    const p = fakeProvider({ id: "firecrawl", markdown: () => `${right(14)("")}\nkey=${secrets.WEB_BENCH_TEST_PROVIDER_API_KEY}` });
    const { close } = await runWindow({ env, frozen: hnTask(14), subject: { kind: "providers", providers: [p] }, index: 0, retryOf: null });
    assert.deepEqual(close.status, { kind: "eligible" });
    const credentials = configuredCredentials({ env: process.env, envFile: `FIRECRAWL_API_KEY=${secrets.WEB_BENCH_TEST_PROVIDER_API_KEY}\n` });
    assert.ok(credentials.includes(secrets.WEB_BENCH_TEST_PROVIDER_API_KEY) && credentials.includes(TEST_TOKEN));
    assert.deepEqual(await findLeaks({ dir: h.root, credentials }), []);
    // The scanner does see the private copies, which hold complete bodies.
    const privateLeaks = await findLeaks({ dir: join(h.root, "raw-private", "wb-v3-creds"), credentials });
    assert.ok(privateLeaks.length > 0);
  } finally {
    for (const k of Object.keys(secrets)) delete process.env[k];
    await h.close();
    await rm(h.root, { recursive: true, force: true });
  }
});
