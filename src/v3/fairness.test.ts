import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Adapter, CallContext, ToolOutcome } from "../core/types.ts";
import { withExtra } from "../adapters/settings.ts";
import { firecrawl } from "../adapters/firecrawl.ts";
import { billingRefusalResponse } from "../adapters/http.ts";
import { truncateOutput } from "../agent/evidence.ts";
import { summarizeV3 } from "../../measure/v3.ts";
import { string } from "../adapters/string.ts";
import { Storage } from "../run/storage.ts";
import { summarizeFairness } from "../../measure/v3-fair.ts";
import { renderFairness, renderV3Report } from "../../measure/v3-report.ts";
import type { V3Rows } from "../../measure/v3.ts";
import { evidence, fakeProvider, harness, hnTask, matrix, serveHn, windowEnv } from "../testing/v3-harness.ts";
import { ProviderBudgetError } from "./agent.ts";
import { memoryApiLedger, publicRejection, realProvider } from "./attempt.ts";
import { runPhase } from "./campaign.ts";
import { V3_RUN_PROTOCOL } from "./campaign.ts";
import { loadRecommended, parseRecommended, RECOMMENDED_FILES, RECOMMENDED_FILES_V31, sameAsDefault } from "./lanes.ts";
import { loadSettingsMatrix, MATRIX_V32 } from "./matrix.ts";
import { driftOf } from "./phases.ts";
import { parseV3RunId } from "./profile.ts";
import { planProviders, parseWorksheet, readSignedLedger, walletApiLedger } from "./budget.ts";
import { heldProviders, refusedProviders } from "./campaign.ts";
import { billingStops, physicalSpend } from "./phases.ts";
import { isBillingRefusal, providerSession, publicUrl, stopRegistry as sessionStops, UnsafeUrlError } from "./session.ts";
import { readWallet } from "./wallet.ts";
import { runWindow, stopRegistry } from "./window.ts";

const REPO = new URL("../../", import.meta.url).pathname;
const ok = (markdown: string): ToolOutcome => ({ kind: "ok", data: { track: "scrape", markdown, finalUrl: null }, ms: 5, billing: { usd: 0.001, basis: "reported", credits: 1 } });
const err = (status: number, message: string): ToolOutcome => ({ kind: "error", error: "http-4xx", message, status, ms: 5, billing: { usd: 0, basis: "list-price", credits: null } });
const refusal = (status: number): ToolOutcome => ({ kind: "error", error: "http-4xx", message: "refused", status, providerStatus: status, billingRefusal: true, ms: 5, billing: { usd: 0, basis: "list-price", credits: null } });
const defaults = { location: { kind: "provider-default" as const }, cache: { kind: "provider-default" as const } };
const ctx = (extra?: Readonly<Record<string, string | number | boolean>>): CallContext => ({ lane: "default", timeoutMs: 1000, signal: AbortSignal.timeout(60_000), scrapeSettings: { location: { kind: "country", country: "US" }, cache: { kind: "off" }, ...(extra ? { extra } : {}) } });

test("recommended-lane fields merge into the request body, nested where named, and never replace a value", () => {
  const body = { url: "u", sharedParams: { country: "US" }, maxAgeMs: 0 };
  assert.equal(withExtra(body, ctx()), body, "no extra fields: the same body object, so default-lane bytes are unchanged");
  assert.deepEqual(withExtra(body, ctx({ "sharedParams.mainContentOnly": true, executeJS: true })), { url: "u", sharedParams: { country: "US", mainContentOnly: true }, maxAgeMs: 0, executeJS: true });
  assert.deepEqual(body, { url: "u", sharedParams: { country: "US" }, maxAgeMs: 0 }, "the input body is not mutated");
  assert.throws(() => withExtra(body, ctx({ maxAgeMs: 5 })), /would replace/);
  assert.throws(() => withExtra(body, ctx({ "url.x": 1 })), /non-object/);
  assert.deepEqual(withExtra(body, ctx({ maxAgeMs: 0 })), body, "restating the same value is allowed");
});

test("a billing or quota refusal is a provider 402, or a 403 or 429 whose body names credits, quota or payment; a rate limit is not", () => {
  assert.equal(billingRefusalResponse(402, ""), true);
  assert.equal(billingRefusalResponse(429, "Too Many Requests"), false);
  assert.equal(billingRefusalResponse(429, "Monthly quota exceeded"), true, "a plain-text body counts");
  assert.equal(billingRefusalResponse(403, JSON.stringify({ error: { code: "FORBIDDEN", message: "Out of credits" } })), true, "a nested message beside a code counts");
  assert.equal(billingRefusalResponse(403, "Forbidden"), false);
  assert.equal(isBillingRefusal(err(402, "Payment Required")), false, "a status alone, with no provider classification, is not a refusal");
  assert.equal(isBillingRefusal(refusal(402)), true);
  assert.equal(isBillingRefusal(ok("x")), false);
});

test("through the real adapters, only the provider's own API refusal is a billing refusal, never the target page's 402", async () => {
  const saved = { fetch: globalThis.fetch, fc: process.env.FIRECRAWL_API_KEY, st: process.env.STRING_API_KEY };
  process.env.FIRECRAWL_API_KEY = "fc-test-not-secret";
  process.env.STRING_API_KEY = "st-test-not-secret";
  let reply: () => Response = () => new Response("{}");
  globalThis.fetch = (async () => reply()) as typeof fetch;
  const scrape = (a: Adapter) => a.scrape?.({ url: "https://shop.test/p" }, ctx()) ?? Promise.reject(new Error("no scrape"));
  try {
    reply = () => Response.json({ success: true, data: { markdown: "Payment required to view", metadata: { statusCode: 402, url: "https://shop.test/p", title: "" } } });
    const target = await scrape(firecrawl);
    assert.equal(target.kind === "error" && target.status, 402, "the target page's 402 is still the call's failing status");
    assert.equal(isBillingRefusal(target), false, "but it is not the provider refusing");
    reply = () => new Response(JSON.stringify({ success: false, error: "Payment Required: insufficient credits" }), { status: 402 });
    const api = await scrape(firecrawl);
    assert.equal(isBillingRefusal(api), true);
    assert.equal(api.kind === "error" && api.providerStatus, 402);
    reply = () => new Response(JSON.stringify({ error: { code: "FORBIDDEN", message: "Out of credits" } }), { status: 403 });
    assert.equal(isBillingRefusal(await scrape(firecrawl)), true);
    reply = () => new Response("Daily quota exceeded", { status: 429, headers: { "Content-Type": "text/plain" } });
    assert.equal(isBillingRefusal(await scrape(firecrawl)), true, "a plain-text 429 naming quota");
    reply = () => new Response("Too Many Requests", { status: 429 });
    assert.equal(isBillingRefusal(await scrape(firecrawl)), false, "a plain rate limit");
    reply = () => new Response("paywalled page", { status: 200, headers: { "x-status-code": "402", "x-billed-request-type": "request_standard" } });
    const relayed = await scrape(string);
    assert.equal(relayed.kind === "error" && relayed.status, 402);
    assert.equal(isBillingRefusal(relayed), false, "String relays the target's 402 in a header: not a refusal");
  } finally {
    globalThis.fetch = saved.fetch;
    if (saved.fc === undefined) delete process.env.FIRECRAWL_API_KEY;
    else process.env.FIRECRAWL_API_KEY = saved.fc;
    if (saved.st === undefined) delete process.env.STRING_API_KEY;
    else process.env.STRING_API_KEY = saved.st;
  }
});

