import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { tmpdir } from "node:os";
import { z } from "zod";
import type { Adapter, ToolOutcome } from "../core/types.ts";
import { Gate } from "../run/limits.ts";
import { Storage } from "../run/storage.ts";
import { scriptedModel, type ScriptedReply } from "../testing/v3-model.ts";
import { memoryApiLedger, runV3Attempt, v3RowSchema, type V3Provider } from "./attempt.ts";
import { loadSettingsMatrix, rowOf } from "./matrix.ts";
import { parseV3RunId, V3_LIMITS, V3_MODEL_ALLOWANCE_USD } from "./profile.ts";
import { runV3 } from "./run.ts";
import { V3_TASK_BOUNDS, type LiveKey, type V3Task } from "./task.ts";

const matrix = await loadSettingsMatrix();
const TOKEN = "not-secret-v3-test-token";
const task: V3Task = {
  id: "appstore-123",
  family: "appstore",
  site: "apps.apple.com",
  instruction: "Read the App Store page and report the app's current version, seller and minimum iOS version.",
  pageUrl: "https://apps.apple.com/us/app/id123",
  redirectTargets: ["https://apps.apple.com/us/app/some-app/id123"],
  fields: [{ name: "version", kind: "version" }, { name: "seller", kind: "text" }, { name: "min_os", kind: "version" }],
};
const key: LiveKey = [{ kind: "version", name: "version", value: "5.2.1" }, { kind: "text", name: "seller", accept: ["Acme Inc."] }, { kind: "version", name: "min_os", value: "16.0" }];
const ANSWER = 'Found it: {"version":"5.2.1","seller":"Acme Inc.","min_os":"16.0"}';

/** A page of escape-heavy text, 10 read_more pages long, with the facts on the eighth page. */
const LONG_PAGE = (() => {
  const filler = (n: number) => '"\\'.repeat(n / 2);
  const pages = Array.from({ length: 10 }, (_, i) => (i === 7 ? `Version 5.2.1. Seller Acme Inc. Requires iOS 16.0 or later. ${filler(31_900)}` : filler(32_000)));
  return pages.join("");
})();

function fakeScrape(id: Adapter["id"], urls: string[]): Adapter {
  return {
    id,
    displayName: "FAKE: v3 paged evidence",
    cohort: "content-api",
    apiVersion: "fake-v3",
    scrape: async ({ url }, ctx): Promise<ToolOutcome> => {
      urls.push(url);
      assert.equal(ctx.lane, "default");
      return { kind: "ok", data: { track: "scrape", markdown: LONG_PAGE, finalUrl: url }, ms: 1, billing: { usd: 0.005, basis: "reported", credits: 1 } };
    },
  };
}
/** A real provider's matrix row on a fake adapter: the real per-call bound and settings, no network. */
const firecrawlFake = (urls: string[]): V3Provider => ({ kind: "real", id: "firecrawl", adapter: fakeScrape("firecrawl", urls), row: rowOf(matrix, "firecrawl"), matrixSha256: matrix.sha256, lane: "default", recommended: null });

/** The worst-case paging script: both provider calls, all 8 read_more calls (2 past the budget), then the answer. */
function worstScript(turn: number): ScriptedReply {
  if (turn === 1) return { kind: "tool", name: "scrape", args: { url: task.pageUrl } };
  if (turn === 2) return { kind: "tool", name: "scrape", args: { url: "http://apps.apple.com/us/app/some-app/id123/" } };
  if (turn <= 10) return { kind: "tool", name: "read_more", args: { call: 1, page: turn } };
  return { kind: "answer", content: ANSWER };
}

const callSchema = z.object({ kind: z.string(), billedUsd: z.number(), profile: z.literal("v3") }).passthrough();
async function calls(dir: string) {
  return (await readFile(join(dir, "calls.jsonl"), "utf8")).trim().split("\n").map((l) => callSchema.parse(JSON.parse(l)));
}

