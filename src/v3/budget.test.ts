import { spawn } from "node:child_process";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ledgerFor, parseNotRun, parseWorksheet, phaseNeed, planProviders, readSignedLedger, walletApiLedger } from "./budget.ts";
import { loadSettingsMatrix } from "./matrix.ts";
import { readWallet, reserveWallet, walletPaths, withWalletLock } from "./wallet.ts";

const REPO = new URL("../../", import.meta.url).pathname;
const worksheetText = await readFile(join(REPO, "results/campaign-v3/budget-worksheet.md"), "utf8");
const worksheet = parseWorksheet(worksheetText);
const matrix = await loadSettingsMatrix();
const ws = (p: keyof typeof worksheet) => {
  const row = worksheet[p];
  assert.ok(row, `the worksheet runs ${p}`);
  return row;
};

test("wallet limits come from the worksheet's usable column, above each 5% floor", () => {
  assert.deepEqual(ws("firecrawl").wallet, { kind: "credits", usable: 950, perCall: 5 });
  assert.equal(ws("firecrawl").usableCalls, 190);
  assert.deepEqual(ws("contextdev").wallet, { kind: "credits", usable: 58641, perCall: 5 });
  assert.deepEqual(ws("linkup").wallet, { kind: "usd", usable: 15.01, perCall: 0.005 });
  assert.equal(ws("linkup").usableCalls, 3002);
  assert.deepEqual(ws("tinyfish").wallet, { kind: "requests", usable: 950 });
  assert.deepEqual(ws("browserbase").wallet, { kind: "requests", usable: 686 });
  assert.equal(ws("string").wallet.kind, "unknown");
  assert.equal(ws("firecrawl").floor, "50");
});

test("each worksheet runs exactly the providers whose row says run; v3.2 keeps a provider out until its credit is verified", async () => {
  const v31 = parseWorksheet(await readFile(join(REPO, "results/campaign-v3/budget-worksheet-v3.1.md"), "utf8"));
  const v32Text = await readFile(join(REPO, "results/campaign-v3/budget-worksheet-v3.2.md"), "utf8");
  const v32 = parseWorksheet(v32Text);
  assert.deepEqual(Object.keys(worksheet).sort(), ["browserbase", "contextdev", "firecrawl", "linkup", "string", "tinyfish"]);
  assert.deepEqual(Object.keys(v31).sort(), ["browserbase", "contextdev", "firecrawl", "linkup", "string", "tinyfish"]);
  assert.deepEqual(Object.keys(v32).sort(), ["browserbase", "contextdev", "firecrawl", "linkup", "string", "tinyfish"]);
  assert.deepEqual(parseNotRun(v32Text).map((n) => n.provider), ["spider", "scrapfly", "jina", "you", "exa", "tavily", "brightdata", "perplexity"]);
  assert.throws(() => parseWorksheet("| Provider | Balance | 5% floor | Usable | Worst case per call | Verdict |\n|---|---|---|---|---|---|\n| Firecrawl | 1 | 0 | 1 | 5 credits | not run: x |\n"), /no provider has a run verdict/);
});

test("not-run providers come from the worksheet's affordability table, by provider id, with its own words", () => {
  const notRun = parseNotRun(worksheetText);
  assert.deepEqual(notRun.map((n) => n.provider), ["spider", "scrapfly", "jina", "you"]);
  assert.deepEqual(notRun[0], { provider: "spider", reason: "balance (about 5 worst-case calls)", balance: "1,133 credits", worstCasePerCall: "200 credits" });
  assert.deepEqual(notRun[3], { provider: "you", reason: "further calls not authorized since v2", balance: "not probed", worstCasePerCall: null });
  // Later tables (the after-pilot tables have a Verdict column too) are not read.
  assert.deepEqual(parseNotRun(`${worksheetText}\n| Provider | Usable | Verdict |\n|---|---|---|\n| Exa | 0 | not run: later |\n`).length, 4);
  assert.throws(() => parseNotRun("| Provider | Balance | Worst case per call | Verdict |\n|---|---|---|---|\n| Nobody | 1 | 1 | not run: x |\n"), /unknown provider: Nobody/);
});

test("the pilot reserves its calls plus the 10-task repair allowance and the 40-task minimum core", () => {
  const need = phaseNeed({ kind: "pilot", tasks: 20 }, 0.025);
  assert.deepEqual(need.calls, { run: 40, reservedAfter: 100 });
  assert.ok(Math.abs(need.needUsd - 140 * 0.025) < 1e-9);
  assert.ok(Math.abs(need.runCapUsd - 40 * 0.025) < 1e-9);
});

