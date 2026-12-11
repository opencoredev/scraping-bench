import { test } from "node:test";
import assert from "node:assert/strict";
import { TRACK_LIMITS } from "../run/config.ts";
import { ModelClient } from "../model/index.ts";
import { deriveModelAllowance, worstCaseTask, worstCaseTurns } from "./allowance.ts";
import { V3_TOOLS } from "./agent.ts";
import { isV3RunId, parseV3RunId, V3_LIMITS, V3_MODEL_ALLOWANCE_USD, V3_MODEL_ATTEMPTS_PER_TURN, v3Directories } from "./profile.ts";
import { parseV3Task, v3TaskSchema, V3_TASK_BOUNDS } from "./task.ts";

test("the v3 profile freezes the plan's agent limits", () => {
  assert.deepEqual(
    { calls: V3_LIMITS.providerCalls, physical: V3_LIMITS.physicalCallsPerTask, ms: V3_LIMITS.taskDeadlineMs, page: V3_LIMITS.readMorePageBytes, budget: V3_LIMITS.readingBudgetBytes, readMore: V3_LIMITS.readMoreCalls, turns: V3_LIMITS.modelTurns, maxTokens: V3_LIMITS.maxTokens, retries: V3_LIMITS.modelRetries },
    { calls: 2, physical: 2, ms: 120_000, page: 32_000, budget: 256_000, readMore: 8, turns: 11, maxTokens: 4096, retries: 2 },
  );
  assert.equal(V3_MODEL_ATTEMPTS_PER_TURN, 3);
  // v2's scrape limits are a separate object the profile never reads or changes.
  assert.deepEqual(TRACK_LIMITS.scrape, { ms: 60_000, usd: 0.1, calls: 2 });
});

test("the frozen model allowance is the derived worst case, rounded up to the cent", () => {
  const d = deriveModelAllowance();
  assert.equal(d.allowanceUsd, V3_MODEL_ALLOWANCE_USD);
  assert.equal(d.perTurnUsd.length, V3_LIMITS.modelTurns);
  assert.ok(d.allowanceUsd >= d.exactUsd && d.allowanceUsd - d.exactUsd < 0.01);
  // Each turn is ModelClient.estimate() of that turn's serialized request: ((bytes + 4096) × $1 + 4096 × $5) / 1e6.
  const client = new ModelClient();
  worstCaseTurns().forEach((messages, i) => {
    const bytes = Buffer.byteLength(JSON.stringify({ messages, tools: V3_TOOLS }), "utf8");
    assert.equal(d.perTurnUsd[i], client.estimate({ messages, tools: V3_TOOLS }));
    assert.ok(Math.abs((d.perTurnUsd[i] ?? 0) - ((bytes + 4096) * 1 + 4096 * 5) / 1e6) < 1e-12);
  });
  // Every permitted attempt of every turn is counted.
  assert.ok(Math.abs(d.exactUsd - 3 * d.perTurnUsd.reduce((a, b) => a + b, 0)) < 1e-9);
  // Each turn's history only grows.
  for (let i = 1; i < d.perTurnUsd.length; i++) assert.ok((d.perTurnUsd[i] ?? 0) > (d.perTurnUsd[i - 1] ?? 0));
});

test("the worst-case task sits on the task bounds, and anything past them is refused", () => {
  const worst = worstCaseTask();
  assert.deepEqual(parseV3Task(worst), worst);
  assert.equal(Buffer.byteLength(worst.instruction), 2_000);
  assert.equal(Buffer.byteLength(worst.pageUrl), 2_048);
  assert.equal(v3TaskSchema.safeParse({ ...worst, instruction: worst.instruction + '"' }).success, false);
  assert.equal(v3TaskSchema.safeParse({ ...worst, pageUrl: worst.pageUrl + "a" }).success, false);
  assert.equal(v3TaskSchema.safeParse({ ...worst, instruction: "Find\u0001 it" }).success, false);
  assert.equal(v3TaskSchema.safeParse({ ...worst, fields: worst.fields.slice(0, 2) }).success, false);
  assert.equal(v3TaskSchema.safeParse({ ...worst, pageUrl: "ftp://example.com/a" }).success, false);
});

test("v3 run IDs carry the wb-v3- prefix and map to their own directories only", () => {
  assert.equal(isV3RunId("wb-v3-dev-pilot-1"), true);
  for (const bad of ["wb-v2-core", "v3-x", "wb-v3-../x", "wb-v3-A", "wb-v3-a/b"]) assert.equal(isV3RunId(bad), false, bad);
  assert.throws(() => parseV3RunId("wb-v2-core-scrape"));
  assert.deepEqual(v3Directories("results", parseV3RunId("wb-v3-x")), { public: "results/wb-v3-x", private: "results/raw-private/wb-v3-x" });
});

test("no schema-valid URL can push a worst-case attempt over the frozen model allowance", () => {
  const base = worstCaseTask();
  const origin = "https://example.com/";
  // Characters that expand when serialized, in each URL part. Raw forms that aren't canonical must be refused.
  const parts = [(c: string, n: number) => origin + c.repeat(n), (c: string, n: number) => `${origin}?${c.repeat(n - 1)}`, (c: string, n: number) => `${origin}#${c.repeat(n - 1)}`];
  for (const char of ['"', "\\", "\u0001", "\u007f", "é", " ", "\ud800", "<", " ", "%", "a"]) {
    for (const build of parts) {
      const url = build(char, V3_TASK_BOUNDS.urlBytes - origin.length);
      const candidate = { ...base, pageUrl: url };
      let valid = true;
      try {
        parseV3Task(candidate);
      } catch {
        valid = false;
      }
      if (!valid) continue;
      assert.ok(deriveModelAllowance(candidate).exactUsd <= V3_MODEL_ALLOWANCE_USD, `${JSON.stringify(url.slice(0, 40))} exceeds the allowance`);
    }
  }
  // A quote-heavy raw URL, the reviewer's counterexample, is not canonical and is refused before any dispatch.
  assert.throws(() => parseV3Task({ ...base, pageUrl: origin + '"'.repeat(V3_TASK_BOUNDS.urlBytes - origin.length) }));
});