test("a worst-case paged task with every model retry used reaches its answer with no budget stop", { timeout: 60_000 }, async () => {
  const model = await scriptedModel({ reply: worstScript, failAttemptsPerTurn: V3_LIMITS.modelRetries });
  const root = await mkdtemp(join(tmpdir(), "web-bench-v3-worst-"));
  try {
    const storage = new Storage(root, parseV3RunId("wb-v3-worst"));
    await storage.init();
    const urls: string[] = [];
    const row = await runV3Attempt({ task, key, provider: firecrawlFake(urls), storage, ledger: memoryApiLedger({ capUsd: 1 }), client: "test", model: { baseUrl: model.baseUrl, token: TOKEN, gate: new Gate(4, 1000) } });
    assert.equal(model.turns(), V3_LIMITS.modelTurns);
    assert.equal(model.failures(), V3_LIMITS.modelTurns * V3_LIMITS.modelRetries);
    assert.deepEqual([row.success, row.limitReason, row.v3.stop, row.v3.parse, row.v3.parsesStrictly], [true, null, "answered", "answer", false]);
    assert.deepEqual([row.v3.turns, row.v3.dispatchedCalls, row.v3.readMoreCalls, row.v3.pagesRead, row.v3.hitReadLimit], [11, 2, 8, 8, true]);
    assert.equal(row.v3.bytesRead, V3_LIMITS.readingBudgetBytes);
    assert.deepEqual(urls, [task.pageUrl, "https://apps.apple.com/us/app/some-app/id123"]);
    assert.ok(row.fields.every((f) => f.pass));
    // Recorded model spend, failed attempts' retained reservations included, stays under the derived allowance.
    const events = await calls(storage.directory);
    const modelUsd = events.filter((e) => !e.kind.startsWith("provider")).reduce((s, e) => s + e.billedUsd, 0);
    assert.ok(Math.abs(modelUsd - row.modelUsd) < 1e-9);
    assert.ok(row.modelUsd > 0 && row.modelUsd <= V3_MODEL_ALLOWANCE_USD, String(row.modelUsd));
    assert.equal(events.filter((e) => e.kind === "model-dispatch").length, 33);
    assert.equal(events.filter((e) => e.kind === "model-transport-error").length, 22);
    // Provider spend is separate: 2 calls at their reported $0.005, within 2 × the $0.025 matrix bound.
    assert.deepEqual([row.v3.maxCallUsd, row.v3.apiAllowanceUsd], [0.025, 0.05]);
    assert.ok(Math.abs(row.apiUsd - 0.01) < 1e-9);
    assert.deepEqual(row.v3.settings, { location: { kind: "country", country: "US" }, cache: { kind: "off" } });
    assert.ok(row.v3.firstCall);
    assert.equal(row.v3.firstCall.url, task.pageUrl);
  } finally {
    await model.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("model spend never blocks a provider call; the model allowance stops only model calls", { timeout: 30_000 }, async () => {
  // Every model call reports $5 of input, far past the provider's $0.05 API allowance.
  const model = await scriptedModel({ reply: worstScript, promptTokens: 5_000_000 });
  const root = await mkdtemp(join(tmpdir(), "web-bench-v3-split-"));
  try {
    const storage = new Storage(root, parseV3RunId("wb-v3-split"));
    await storage.init();
    const urls: string[] = [];
    const row = await runV3Attempt({ task, key, provider: firecrawlFake(urls), storage, ledger: memoryApiLedger({ capUsd: 1 }), client: "test", model: { baseUrl: model.baseUrl, token: TOKEN, gate: new Gate(4, 1000) } });
    assert.equal(urls.length, 2, "both provider calls dispatched after $5 and $10 of model spend");
    // Reported usage here is far above any real estimate, so the check before the fourth call is the one that stops it.
    assert.deepEqual([row.v3.stop, row.limitReason, row.success, model.turns()], ["model-allowance", "model-allowance-limit", false, 3]);
  } finally {
    await model.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("the provider ledger, not model spend, stops a provider call", { timeout: 30_000 }, async () => {
  const model = await scriptedModel({ reply: worstScript });
  const root = await mkdtemp(join(tmpdir(), "web-bench-v3-ledger-"));
  try {
    const storage = new Storage(root, parseV3RunId("wb-v3-ledger"));
    await storage.init();
    const urls: string[] = [];
    // Room for one $0.025 reservation; after it settles at $0.005 a second reservation would need $0.030.
    const ledger = memoryApiLedger({ capUsd: 0.025 });
    const row = await runV3Attempt({ task, key, provider: firecrawlFake(urls), storage, ledger, client: "test", model: { baseUrl: model.baseUrl, token: TOKEN, gate: new Gate(4, 1000) } });
    assert.equal(urls.length, 1);
    assert.deepEqual([row.v3.stop, row.limitReason], ["provider-budget", "provider-budget-limit"]);
    assert.ok(Math.abs(ledger.spentUsd() - 0.005) < 1e-9, "the settled call replaced its reservation");
  } finally {
    await model.close();
    await rm(root, { recursive: true, force: true });
  }
});

async function tree(dir: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    out.set(relative(dir, path), createHash("sha256").update(await readFile(path)).digest("hex"));
  }
  return out;
}

test("a fake-adapter, fake-model v3 run writes only under its own results directories", { timeout: 60_000 }, async () => {
  const repoResults = new URL("../../results/", import.meta.url);
  const repoBefore = { names: (await readdir(repoResults)).sort(), mtime: (await stat(repoResults)).mtimeMs };
  const root = await mkdtemp(join(tmpdir(), "web-bench-v3-iso-"));
  // Neighbours a v3 run must not touch: a v2 run and its private bodies.
  await mkdir(join(root, "wb-v2-core-scrape"), { recursive: true });
  await writeFile(join(root, "wb-v2-core-scrape", "results.jsonl"), '{"v2":true}\n');
  await mkdir(join(root, "raw-private", "wb-v2-core-scrape"), { recursive: true });
  await writeFile(join(root, "raw-private", "wb-v2-core-scrape", "body.json"), "{}");
  const before = await tree(root);
  // The first attempt asks for the key API first; that call is rejected and reaches no provider.
  let attempt = 0;
  const model = await scriptedModel({
    reply: (turn, request) => {
      if (request.messages.length === 2) attempt++;
      if (attempt === 1 && request.messages.length === 2) return { kind: "tool", name: "scrape", args: { url: "https://itunes.apple.com/lookup?id=123&country=us" } };
      if (!request.messages.some((m) => m.role === "tool" && m.content?.includes("page 1 of"))) return { kind: "tool", name: "scrape", args: { url: task.pageUrl } };
      const pages = request.messages.filter((m) => m.role === "tool").length;
      return pages < 8 ? { kind: "tool", name: "read_more", args: { call: 1, page: pages + 1 } } : { kind: "answer", content: ANSWER };
    },
  });
  const runId = parseV3RunId("wb-v3-iso");
  const urls: string[] = [];
  const fakeUrls: string[] = [];
  try {
    const run = await runV3({
      runId,
      root,
      client: "test",
      tasks: [{ task, key }],
      providers: [
        { provider: firecrawlFake(urls), ledger: memoryApiLedger({ capUsd: 1 }) },
        { provider: { kind: "fake", adapter: fakeScrape("exa", fakeUrls) }, ledger: memoryApiLedger({ capUsd: 0 }) },
      ],
      model: { baseUrl: model.baseUrl, token: TOKEN, gate: new Gate(4, 1000) },
    });
    const after = await tree(root);
    for (const [path, hash] of before) assert.equal(after.get(path), hash, `${path} changed`);
    const added = [...after.keys()].filter((p) => !before.has(p));
    assert.ok(added.length > 0);
    for (const path of added) assert.ok(path.startsWith(`${runId}/`) || path.startsWith(`raw-private/${runId}/`), `${path} is outside the run's directories`);
    assert.deepEqual(added.filter((p) => p.startsWith(`${runId}/`)).sort(), [`${runId}/calls.jsonl`, `${runId}/manifest.json`, `${runId}/results.jsonl`, `${runId}/summary.json`]);
    for (const path of added.filter((p) => p.startsWith("raw-private/"))) assert.equal((await stat(join(root, path))).mode & 0o777, 0o600);
    assert.equal((await stat(join(root, "raw-private", runId))).mode & 0o777, 0o700);
    // Rows parse, the rejection is logged with no dispatch for it, and no credential reaches a public file.
    const rows = (await readFile(join(run.directory, "results.jsonl"), "utf8")).trim().split("\n").map((l) => v3RowSchema.parse(JSON.parse(l)));
    assert.deepEqual(rows.map((r) => [r.provider, r.success]), [["firecrawl", true], ["fake", true]]);
    const events = await calls(run.directory);
    const rejected = events.filter((e) => e.kind === "provider-rejected");
    assert.equal(rejected.length, 1);
    assert.equal(rejected[0]?.request, undefined, "the rejected URL itself stays in the private record");
    assert.equal(events.filter((e) => e.kind === "provider-dispatch").length, 2);
    assert.deepEqual([...urls, ...fakeUrls], [task.pageUrl, task.pageUrl]);
    for (const path of added.filter((p) => p.startsWith(`${runId}/`))) assert.equal((await readFile(join(root, path), "utf8")).includes(TOKEN), false);
    assert.equal((await readFile(join(run.directory, "summary.json"), "utf8")).includes('"rejectedUrls": 1'), true);
    await assert.rejects(runV3({ runId, root, client: "test", tasks: [{ task, key }], providers: [], model: {} }), /already has output/);
  } finally {
    await model.close();
    await rm(root, { recursive: true, force: true });
  }
  assert.deepEqual({ names: (await readdir(repoResults)).sort(), mtime: (await stat(repoResults)).mtimeMs }, repoBefore, "the repo's results directory is untouched");
});

test("a failed ledger write fails the attempt instead of becoming a graded row", { timeout: 30_000 }, async () => {
  const model = await scriptedModel({ reply: worstScript });
  const root = await mkdtemp(join(tmpdir(), "web-bench-v3-persist-"));
  class FailingStorage extends Storage {
    override async jsonl(file: string, value: unknown): Promise<void> {
      if (file === "calls.jsonl" && JSON.stringify(value).includes('"kind":"provider-dispatch"')) throw new Error("disk full");
      await super.jsonl(file, value);
    }
  }
  try {
    const storage = new FailingStorage(root, parseV3RunId("wb-v3-persist"));
    await storage.init();
    const urls: string[] = [];
    await assert.rejects(runV3Attempt({ task, key, provider: firecrawlFake(urls), storage, ledger: memoryApiLedger({ capUsd: 1 }), client: "test", model: { baseUrl: model.baseUrl, token: TOKEN, gate: new Gate(4, 1000) } }), /disk full/);
    assert.equal(urls.length, 0, "no provider call without its reservation on disk");
  } finally {
    await model.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("a task outside the schema bounds is refused before any write, model call or provider call", { timeout: 30_000 }, async () => {
  const modelCalls: number[] = [];
  const model = await scriptedModel({ reply: (turn) => (modelCalls.push(turn), worstScript(turn)) });
  const root = await mkdtemp(join(tmpdir(), "web-bench-v3-bounds-"));
  try {
    const storage = new Storage(root, parseV3RunId("wb-v3-bounds"));
    await storage.init();
    const before = await tree(root);
    const urls: string[] = [];
    const oversized: V3Task = { ...task, instruction: '"'.repeat(4_000_000) };
    await assert.rejects(runV3Attempt({ task: oversized, key, provider: firecrawlFake(urls), storage, ledger: memoryApiLedger({ capUsd: 1 }), client: "test", model: { baseUrl: model.baseUrl, token: TOKEN, gate: new Gate(4, 1000) } }));
    const nonCanonical: V3Task = { ...task, pageUrl: 'https://example.com/"quoted"' };
    await assert.rejects(runV3Attempt({ task: nonCanonical, key, provider: firecrawlFake(urls), storage, ledger: memoryApiLedger({ capUsd: 1 }), client: "test", model: { baseUrl: model.baseUrl, token: TOKEN, gate: new Gate(4, 1000) } }));
    assert.equal(urls.length, 0);
    assert.equal(modelCalls.length, 0);
    assert.deepEqual(await tree(root), before);
  } finally {
    await model.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("runV3 validates every task and key before writing anything or calling a provider", { timeout: 30_000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), "web-bench-v3-prevalidate-"));
  try {
    const before = await tree(root);
    const urls: string[] = [];
    const bad: V3Task = { ...task, id: "bad", instruction: "x".repeat(V3_TASK_BOUNDS.instructionBytes + 1) };
    // The invalid task comes last, so a run that validated lazily would already have called the provider for the first.
    await assert.rejects(runV3({ runId: parseV3RunId("wb-v3-prevalidate"), root, client: "test", tasks: [{ task, key }, { task: bad, key }], providers: [{ provider: firecrawlFake(urls), ledger: memoryApiLedger({ capUsd: 1 }) }], model: {} }));
    await assert.rejects(runV3({ runId: parseV3RunId("wb-v3-prevalidate"), root, client: "test", tasks: [{ task: bad, key }], providers: [], model: {} }));
    assert.equal(urls.length, 0);
    assert.deepEqual(await tree(root), before);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a rejected URL's credentials never reach a public file, in the query, the userinfo or the fragment", { timeout: 60_000 }, async () => {
  const SECRET = "FRAGMENT-SECRET-91f3";
  // Userinfo makes the URL unusable (not-a-url); query and fragment secrets make an off-allowlist URL.
  const rejected = [`https://user:${SECRET}@itunes.apple.com/lookup?id=1`, `https://itunes.apple.com/lookup?id=123&api_key=${SECRET}#access_token=${SECRET}`];
  let asked = 0;
  const model = await scriptedModel({
    reply: (_turn, request) => {
      const next = rejected[asked];
      if (next !== undefined) {
        asked++;
        return { kind: "tool", name: "scrape", args: { url: next } };
      }
      if (!request.messages.some((m) => m.role === "tool" && m.content?.includes("page 1 of"))) return { kind: "tool", name: "scrape", args: { url: task.pageUrl } };
      const pages = request.messages.filter((m) => m.role === "tool").length;
      return pages < 8 ? { kind: "tool", name: "read_more", args: { call: 1, page: pages } } : { kind: "answer", content: ANSWER };
    },
  });
  const root = await mkdtemp(join(tmpdir(), "web-bench-v3-fragment-"));
  try {
    const run = await runV3({ runId: parseV3RunId("wb-v3-fragment"), root, client: "test", tasks: [{ task, key }], providers: [{ provider: firecrawlFake([]), ledger: memoryApiLedger({ capUsd: 1 }) }], model: { baseUrl: model.baseUrl, token: TOKEN, gate: new Gate(4, 1000) } });
    const events = await calls(run.directory);
    const logged = events.filter((x) => x.kind === "provider-rejected");
    assert.deepEqual(logged.map((x) => [x.reason, x.request]), [["not-a-url", undefined], ["not-allowlisted", undefined]]);
    for (const file of ["calls.jsonl", "results.jsonl"]) assert.equal((await readFile(join(run.directory, file), "utf8")).includes(SECRET), false, `${file} holds the secret`);
  } finally {
    await model.close();
    await rm(root, { recursive: true, force: true });
  }
});