async function root() {
  const dir = await mkdtemp(join(tmpdir(), "web-bench-v3-budget-"));
  return dir;
}
const event = (provider: string, kind: string, billedUsd: number) => JSON.stringify({ kind, provider, billedUsd, profile: "v3" });
/** Earlier spend in the shared wallet ledger: one settled reservation of `usd` by `runId`. */
async function spent({ dir, provider, runId, usd }: { dir: string; provider: "firecrawl"; runId: string; usd: number }) {
  assert.equal(await reserveWallet({ root: dir, provider, runId, usd, limits: { usableUsd: null, runCapUsd: usd } }), true);
}

test("the signed ledger sums every v3 run's dispatch reservations and signed settlements, ignoring a torn tail", async () => {
  const dir = await root();
  try {
    await mkdir(join(dir, "wb-v3-a"));
    await mkdir(join(dir, "wb-v2-other"));
    await writeFile(join(dir, "wb-v3-a", "calls.jsonl"), [event("firecrawl", "provider-dispatch", 0.025), event("firecrawl", "provider", -0.02), event("linkup", "provider-dispatch", 0.005), ""].join("\n") + '{"kind":"provider-dis');
    await writeFile(join(dir, "wb-v2-other", "calls.jsonl"), `${event("firecrawl", "provider-dispatch", 9)}\n`);
    const t = await readSignedLedger({ root: dir, provider: "firecrawl" });
    assert.ok(Math.abs(t.signedUsd - 0.005) < 1e-9);
    assert.equal(t.dispatches, 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a provider that can't fund the phase's worst case is marked not run before any call", async () => {
  const dir = await root();
  try {
    // Firecrawl has spent $1.30 (52 worst-case calls) of its $4.75 (190 calls): 140 pilot calls no longer fit.
    await spent({ dir, provider: "firecrawl", runId: "wb-v3-earlier-pilot", usd: 1.3 });
    const plans = await planProviders({ root: dir, runId: "wb-v3-x-pilot", phase: { kind: "pilot", tasks: 20 }, worksheet, matrix });
    const fc = plans.find((p) => p.provider === "firecrawl");
    assert.equal(fc?.kind, "not-run");
    assert.match(fc?.kind === "not-run" ? fc.reason : "", /^not run: balance/);
    assert.ok(plans.filter((p) => p.provider !== "firecrawl").every((p) => p.kind === "run"));
    // TinyFish's wallet is requests: 950 left funds the pilot.
    const tf = plans.find((p) => p.provider === "tinyfish");
    assert.equal(tf?.kind, "run");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("the ledger holds a run to its phase cap and the wallet; request wallets never refund a dispatch", async () => {
  const dir = await root();
  try {
    await spent({ dir, provider: "firecrawl", runId: "wb-v3-other-core", usd: 4.7 });
    const credits = walletApiLedger({ root: dir, provider: "firecrawl", runId: "wb-v3-x-core", wallet: { kind: "credits", usable: 950, perCall: 5 }, maxCallUsd: 0.025, usableUsd: 4.75, runCapUsd: 1 });
    assert.equal(await credits.canFund(0.05), true);
    assert.equal(await credits.canFund(0.075), false, "the wallet, not the run cap, stops this one");
    assert.equal(await credits.reserve(0.025), true);
    await credits.settle({ reservedUsd: 0.025, billedUsd: 0.005 });
    assert.ok(Math.abs((await readWallet({ root: dir, provider: "firecrawl" })).spentUsd - 4.705) < 1e-9);
    const requests = walletApiLedger({ root: dir, provider: "tinyfish", runId: "wb-v3-x-core", wallet: { kind: "requests", usable: 950 }, maxCallUsd: 0.001, usableUsd: 0.95, runCapUsd: 0.002 });
    assert.equal(await requests.reserve(0.001), true);
    await requests.settle({ reservedUsd: 0.001, billedUsd: 0 });
    assert.equal(await requests.reserve(0.001), true);
    assert.equal(await requests.reserve(0.001), false, "two calls is the run cap; a $0 bill gave nothing back");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("two campaigns racing for a provider's last allowance: exactly one reservation succeeds", async () => {
  const dir = await root();
  try {
    // Firecrawl's usable $4.75 is 190 worst-case calls at $0.025; earlier campaigns used 188, so 2 are left.
    await spent({ dir, provider: "firecrawl", runId: "wb-v3-earlier-core", usd: 188 * 0.025 });
    // Two campaigns plan a 1-task core phase (2 physical calls) at the same time; each sees 2 calls and may run.
    const ledgers = await Promise.all(["wb-v3-alpha-core", "wb-v3-beta-core"].map(async (runId) => {
      const [plan] = await planProviders({ root: dir, runId, phase: { kind: "core", tasks: 1 }, worksheet, matrix, only: ["firecrawl"] });
      assert.equal(plan?.kind, "run", runId);
      if (plan?.kind !== "run") throw new Error("unreachable");
      assert.equal(plan.runCapUsd, 2 * 0.025);
      return ledgerFor({ root: dir, plan });
    }));
    const [alpha, beta] = ledgers;
    if (!alpha || !beta) throw new Error("two ledgers expected");
    // Alpha spends one of the two calls; then alpha's second call (within its own cap) and beta's first race for
    // the last one.
    assert.equal(await alpha.reserve(0.025), true);
    const results = await Promise.all([alpha.reserve(0.025), beta.reserve(0.025)]);
    assert.equal(results.filter(Boolean).length, 1, `exactly one reservation succeeds: ${JSON.stringify(results)}`);
    const totals = await readWallet({ root: dir, provider: "firecrawl" });
    assert.ok(Math.abs(totals.spentUsd - 4.75) < 1e-9, "the wallet stops at its usable amount, above the 5% floor");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("separate processes reserving the last call: the wallet lock lets exactly one through", async () => {
  const dir = await root();
  try {
    await spent({ dir, provider: "firecrawl", runId: "wb-v3-earlier-core", usd: 189 * 0.025 });
    const script = `
      import { reserveWallet } from ${JSON.stringify(new URL("./wallet.ts", import.meta.url).href)};
      const [root, runId] = process.argv.slice(1);
      const ok = await reserveWallet({ root, provider: "firecrawl", runId, usd: 0.025, limits: { usableUsd: 4.75, runCapUsd: 0.075 } });
      process.stdout.write(ok ? "yes" : "no");`;
    const run = (runId: string) =>
      new Promise<string>((resolve, reject) => {
        const child = spawn(process.execPath, ["--experimental-strip-types", "--input-type=module", "-e", script, dir, runId], { stdio: ["ignore", "pipe", "inherit"] });
        let out = "";
        child.stdout.on("data", (d: Buffer) => (out += d.toString()));
        child.on("error", reject);
        child.on("exit", (code) => (code === 0 ? resolve(out) : reject(new Error(`child exited ${code}`))));
      });
    const answers = await Promise.all(["alpha", "beta", "gamma", "delta"].map((c) => run(`wb-v3-${c}-core`)));
    assert.equal(answers.filter((a) => a === "yes").length, 1, `exactly one process reserves the last call: ${answers.join(",")}`);
    const totals = await readWallet({ root: dir, provider: "firecrawl" });
    assert.ok(totals.spentUsd <= 4.75 + 1e-9);
    assert.equal(totals.reservations, 2, "the earlier spend and the one winner");
    await assert.rejects(readFile(walletPaths(dir, "firecrawl").lock), /ENOENT/, "the lock is released");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a resumed run's own spend is added back to what is available", async () => {
  const dir = await root();
  try {
    await spent({ dir, provider: "firecrawl", runId: "wb-v3-x-core", usd: 2 });
    const [plan] = await planProviders({ root: dir, runId: "wb-v3-x-core", phase: { kind: "core", tasks: 60 }, worksheet, matrix, only: ["firecrawl"] });
    assert.equal(plan?.kind, "run");
    if (plan?.kind !== "run") return;
    const ledger = ledgerFor({ root: dir, plan });
    // $3 cap for 120 calls, $2 already spent by this run.
    assert.equal(await ledger.canFund(1), true);
    assert.equal(await ledger.canFund(1.01), false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a wallet lock left by a dead process is never broken automatically: every caller fails closed", { timeout: 30_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "web-bench-v3-stale-"));
  try {
    const paths = walletPaths(dir, "firecrawl");
    await mkdir(paths.dir, { recursive: true });
    // A pid that can't be running: the kernel never hands out 2^31 - 1 here.
    await writeFile(paths.lock, JSON.stringify({ pid: 2_147_483_646, nonce: "dead" }));
    const ran: string[] = [];
    // Two callers that both see the dead owner: neither may enter, so neither can remove the other's lock.
    const results = await Promise.allSettled(["a", "b"].map((who) => withWalletLock({ root: dir, provider: "firecrawl", timeoutMs: 300 }, async () => void ran.push(who))));
    assert.deepEqual(results.map((r) => r.status), ["rejected", "rejected"]);
    assert.match(String((results[0] as PromiseRejectedResult).reason), /left by a crash: check, then remove/);
    assert.deepEqual(ran, []);
    assert.equal(JSON.parse(await readFile(paths.lock, "utf8")).nonce, "dead");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("releasing removes the lock only while it still holds this caller's nonce", { timeout: 30_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "web-bench-v3-release-"));
  try {
    const paths = walletPaths(dir, "firecrawl");
    await withWalletLock({ root: dir, provider: "firecrawl" }, async () => {
      // Someone else's lock replaces ours while we work (as a broken stale-lock scheme would): release must leave it.
      await writeFile(paths.lock, JSON.stringify({ pid: process.pid, nonce: "someone-else" }));
    });
    assert.equal(JSON.parse(await readFile(paths.lock, "utf8")).nonce, "someone-else");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