test("the provider session replays a URL it already fetched and holds the window to its physical-call allowance", async () => {
  const root = await mkdtemp(join(tmpdir(), "web-bench-v3-session-"));
  try {
    const storage = new Storage(root, parseV3RunId("wb-v3-session"));
    await storage.init();
    const urls: string[] = [];
    const adapter: Adapter = { id: "firecrawl", displayName: "fake", cohort: "content-api", apiVersion: "fake", scrape: async ({ url }) => (urls.push(url), ok(`page ${url}`)) };
    const ledger = memoryApiLedger({ capUsd: 1 });
    const s = providerSession({ storage, adapter, ledger, settings: defaults, maxCallUsd: 0.025, base: { taskId: "t", provider: "firecrawl" }, windowId: "w" });
    const args = (url: string, seed: number) => ({ url, signal: AbortSignal.timeout(5000), caller: { kind: "agent" as const, seed }, attemptStartedAt: new Date().toISOString() });
    const [a, b, c] = await Promise.all([s.call(args("https://x.test/p", 1)), s.call(args("https://x.test/p", 2)), s.call(args("https://X.test/p", 3))]);
    assert.equal(urls.length, 1, "three runs, one physical call");
    assert.deepEqual([a.charged, b.charged, c.charged], [true, false, false], "only the run that made the call is charged for it");
    assert.equal(a.callId, b.callId);
    assert.equal(a.callId, c.callId, "URL normalization finds the same page");
    await s.call(args("https://x.test/other", 1));
    await assert.rejects(s.call(args("https://x.test/third", 1)), ProviderBudgetError, "a third distinct URL is past the 2-call allowance");
    assert.equal(urls.length, 2);
    const calls = (await storage.lines("calls.jsonl")) as { kind: string }[];
    assert.equal(calls.filter((c) => c.kind === "provider").length, 2);
    assert.equal(calls.filter((c) => c.kind === "replay").length, 2);
    assert.ok(Math.abs(ledger.spentUsd() - 0.002) < 1e-9, "the ledger holds the billed amount of the two physical calls");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

const sessionRoot = async (work: (storage: Storage) => Promise<void>) => {
  const root = await mkdtemp(join(tmpdir(), "web-bench-v3-session-"));
  try {
    const storage = new Storage(root, parseV3RunId("wb-v3-session"));
    await storage.init();
    await work(storage);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
};
const callArgs = (url: string, seed: number, signal = AbortSignal.timeout(5000)) => ({ url, signal, caller: { kind: "agent" as const, seed }, attemptStartedAt: new Date().toISOString() });

test("two runs asking for distinct cold URLs with one physical slot left: exactly one is dispatched", () =>
  sessionRoot(async (storage) => {
    const urls: string[] = [];
    const adapter: Adapter = { id: "firecrawl", displayName: "fake", cohort: "content-api", apiVersion: "fake", scrape: async ({ url }) => (urls.push(url), ok(`page ${url}`)) };
    const inner = memoryApiLedger({ capUsd: 1 });
    // A slow reservation: both runs would pass a cap checked only after it returns.
    const ledger = { ...inner, reserve: async (usd: number, id?: string) => (await new Promise((r) => setTimeout(r, 20)), inner.reserve(usd, id)) };
    const s = providerSession({ storage, adapter, ledger, settings: defaults, maxCallUsd: 0.025, base: { taskId: "t", provider: "firecrawl" }, windowId: "w" });
    await s.call(callArgs("https://x.test/p", 1));
    const results = await Promise.allSettled([s.call(callArgs("https://x.test/a", 1)), s.call(callArgs("https://x.test/b", 2))]);
    assert.deepEqual(results.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
    assert.ok(results.some((r) => r.status === "rejected" && r.reason instanceof ProviderBudgetError));
    assert.equal(urls.length, 2, "the cap of 2 physical calls holds");
  }));

test("a refusal stops the provider the moment the session sees it; a run that stops waiting never cancels the shared call", () =>
  sessionRoot(async (storage) => {
    const stopped = sessionStops();
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => (release = r));
    const urls: string[] = [];
    const adapter: Adapter = { id: "firecrawl", displayName: "fake", cohort: "content-api", apiVersion: "fake", scrape: async ({ url }, c) => (urls.push(url), await gate, c.signal.aborted ? err(408, "aborted") : url.endsWith("/refuse") ? refusal(402) : ok(`page ${url}`)) };
    const s = providerSession({ storage, adapter, ledger: memoryApiLedger({ capUsd: 1 }), settings: defaults, maxCallUsd: 0.025, base: { taskId: "t", provider: "firecrawl" }, windowId: "w", stopped });
    const impatient = new AbortController();
    const first = s.call(callArgs("https://x.test/p", 1));
    const second = s.call(callArgs("https://x.test/p", 2, impatient.signal));
    impatient.abort(new Error("seed 2 ran out of time"));
    await assert.rejects(second, /seed 2 ran out of time/, "the waiter ends on its own signal");
    release();
    const done = await first;
    assert.equal(done.outcome.kind, "ok", "the shared call ran to its own deadline, not the waiter's");
    const third = await s.call(callArgs("https://x.test/p", 3));
    assert.equal(third.callId, done.callId, "and stays cached for later runs");
    const refused = await s.call(callArgs("https://x.test/refuse", 1));
    assert.equal(refused.billingRefusal, true);
    assert.match(stopped.reason("firecrawl") ?? "", /HTTP 402/, "recorded when observed, before any run returns");
    await assert.rejects(s.call(callArgs("https://x.test/other", 2)), ProviderBudgetError);
    assert.equal(urls.length, 2);
  }));

test("a URL with credentials never reaches a provider, and public logs drop credential-like values", () =>
  sessionRoot(async (storage) => {
    const urls: string[] = [];
    const adapter: Adapter = { id: "firecrawl", displayName: "fake", cohort: "content-api", apiVersion: "fake", scrape: async ({ url }) => (urls.push(url), ok("x")) };
    const s = providerSession({ storage, adapter, ledger: memoryApiLedger({ capUsd: 1 }), settings: defaults, maxCallUsd: 0.025, base: { taskId: "t", provider: "firecrawl" }, windowId: "w" });
    await assert.rejects(s.call({ ...callArgs("https://user:pw@x.test/p", 1), caller: { kind: "raw" } }), UnsafeUrlError);
    assert.equal(urls.length, 0);
    assert.equal(publicUrl("https://user:pw@x.test/p?id=7&api_key=abc&Token=t#access_token=f"), "https://x.test/p?id=7&api_key=%5BREDACTED%5D&Token=%5BREDACTED%5D");
    assert.equal(publicUrl("not a url secret-123"), "[unparseable URL withheld]", "fails closed");
    await s.call(callArgs("https://x.test/p?id=7&access_token=tok-NOT-FOR-LOGS", 1));
    const logged = JSON.stringify(await storage.lines("calls.jsonl"));
    assert.ok(!logged.includes("tok-NOT-FOR-LOGS"), "the token value is not in calls.jsonl");
  }));

test("the recommended configs load, differ from the default lane only where docs recommend more, and can't reset matrix fields", async () => {
  const configs = await loadRecommended(REPO, matrix, Object.fromEntries(RECOMMENDED_FILES_V31.map((f) => [f, ""])));
  assert.deepEqual(Object.entries(configs).filter(([, c]) => !sameAsDefault(c)).map(([p]) => p).sort(), ["contextdev", "linkup", "string"]);
  assert.deepEqual(configs.string?.request, { executeJS: true, waitUntil: "networkidle" });
  const v32 = await loadSettingsMatrix(new URL(`../../${MATRIX_V32}`, import.meta.url));
  const configs32 = await loadRecommended(REPO, v32, Object.fromEntries(RECOMMENDED_FILES.map((f) => [f, ""])));
  assert.deepEqual(Object.entries(configs32).filter(([, c]) => !sameAsDefault(c)).map(([p]) => p).sort(), ["contextdev", "linkup", "string"]);
  const text = await readFile(join(REPO, "providers/v3-recommended/contextdev.json"), "utf8");
  const clash = JSON.stringify({ ...JSON.parse(text), request: { "sharedParams.country": "DE" } });
  assert.throws(() => parseRecommended(clash, "contextdev", matrix), /matrix fields/);
  assert.throws(() => parseRecommended(text, "linkup", matrix), /names contextdev/);
});

test("a window runs raw mode, then three agent runs on each lane; the recommended lane sends its config; a 402 stops the provider", { timeout: 120_000 }, async () => {
  const h = await harness();
  try {
    const env = await windowEnv(h, "wb-v3-lanes");
    serveHn(h.site, 21);
    serveHn(h.site, 22);
    const seen: (Readonly<Record<string, unknown>> | undefined)[] = [];
    let refuse = false;
    const adapter: Adapter = { id: "string", displayName: "fake String", cohort: "scraping-infra", apiVersion: "fake", scrape: async (_args, c) => (seen.push(c.scrapeSettings?.extra), refuse ? refusal(402) : ok(evidence({ title: "Story number 21", author: "pg", site: "example.org" }))) };
    const configs = await loadRecommended(REPO, matrix, Object.fromEntries(RECOMMENDED_FILES_V31.map((f) => [f, ""])));
    assert.ok(configs.string);
    const providers = [
      { provider: realProvider({ matrix, id: "string", adapter }), ledger: memoryApiLedger({ capUsd: 1 }) },
      { provider: realProvider({ matrix, id: "string", adapter, recommended: configs.string }), ledger: memoryApiLedger({ capUsd: 1 }) },
    ];
    const stopped = stopRegistry();
    const first = await runWindow({ env: { ...env, seeds: 3, stopped }, frozen: hnTask(21), subject: { kind: "providers", providers }, index: 0, retryOf: null });
    assert.deepEqual(first.close.status, { kind: "eligible" });
    assert.equal(first.rows.length, 6, "3 agent runs on each of 2 lanes");
    assert.deepEqual(first.rows.map((r) => [r.v3.lane, r.v3.seed]).sort(), [["default", 1], ["default", 2], ["default", 3], ["recommended", 1], ["recommended", 2], ["recommended", 3]]);
    assert.ok(first.rows.every((r) => r.success), "every run answered from the replayed raw response");
    assert.equal(seen.length, 2, "one physical call per lane");
    assert.deepEqual(seen.filter(Boolean), [{ executeJS: true, waitUntil: "networkidle" }]);
    const raws = (await env.storage.lines("raw.jsonl")) as { lane: string; raw: { kind: string; fields?: { pass: boolean }[] } }[];
    assert.equal(raws.length, 2);
    assert.ok(raws.every((r) => r.raw.kind === "graded" && r.raw.fields?.every((f) => f.pass)));

    refuse = true;
    const second = await runWindow({ env: { ...env, seeds: 3, stopped }, frozen: hnTask(22), subject: { kind: "providers", providers }, index: 0, retryOf: null });
    assert.equal(seen.length, 3, "the first refusal stops the provider: its other lane is not called");
    assert.equal(second.rows.length, 0);
    assert.match(stopped.reason("string") ?? "", /HTTP 402/);
    assert.ok(second.close.notDispatched.some((n) => /stopped: billing or quota refusal/.test(n.reason)));
  } finally {
    await h.close();
    await rm(h.root, { recursive: true, force: true });
  }
});

test("raw mode heads the fairness view; agent mode shows its runs' mean and spread; incomplete providers are never ranked", () => {
  const task = (taskId: string) => ({ taskId, source: "hn" as const, operator: "hn", platform: "hn", label: "static" as const, labelDrift: false, window: { kind: "eligible" as const } });
  const fields = (p: boolean) => [{ name: "a", kind: "text" as const, pass: p }, { name: "b", kind: "text" as const, pass: p }, { name: "c", kind: "text" as const, pass: p }] as const;
  const graded = (p: boolean) => ({ kind: "graded" as const, applicability: "graded" as const, fields: [{ name: "a", pass: p }, { name: "b", pass: true }, { name: "c", pass: true }] });
  const ids = ["t1", "t2", "t3", "t4", "t5"];
  const run = (provider: string, taskId: string, seed: number, success: boolean) => ({ taskId, provider, lane: "default" as const, seed, success, fields: fields(success), staleContent: false, raw: graded(true) });
  const call = (ms: number, billedUsd: number, errorClass: string | null = null) => ({ ms, status: errorClass ? 500 : ("ok" as const), errorClass, billedUsd });
  const rows: V3Rows = {
    campaign: "c",
    tasks: ids.map(task),
    agentSeeds: 3,
    roster: [{ provider: "a", lane: "default" }, { provider: "b", lane: "default" }, { provider: "c", lane: "default" }, { provider: "d", lane: "default" }],
    attempts: [
      ...ids.flatMap((id, i) => [1, 2, 3].map((s) => run("a", id, s, !(s === 3 && i < 2)))),
      ...ids.flatMap((id) => [1, 2, 3].map((s) => run("b", id, s, id === "t1"))),
      run("c", "t1", 1, true),
      // e: every raw call but only one agent run per task: raw-ranked, not agent-ranked.
      ...ids.map((id) => run("e", id, 1, true)),
    ],
    raws: [
      // t5's key can't be established from page text: no provider is scored on it in raw mode.
      ...ids.map((id, i) => ({ taskId: id, provider: "a", lane: "default" as const, applicable: id !== "t5", raw: graded(i < 3), call: call((i + 1) * 100, 0.001) })),
      ...ids.map((id, i) => ({ taskId: id, provider: "b", lane: "default" as const, applicable: id !== "t5", raw: i === 3 ? { kind: "no-response" as const, reason: "the call failed: http-5xx (HTTP 500)" } : graded(true), call: call(1000, 0.002, i === 3 ? "http-5xx" : null) })),
      { taskId: "t1", provider: "c", lane: "default" as const, applicable: true, raw: graded(true), call: call(10, 0) },
      ...ids.map((id) => ({ taskId: id, provider: "e", lane: "default" as const, applicable: id !== "t5", raw: graded(true), call: call(50, 0.001) })),
      // f: a budget refusal left no call, so the raw row's verdict is no evidence of coverage.
      ...ids.map((id) => ({ taskId: id, provider: "f", lane: "default" as const, applicable: id !== "t5", raw: { kind: "no-response" as const, reason: "no provider call was dispatched" }, call: null })),
    ],
    spend: [
      { provider: "a", lane: "default", usd: 0.008, physicalCalls: 6, rawUsd: 0.005, rawCalls: 5, interruptedCalls: 1 },
      { provider: "b", lane: "default", usd: 0.01, physicalCalls: 5, rawUsd: 0.01, rawCalls: 5, interruptedCalls: 0 },
    ],
    controlCore: [],
    controls: [],
    freeze: { replacements: [], replacedFields: [] },
    notRanked: [{ provider: "c", kind: "billing-stop", status: 402, firstRefusalAt: "2026-11-25T06:00:00.000Z", refusedCalls: 1, finishedTaskIds: ["t1"] }],
    priorCores: [{ campaign: "20261109e", sharedTasks: 5 }],
    keyDrift: [{ taskId: "t2", field: "a", frozen: "1.0.0", live: "1.0.1", at: "2026-11-25T06:00:00.000Z" }],
    keyDriftCompared: 5,
  };
  const f = summarizeFairness(rows);
  assert.equal(f.rawTasks, 4, "the n/a task leaves raw mode for every provider");
  const lane = f.lanes.find((l) => l.lane === "default");
  assert.deepEqual(lane?.raw.map((r) => [r.provider, r.successes, r.tasks]), [["e", 4, 4], ["a", 3, 4], ["b", 3, 4]], "a provider error on an applicable task is a miss");
  assert.deepEqual(lane?.agent.map((r) => r.provider), ["a", "b"], "agent mode ranks only providers with every run on every task");
  const a = f.entries.find((e) => e.provider === "a");
  assert.deepEqual(a?.agent.runs.map((r) => r.score.successes), [5, 5, 3]);
  assert.deepEqual([a?.agent.mean, a?.agent.min, a?.agent.max], [13 / 15, 0.6, 1]);
  assert.ok(Math.abs((a?.cost.perSolvedRaw ?? 0) - 0.005 / 3) < 1e-12, "raw spend over raw solves");
  assert.ok(Math.abs((a?.cost.perSolvedAgent ?? 0) - 0.008 / (13 / 3)) < 1e-12, "run spend over agent solves");
  const b = f.entries.find((e) => e.provider === "b");
  assert.deepEqual([b?.errors.failed, b?.errors.calls, b?.errors.rate], [1, 5, 0.2]);
  const e = f.entries.find((x) => x.provider === "e");
  assert.equal(e?.status.kind, "complete");
  assert.match(e?.agentStatus.kind === "incomplete" ? e.agentStatus.reason : "", /all 3 agent runs on 0 of 5/);
  const fRow = f.entries.find((x) => x.provider === "f");
  assert.match(fRow?.status.kind === "incomplete" ? fRow.status.reason : "", /raw call made on 0 of 4/);
  const d = f.entries.find((x) => x.provider === "d");
  assert.deepEqual([d?.status.kind, d?.agentStatus.kind], ["incomplete", "incomplete"], "a planned lane with no result at all is listed");
  assert.deepEqual([...new Set(f.incomplete.map((i) => i.provider))].sort(), ["c", "d", "e", "f"]);
  assert.match(f.incomplete.find((i) => i.provider === "c")?.reason ?? "", /ran out of credits or quota mid-run \(HTTP 402/);
  assert.ok(f.lanes.every((l) => l.raw.every((r) => r.provider !== "c") && l.agent.every((r) => r.provider !== "c")));
  assert.deepEqual([f.keyDrift?.fields, f.keyDrift?.tasks, f.keyDrift?.compared], [1, 1, 5]);
  const md = renderFairness(f);
  assert.ok(md.indexOf("## Headline: raw output, no model") < md.indexOf("### Agent mode"));
  assert.match(md, /\| a \| 3 \| 100%, 100%, 60% \| 60% to 100% \|/);
  assert.match(md, /\| c \| default \| raw \| ran out of credits or quota mid-run/);
  assert.doesNotMatch(md, /post-hoc rerun/, "with no recommended lane there is nothing to flag");
  assert.match(renderFairness({ ...f, lanes: [...f.lanes, { lane: "recommended", raw: [], agent: [] }] }), /post-hoc rerun/);
  assert.match(md, /1 field on 1 task of the 5 compared/);
});

test("rows from before raw mode show unknown cost, not $0, and a missing key log is not checked rather than no drift", () => {
  const task = { taskId: "t1", source: "hn" as const, operator: "hn", platform: "hn", label: "static" as const, labelDrift: false, window: { kind: "eligible" as const } };
  const fields = [{ name: "a", kind: "text" as const, pass: true }, { name: "b", kind: "text" as const, pass: true }, { name: "c", kind: "text" as const, pass: true }] as const;
  const raw = { kind: "graded" as const, applicability: "graded" as const, fields: [{ name: "a", pass: true }, { name: "b", pass: true }, { name: "c", pass: true }] };
  const f = summarizeFairness({ campaign: "old", tasks: [task], attempts: [{ taskId: "t1", provider: "a", lane: "default", seed: 1, success: true, fields, staleContent: false, raw }], controlCore: [], controls: [], freeze: { replacements: [], replacedFields: [] }, keyDrift: [], keyDriftCompared: 0 });
  assert.equal(f.rawMode, "agent-first-call");
  const a = f.entries[0];
  assert.deepEqual([a?.cost.rawUsd, a?.cost.totalUsd, a?.cost.perSolvedRaw, a?.cost.perSolvedAgent], [null, null, null, null]);
  const md = renderFairness(f);
  assert.match(md, /\| unknown \| unknown \| unknown \| unknown \|/);
  assert.match(md, /drift was not checked/);
});

test("answer-key drift lists only fields whose live value moved", () => {
  const frozen = [{ kind: "identifier" as const, name: "v", value: "2.16.0" }, { kind: "text-set" as const, name: "g", items: ["a", "b"] as [string, ...string[]] }, { kind: "text" as const, name: "t", value: "x" }];
  const live = [{ kind: "identifier" as const, name: "v", value: "2.16.1" }, { kind: "text-set" as const, name: "g", items: ["b", "a"] as [string, ...string[]] }, { kind: "text" as const, name: "t", value: "x" }];
  assert.deepEqual(driftOf(frozen, live), [{ field: "v", frozen: "2.16.0", live: "2.16.1" }]);
});

test("the wallet counts spend from the worksheet's measurement time on, and a run's own total in full", async () => {
  const root = await mkdtemp(join(tmpdir(), "web-bench-v3-since-"));
  try {
    await mkdir(join(root, "v3-wallets"));
    const ev = (at: string, usd: number) => JSON.stringify({ kind: "reserve", id: at, runId: "wb-v3-x-core", provider: "firecrawl", usd, at });
    await writeFile(join(root, "v3-wallets/firecrawl.jsonl"), `${ev("2026-11-09T00:00:00Z", 0.4)}\n${ev("2026-11-25T06:00:00Z", 0.1)}\n`);
    assert.ok(Math.abs((await readWallet({ root, provider: "firecrawl" })).spentUsd - 0.5) < 1e-9);
    const since = await readWallet({ root, provider: "firecrawl", since: "2026-11-25T05:18:23Z" });
    assert.ok(Math.abs(since.spentUsd - 0.1) < 1e-9);
    assert.ok(Math.abs((since.byRun["wb-v3-x-core"] ?? 0) - 0.5) < 1e-9);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a call straddling the balance snapshot is refused, never counted as negative spend", async () => {
  const root = await mkdtemp(join(tmpdir(), "web-bench-v3-straddle-"));
  try {
    await mkdir(join(root, "v3-wallets"));
    const path = join(root, "v3-wallets/firecrawl.jsonl");
    const reserve = (id: string, at: string, usd: number) => JSON.stringify({ kind: "reserve", id, runId: "wb-v3-x-core", provider: "firecrawl", usd, at, linked: true });
    const settle = (reserveId: string, at: string, deltaUsd: number) => JSON.stringify({ kind: "settle", id: `s-${reserveId}`, runId: "wb-v3-x-core", provider: "firecrawl", deltaUsd, at, reserveId });
    const since = "2026-11-25T05:18:23Z";
    await writeFile(path, `${reserve("r1", "2026-11-25T05:18:22Z", 0.025)}\n${settle("r1", "2026-11-25T05:18:24Z", -0.02)}\n`);
    await assert.rejects(readWallet({ root, provider: "firecrawl", since }), /isn't quiescent/, "reserved before, settled after");
    await writeFile(path, `${reserve("r1", "2026-11-25T05:18:22Z", 0.025)}\n`);
    await assert.rejects(readWallet({ root, provider: "firecrawl", since }), /unsettled/, "reserved before and never settled");
    await writeFile(path, `${reserve("r1", "2026-11-25T05:18:20Z", 0.025)}\n${settle("r1", "2026-11-25T05:18:21Z", -0.02)}\n${reserve("r2", "2026-11-25T06:00:00Z", 0.025)}\n${settle("r2", "2026-11-25T06:00:01Z", -0.02)}\n`);
    const totals = await readWallet({ root, provider: "firecrawl", since });
    assert.ok(Math.abs(totals.spentUsd - 0.005) < 1e-9, "only the whole call after the snapshot");
    assert.ok(Math.abs((totals.byRun["wb-v3-x-core"] ?? 0) - 0.01) < 1e-9, "the run's own total counts both calls");
    assert.ok(Math.abs((totals.byRunSince["wb-v3-x-core"] ?? 0) - 0.005) < 1e-9);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a resumed run keeps its saved roster: an admitted provider is not dropped for balance", async () => {
  const root = await mkdtemp(join(tmpdir(), "web-bench-v3-roster-"));
  try {
    const worksheet = parseWorksheet(await readFile(join(REPO, "results/campaign-v3/budget-worksheet-v3.1.md"), "utf8"));
    await mkdir(join(root, "v3-wallets"));
    // Another campaign has used up Firecrawl's wallet since this run started.
    await writeFile(join(root, "v3-wallets/firecrawl.jsonl"), `${JSON.stringify({ kind: "reserve", id: "x", runId: "wb-v3-other-core", provider: "firecrawl", usd: 1000, at: "2026-11-25T06:00:00Z" })}\n`);
    const plan = (admitted: boolean) => planProviders({ root, runId: "wb-v3-x-core", phase: { kind: "core", tasks: 60 }, worksheet, matrix, only: ["firecrawl"], since: "2026-11-25T05:18:23Z", admitted });
    assert.equal((await plan(false))[0]?.kind, "not-run");
    assert.equal((await plan(true))[0]?.kind, "run", "the per-call reservations still hold the wallet at dispatch");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("an API 402 whose body can't be read still stops the provider, before any private evidence is written", () =>
  sessionRoot(async (storage) => {
    const saved = { fetch: globalThis.fetch, fc: process.env.FIRECRAWL_API_KEY };
    process.env.FIRECRAWL_API_KEY = "fc-test-not-secret";
    const broken = () => new ReadableStream({ pull: (c) => c.error(new Error("connection reset mid-body")) });
    globalThis.fetch = (async () => new Response(broken(), { status: 402 })) as typeof fetch;
    try {
      const stopped = sessionStops();
      const s = providerSession({ storage, adapter: firecrawl, ledger: memoryApiLedger({ capUsd: 1 }), settings: defaults, maxCallUsd: 0.025, base: { taskId: "t", provider: "firecrawl" }, windowId: "w", stopped });
      const call = await s.call({ ...callArgs("https://x.test/p", 1), caller: { kind: "raw" } });
      assert.equal(call.billingRefusal, true);
      assert.match(stopped.reason("firecrawl") ?? "", /HTTP 402/);
      const logged = (await storage.lines("calls.jsonl")) as { kind: string; billingRefusal?: boolean; providerStatus?: number }[];
      assert.deepEqual(logged.filter((c) => c.kind === "provider").map((c) => [c.billingRefusal, c.providerStatus]), [[true, 402]]);
    } finally {
      globalThis.fetch = saved.fetch;
      if (saved.fc === undefined) delete process.env.FIRECRAWL_API_KEY;
      else process.env.FIRECRAWL_API_KEY = saved.fc;
    }
  }));

test("a reservation whose request is never sent is released in full, request wallets included", async () => {
  await sessionRoot(async (storage) => {
    const stopped = sessionStops();
    const urls: string[] = [];
    const adapter: Adapter = { id: "firecrawl", displayName: "fake", cohort: "content-api", apiVersion: "fake", scrape: async ({ url }) => (urls.push(url), ok("x")) };
    const inner = memoryApiLedger({ capUsd: 1 });
    // The stop lands while the reservation is being made.
    const ledger = { ...inner, reserve: async (usd: number, id?: string) => (stopped.stop("firecrawl", "stopped elsewhere"), inner.reserve(usd, id)) };
    const s = providerSession({ storage, adapter, ledger, settings: defaults, maxCallUsd: 0.025, base: { taskId: "t", provider: "firecrawl" }, windowId: "w", stopped });
    await assert.rejects(s.call(callArgs("https://x.test/p", 1)), ProviderBudgetError);
    assert.equal(urls.length, 0);
    assert.equal(inner.spentUsd(), 0, "nothing was sent, so nothing stays reserved");
  });
  const root = await mkdtemp(join(tmpdir(), "web-bench-v3-release-"));
  try {
    const requests = walletApiLedger({ root, provider: "tinyfish", runId: "wb-v3-x-core", wallet: { kind: "requests", usable: 950 }, maxCallUsd: 0.001, usableUsd: 0.95, runCapUsd: 0.001 });
    assert.equal(await requests.reserve(0.001, "r1"), true);
    await requests.release({ reservedUsd: 0.001, reservation: "r1" });
    assert.ok(Math.abs((await readWallet({ root, provider: "tinyfish" })).spentUsd) < 1e-12);
    assert.equal(await requests.reserve(0.001, "r2"), true, "the released request is available again");
    const events = (await readFile(join(root, "v3-wallets/tinyfish.jsonl"), "utf8")).trim().split("\n").map((l) => JSON.parse(l) as { kind: string; unsent?: boolean });
    assert.ok(events.some((e) => e.kind === "settle" && e.unsent === true), "the audit marks the request as unsent");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a call that fails after its caller stopped waiting still fails the session's drain", () =>
  sessionRoot(async (storage) => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => (release = r));
    const adapter: Adapter = { id: "firecrawl", displayName: "fake", cohort: "content-api", apiVersion: "fake", scrape: async () => (await gate, ok("x")) };
    const failing = Object.assign(Object.create(Object.getPrototypeOf(storage)) as Storage, storage, { privateBody: async () => Promise.reject(new Error("disk full")) });
    const s = providerSession({ storage: failing, adapter, ledger: memoryApiLedger({ capUsd: 1 }), settings: defaults, maxCallUsd: 0.025, base: { taskId: "t", provider: "firecrawl" }, windowId: "w" });
    const impatient = new AbortController();
    const waiting = s.call(callArgs("https://x.test/p", 1, impatient.signal));
    impatient.abort(new Error("seed ran out of time"));
    await assert.rejects(waiting, /seed ran out of time/);
    release();
    await assert.rejects(s.settled(), /disk full/);
  }));

test("rejected tool input reaches public results without credentials, and unparseable input not at all", () => {
  assert.doesNotMatch(publicRejection({ turn: 1, requested: "{\"url\": \"secret-token-123\"", reason: "not-a-url" }), /secret/);
  assert.doesNotMatch(publicRejection({ turn: 2, requested: "https://x.test/callback?code=oauth-code-77", reason: "not-allowlisted" }), /oauth-code-77/, "a secret under any parameter name");
});

test("v2 tool replies keep their bytes: the billing provenance fields stay out of the model's view", () => {
  const v2 = err(403, "FORBIDDEN");
  assert.equal(truncateOutput({ ...v2, providerStatus: 403, billingRefusal: true }).text, truncateOutput(v2).text);
});

test("a v2 provider error's text is unchanged: a nested code still hides its message", async () => {
  const saved = { fetch: globalThis.fetch, fc: process.env.FIRECRAWL_API_KEY };
  process.env.FIRECRAWL_API_KEY = "fc-test-not-secret";
  globalThis.fetch = (async () => new Response(JSON.stringify({ error: { code: "FORBIDDEN", message: "Out of credits" } }), { status: 403 })) as typeof fetch;
  try {
    const out = await (firecrawl.scrape?.({ url: "https://shop.test/p" }, ctx()) ?? Promise.reject(new Error("no scrape")));
    assert.equal(out.kind === "error" && out.message, "FORBIDDEN");
  } finally {
    globalThis.fetch = saved.fetch;
    if (saved.fc === undefined) delete process.env.FIRECRAWL_API_KEY;
    else process.env.FIRECRAWL_API_KEY = saved.fc;
  }
});

test("no ranking on an empty denominator, and the detailed leaderboard uses the same expected-run rule", () => {
  const excluded = { taskId: "t0", source: "hn" as const, operator: "hn", platform: "hn", label: "static" as const, labelDrift: false, window: { kind: "excluded" as const, exclusion: "unstable" as const } };
  const empty = summarizeFairness({ campaign: "c", tasks: [excluded], agentSeeds: 3, roster: [{ provider: "a", lane: "default" }], attempts: [], raws: [], spend: [], controlCore: [], controls: [], freeze: { replacements: [], replacedFields: [] } });
  assert.ok(empty.lanes.every((l) => l.raw.length === 0 && l.agent.length === 0));
  assert.equal(empty.entries[0]?.status.kind, "incomplete");
  const task = (taskId: string) => ({ taskId, source: "hn" as const, operator: "hn", platform: "hn", label: "static" as const, labelDrift: false, window: { kind: "eligible" as const } });
  const fields = [{ name: "a", kind: "text" as const, pass: true }, { name: "b", kind: "text" as const, pass: true }, { name: "c", kind: "text" as const, pass: true }] as const;
  const raw = { kind: "graded" as const, applicability: "graded" as const, fields: [{ name: "a", pass: true }, { name: "b", pass: true }, { name: "c", pass: true }] };
  const run = (provider: string, taskId: string, seed: number) => ({ taskId, provider, lane: "default" as const, seed, success: true, fields, staleContent: false, raw });
  const s = summarizeV3({ campaign: "c", tasks: [task("t1"), task("t2")], agentSeeds: 3, attempts: [...["t1", "t2"].flatMap((id) => [1, 2, 3].map((seed) => run("full", id, seed))), run("one", "t1", 1), run("one", "t2", 1)], controlCore: [], controls: [], freeze: { replacements: [], replacedFields: [] } });
  assert.deepEqual(s.headline.map((h) => h.provider), ["full"]);
  assert.deepEqual(s.providers.incomplete.map((p) => p.provider), ["one"]);
});

test("a run started before raw mode is never resumed into it", { timeout: 60_000 }, async () => {
  const h = await harness();
  try {
    serveHn(h.site, 31);
    const env = await windowEnv(h, "wb-v3-legacy");
    await writeFile(join(env.storage.directory, "manifest.json"), JSON.stringify({ identity: "from-the-old-code" }));
    const p = fakeProvider({ id: "firecrawl", markdown: () => evidence({ title: "Story number 31", author: "pg", site: "example.org" }) });
    const args = { root: h.root, runId: parseV3RunId("wb-v3-legacy"), campaign: "t", phase: "core", freezeManifestSha256: "f", implementationSha256: "i", client: "test", units: [{ frozen: hnTask(31), subject: { kind: "providers" as const, providers: [p] } }], budget: null };
    await assert.rejects(runPhase({ ...args, env: { ...env, oracle: () => env.oracle } }), /pre-raw-mode protocol/);
    assert.equal(p.calls.length, 0);
  } finally {
    await h.close();
    await rm(h.root, { recursive: true, force: true });
  }
});

test("a 402 is journaled before any private write: a failed write still leaves a refusal that stops the provider on resume", () =>
  sessionRoot(async (storage) => {
    const urls: string[] = [];
    const adapter: Adapter = { id: "firecrawl", displayName: "fake", cohort: "content-api", apiVersion: "fake", scrape: async ({ url }) => (urls.push(url), refusal(402)) };
    const failing = Object.assign(Object.create(Object.getPrototypeOf(storage)) as Storage, storage, { privateBody: async () => Promise.reject(new Error("disk full")) });
    const s1 = providerSession({ storage: failing, adapter, ledger: memoryApiLedger({ capUsd: 1 }), settings: defaults, maxCallUsd: 0.025, base: { taskId: "t", provider: "firecrawl" }, windowId: "w1" });
    await assert.rejects(s1.call({ ...callArgs("https://x.test/p", 1), caller: { kind: "raw" } }), /disk full/);
    const lines = await storage.lines("calls.jsonl");
    // The resumed run reads the journal, not the call's own record, which was never written.
    const resumed = sessionStops([...refusedProviders(lines), ...heldProviders(lines)]);
    assert.match(resumed.reason("firecrawl") ?? "", /HTTP 402/);
    assert.deepEqual(heldProviders(lines), [], "the journaled refusal resolves the dispatch");
    const s2 = providerSession({ storage, adapter, ledger: memoryApiLedger({ capUsd: 1 }), settings: defaults, maxCallUsd: 0.025, base: { taskId: "t2", provider: "firecrawl" }, windowId: "w2", stopped: resumed });
    await assert.rejects(s2.call({ ...callArgs("https://x.test/q", 1), caller: { kind: "raw" } }), ProviderBudgetError);
    assert.equal(urls.length, 1, "no call after the refusal");
    const parsed = (lines as { kind: string; taskId?: string; startedAt?: string }[]).map((l) => ({ ...l, provider: "firecrawl", taskId: l.taskId ?? "t", startedAt: l.startedAt ?? new Date().toISOString() })) as Parameters<typeof billingStops>[0]["calls"][number][];
    assert.equal(billingStops({ calls: [...parsed, ...parsed.filter((c) => c.kind === "provider-refusal").map((c) => ({ ...c, kind: "provider" }))], attempts: [] })[0]?.refusedCalls, 1, "the journal and the call's record are one call");
  }));

test("a cancelled call is no spend in the wallet, the signed ledger or the report", async () => {
  const root = await mkdtemp(join(tmpdir(), "web-bench-v3-unsent-"));
  try {
    const storage = new Storage(root, parseV3RunId("wb-v3-unsent"));
    await storage.init();
    const stopped = sessionStops();
    const urls: string[] = [];
    const adapter: Adapter = { id: "firecrawl", displayName: "fake", cohort: "content-api", apiVersion: "fake", scrape: async ({ url }) => (urls.push(url), ok("x")) };
    // The stop lands while the dispatch record is being written: after the reservation, before the request.
    const stopping = Object.assign(Object.create(Object.getPrototypeOf(storage)) as Storage, storage, {
      jsonl: async (file: string, value: unknown) => {
        if (typeof value === "object" && value !== null && "kind" in value && value.kind === "provider-dispatch") stopped.stop("firecrawl", "stopped elsewhere");
        return storage.jsonl(file, value);
      },
    });
    const ledger = walletApiLedger({ root, provider: "firecrawl", runId: "wb-v3-unsent", wallet: { kind: "credits", usable: 950, perCall: 5 }, maxCallUsd: 0.025, usableUsd: 4.75, runCapUsd: 1 });
    const s = providerSession({ storage: stopping, adapter, ledger, settings: defaults, maxCallUsd: 0.025, base: { taskId: "t", provider: "firecrawl", lane: "default" }, windowId: "w", stopped });
    await assert.rejects(s.call(callArgs("https://x.test/p", 1)), ProviderBudgetError);
    assert.equal(urls.length, 0);
    assert.ok(Math.abs((await readWallet({ root, provider: "firecrawl" })).spentUsd) < 1e-12, "wallet");
    const signed = await readSignedLedger({ root, provider: "firecrawl" });
    assert.ok(Math.abs(signed.signedUsd) < 1e-12, "signed ledger");
    assert.equal(signed.dispatches, 0);
    const lines = (await storage.lines("calls.jsonl")) as Parameters<typeof physicalSpend>[0];
    assert.deepEqual(lines.map((l) => l.kind), ["provider-dispatch", "provider-unsent"]);
    assert.deepEqual(physicalSpend(lines.map((l) => ({ ...l, taskId: "t", startedAt: new Date().toISOString() })), new Set(["w"])), [], "report");
    assert.deepEqual(heldProviders(lines), [], "an unsent call is resolved");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a failed dispatch-record write gives the reservation back", () =>
  sessionRoot(async (storage) => {
    const failing = Object.assign(Object.create(Object.getPrototypeOf(storage)) as Storage, storage, { jsonl: async () => Promise.reject(new Error("disk full")) });
    const inner = memoryApiLedger({ capUsd: 1 });
    const s = providerSession({ storage: failing, adapter: { id: "firecrawl", displayName: "fake", cohort: "content-api", apiVersion: "fake", scrape: async () => ok("x") }, ledger: inner, settings: defaults, maxCallUsd: 0.025, base: { taskId: "t", provider: "firecrawl" }, windowId: "w" });
    await assert.rejects(s.call(callArgs("https://x.test/p", 1)), /disk full/);
    assert.equal(inner.spentUsd(), 0);
  }));

test("the detailed leaderboard ranks nobody when every window was excluded", () => {
  const excluded = { taskId: "t0", source: "hn" as const, operator: "hn", platform: "hn", label: "static" as const, labelDrift: false, window: { kind: "excluded" as const, exclusion: "unstable" as const } };
  const fields = [{ name: "a", kind: "text" as const, pass: true }, { name: "b", kind: "text" as const, pass: true }, { name: "c", kind: "text" as const, pass: true }] as const;
  const raw = { kind: "graded" as const, applicability: "graded" as const, fields: [{ name: "a", pass: true }, { name: "b", pass: true }, { name: "c", pass: true }] };
  const s = summarizeV3({ campaign: "c", tasks: [excluded], attempts: [{ taskId: "t0", provider: "a", lane: "default", seed: 1, success: true, fields, staleContent: false, raw }], controlCore: [], controls: [], freeze: { replacements: [], replacedFields: [] } });
  assert.deepEqual(s.headline, []);
  assert.equal(V3_RUN_PROTOCOL, "v3.1-raw");
});

test("when even the refusal journal can't be written, a resume holds the provider rather than calling it again", () =>
  sessionRoot(async (storage) => {
    const urls: string[] = [];
    const adapter: Adapter = { id: "firecrawl", displayName: "fake", cohort: "content-api", apiVersion: "fake", scrape: async ({ url }) => (urls.push(url), refusal(402)) };
    const failing = Object.assign(Object.create(Object.getPrototypeOf(storage)) as Storage, storage, {
      jsonl: async (file: string, value: unknown) => {
        if (typeof value === "object" && value !== null && "kind" in value && value.kind === "provider-refusal") throw new Error("disk full");
        return storage.jsonl(file, value);
      },
    });
    const s1 = providerSession({ storage: failing, adapter, ledger: memoryApiLedger({ capUsd: 1 }), settings: defaults, maxCallUsd: 0.025, base: { taskId: "t", provider: "firecrawl" }, windowId: "w1" });
    await assert.rejects(s1.call({ ...callArgs("https://x.test/p", 1), caller: { kind: "raw" } }), /disk full/);
    const lines = await storage.lines("calls.jsonl");
    assert.deepEqual(refusedProviders(lines), [], "no refusal record made it to disk");
    const resumed = sessionStops([...refusedProviders(lines), ...heldProviders(lines)]);
    assert.match(resumed.reason("firecrawl") ?? "", /held: call .* no recorded outcome/);
    const s2 = providerSession({ storage, adapter, ledger: memoryApiLedger({ capUsd: 1 }), settings: defaults, maxCallUsd: 0.025, base: { taskId: "t2", provider: "firecrawl" }, windowId: "w2", stopped: resumed });
    await assert.rejects(s2.call({ ...callArgs("https://x.test/q", 1), caller: { kind: "raw" } }), ProviderBudgetError);
    assert.equal(urls.length, 1);
    assert.deepEqual(heldProviders([{ kind: "provider-dispatch", provider: "linkup", callId: "c1" }, { kind: "provider", provider: "linkup", callId: "c1" }]), [], "a call with an outcome is not held");
  }));

test("a provider held on resume is never ranked, even with full coverage of the remaining eligible tasks", () => {
  const task = (taskId: string) => ({ taskId, source: "hn" as const, operator: "hn", platform: "hn", label: "static" as const, labelDrift: false, window: { kind: "eligible" as const } });
  const fields = [{ name: "a", kind: "text" as const, pass: true }, { name: "b", kind: "text" as const, pass: true }, { name: "c", kind: "text" as const, pass: true }] as const;
  const raw = { kind: "graded" as const, applicability: "graded" as const, fields: [{ name: "a", pass: true }, { name: "b", pass: true }, { name: "c", pass: true }] };
  const rows: V3Rows = {
    campaign: "c",
    tasks: [task("t1"), task("t2")],
    agentSeeds: 1,
    attempts: ["t1", "t2"].flatMap((id) => ["a", "b"].map((provider) => ({ taskId: id, provider, lane: "default" as const, seed: 1, success: true, fields, staleContent: false, raw }))),
    raws: ["t1", "t2"].flatMap((id) => ["a", "b"].map((provider) => ({ taskId: id, provider, lane: "default" as const, applicable: true, raw, call: { ms: 5, status: "ok" as const, errorClass: null, billedUsd: 0 } }))),
    spend: [],
    controlCore: [],
    controls: [],
    freeze: { replacements: [], replacedFields: [] },
    held: [{ provider: "b", reason: "held: call c9 from 2026-11-25T06:00:00Z was interrupted with no recorded outcome, so a billing refusal can't be ruled out" }],
  };
  const f = summarizeFairness(rows);
  assert.ok(f.lanes.every((l) => l.raw.every((r) => r.provider !== "b") && l.agent.every((r) => r.provider !== "b")));
  assert.match(f.incomplete.find((i) => i.provider === "b")?.reason ?? "", /^held: /);
  const s = summarizeV3(rows);
  assert.deepEqual(s.headline.map((h) => h.provider), ["a"]);
  assert.match(renderV3Report(s, f), /\| b \| incomplete \| held: call c9/);
});
