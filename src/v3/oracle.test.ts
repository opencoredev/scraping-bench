import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { Storage } from "../run/storage.ts";
import { configuredCredentials, findLeaks } from "./credentials.ts";
import { fakeSite } from "../testing/v3-site.ts";
import { ORACLE_BODIES } from "../testing/v3-oracle-bodies.ts";
import { keySha256, Oracle, OraclePacer, oracleRequests, parseIncluded, parseOracle, pauseUntil, sanitizeRequest, type Clock, type OracleTransport } from "./oracle.ts";
import { POOL_SOURCES } from "./pool.ts";
import { parseV3RunId } from "./profile.ts";

test("every source has an official request by entity id and parses its response with the screening parsers", () => {
  for (const source of POOL_SOURCES) {
    const { id, bodies, names } = ORACLE_BODIES[source];
    const requests = oracleRequests(source, id);
    assert.equal(requests.length, bodies.length, source);
    const fields = parseOracle(source, id, bodies.map((b) => JSON.stringify(b)));
    assert.deepEqual(fields.map((f) => f.name), names, source);
  }
  assert.equal(oracleRequests("npm", "@scope/pkg")[0].url, "https://registry.npmjs.org/@scope%2Fpkg");
  assert.equal(oracleRequests("mastodon", "mstdn.example/117")[0].url, "https://mstdn.example/api/v1/statuses/117");
  assert.equal(oracleRequests("bluesky", "did:plc:abc/3mz")[0].url, `https://public.api.bsky.app/xrpc/app.bsky.feed.getPosts?uris=${encodeURIComponent("at://did:plc:abc/app.bsky.feed.post/3mz")}`);
  assert.deepEqual(oracleRequests("github", "o/r").map((r) => [r.via, r.url]), [["gh", "https://api.github.com/repos/o/r/releases/latest"], ["gh", "https://api.github.com/repos/o/r"]]);
  // Mastodon keeps its forms: the server comes from the status URL.
  const m = parseOracle("mastodon", ORACLE_BODIES.mastodon.id, ORACLE_BODIES.mastodon.bodies.map((b) => JSON.stringify(b)));
  assert.deepEqual(m.find((f) => f.name === "username"), { kind: "identifier", name: "username", value: "redoctor", forms: ["@redoctor", "@redoctor@mstdn.example"] });
});

test("gh --include output splits into status, headers and body", () => {
  const r = parseIncluded("HTTP/2.0 404 Not Found\r\nX-Ratelimit-Remaining: 4999\r\nContent-Type: application/json\r\n\r\n{\"message\":\"Not Found\"}");
  assert.deepEqual(r, { status: 404, headers: { "x-ratelimit-remaining": "4999", "content-type": "application/json" }, body: '{"message":"Not Found"}' });
});

/** A clock that only moves when the code under test sleeps. */
function fakeClock(): Clock & { readonly slept: number[] } {
  let t = 1_000_000;
  const slept: number[] = [];
  return { now: () => t, sleep: async (ms) => { slept.push(ms); t += ms; }, slept };
}

test("the pacer spaces requests to one host and identical requests by the interval, and honors pauses", async () => {
  const clock = fakeClock();
  const pacer = new OraclePacer(clock);
  const a = { method: "GET", url: "https://api.example/a", headers: {}, via: "http" } as const;
  const b = { method: "GET", url: "https://api.example/b", headers: {}, via: "http" } as const;
  const other = { method: "GET", url: "https://other.example/a", headers: {}, via: "http" } as const;
  await pacer.turn(a, 3_000);
  await pacer.turn(other, 3_000);
  assert.deepEqual(clock.slept, [], "another host is not held back");
  await pacer.turn(b, 3_000);
  assert.deepEqual(clock.slept, [3_000]);
  pacer.pause(a, clock.now() + 60_000);
  await pacer.turn(a, 3_000);
  assert.deepEqual(clock.slept, [3_000, 60_000]);
});

test("Retry-After (seconds or a date), a JSON backoff and GitHub's reset all pause the source", () => {
  const now = Date.parse("2026-11-09T12:00:00Z");
  assert.equal(pauseUntil({ status: 429, headers: { "retry-after": "7" }, body: "" }, now), now + 7_000);
  assert.equal(pauseUntil({ status: 503, headers: { "retry-after": "Mon, 09 Nov 2026 12:00:30 GMT" }, body: "" }, now), now + 30_000);
  assert.equal(pauseUntil({ status: 200, headers: {}, body: '{"items":[],"backoff":10}' }, now), now + 10_000);
  assert.equal(pauseUntil({ status: 200, headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(now / 1000 + 90) }, body: "{}" }, now), now + 90_000);
  assert.equal(pauseUntil({ status: 200, headers: {}, body: "{}" }, now), null);
});

const publicFetch = z.object({ kind: z.literal("oracle-fetch"), attempt: z.number(), outcome: z.string(), requests: z.array(z.object({ request: z.object({ url: z.string(), headers: z.record(z.string(), z.string()) }), responseSha256: z.string().nullable(), privatePath: z.string() })) });

test("fetches store full requests and bodies privately (0700/0600) and only sanitized requests and hashes publicly", async () => {
  const site = await fakeSite();
  const root = await mkdtemp(join(tmpdir(), "web-bench-v3-oracle-"));
  try {
    const storage = new Storage(root, parseV3RunId("wb-v3-oracle"));
    await storage.init();
    const { id, bodies } = ORACLE_BODIES.hn;
    const url = oracleRequests("hn", id)[0].url;
    site.oracle.set(url, { status: 200, body: JSON.stringify(bodies[0]) });
    const clock = fakeClock();
    const oracle = new Oracle({ storage, transport: site.transport, clock });
    const f = await oracle.fetch({ source: "hn", entityId: id, keyNames: ["title", "author", "site"], context: { windowId: "w1", taskId: "hn/1", phase: "open" } });
    assert.equal(f.kind, "ok");
    if (f.kind !== "ok") return;
    assert.equal(f.keySha256, keySha256(f.key));
    assert.deepEqual(f.key.map((k) => k.name), ["title", "author", "site"]);
    const dir = join(storage.privateDirectory, "oracle");
    assert.equal((await stat(dir)).mode & 0o777, 0o700);
    const [file] = await readdir(dir);
    assert.ok(file);
    assert.equal((await stat(join(dir, file))).mode & 0o777, 0o600);
    const saved = z.object({ request: z.object({ url: z.string(), headers: z.record(z.string(), z.string()) }), response: z.object({ body: z.string() }) }).parse(JSON.parse(await readFile(join(dir, file), "utf8")));
    assert.equal(saved.request.url, url);
    assert.equal(saved.response.body, JSON.stringify(bodies[0]));
    const line = publicFetch.parse(JSON.parse((await readFile(join(storage.directory, "oracle.jsonl"), "utf8")).trim()));
    assert.equal(line.requests[0]?.privatePath, `raw-private/wb-v3-oracle/oracle/${file}`);
    assert.match(line.requests[0]?.responseSha256 ?? "", /^[0-9a-f]{64}$/);
  } finally {
    await site.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("a failed fetch is retried once after the retry delay, and both attempts are recorded", async () => {
  const root = await mkdtemp(join(tmpdir(), "web-bench-v3-oracle-retry-"));
  try {
    const storage = new Storage(root, parseV3RunId("wb-v3-oracle-retry"));
    await storage.init();
    let calls = 0;
    const transport: OracleTransport = async () => (++calls === 1 ? { status: 503, headers: {}, body: "" } : { status: 200, headers: {}, body: JSON.stringify(ORACLE_BODIES.hn.bodies[0]) });
    const clock = fakeClock();
    const oracle = new Oracle({ storage, transport, clock, retryMs: 5_000 });
    const f = await oracle.fetch({ source: "hn", entityId: "1", keyNames: ["title", "author", "site"], context: { windowId: "w", taskId: "t", phase: "open" } });
    assert.deepEqual([f.kind, f.attempts, calls], ["ok", 2, 2]);
    assert.ok(clock.slept.includes(5_000));
    const lines = (await readFile(join(storage.directory, "oracle.jsonl"), "utf8")).trim().split("\n").map((l) => publicFetch.parse(JSON.parse(l)));
    assert.deepEqual(lines.map((l) => [l.attempt, l.outcome]), [[1, "failed"], [2, "ok"]]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a missing keyed field fails the fetch rather than producing a partial key", async () => {
  const root = await mkdtemp(join(tmpdir(), "web-bench-v3-oracle-missing-"));
  try {
    const storage = new Storage(root, parseV3RunId("wb-v3-oracle-missing"));
    await storage.init();
    const transport: OracleTransport = async () => ({ status: 200, headers: {}, body: JSON.stringify({ id: 1, title: "T", by: "pg", type: "story" }) });
    const oracle = new Oracle({ storage, transport, clock: fakeClock() });
    const f = await oracle.fetchOnce({ source: "hn", entityId: "1", keyNames: ["title", "author", "site"] });
    assert.equal(f.kind, "failed");
    assert.equal(f.kind === "failed" ? f.reason : "", "schema-mismatch");
    assert.match(f.kind === "failed" ? (f.privateDetail ?? "") : "", /item has no URL/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("sanitized requests drop every header but Accept and User-Agent and redact credential parameters", () => {
  process.env.WEB_BENCH_TEST_ORACLE_KEY = "cred-in-ua-1234";
  try {
    const s = sanitizeRequest({ method: "GET", url: "https://api.example/x?key=abc123&site=so&access_token=tok", headers: { Authorization: "token zzz", Accept: "application/json", "User-Agent": "bot cred-in-ua-1234" }, via: "http" });
    assert.equal(s.url, "https://api.example/x?key=%5Bredacted%5D&site=so&access_token=%5Bredacted%5D");
    assert.deepEqual(s.headers, { accept: "application/json", "user-agent": "bot [REDACTED]" });
  } finally {
    delete process.env.WEB_BENCH_TEST_ORACLE_KEY;
  }
});

test("no configured credential reaches the public results from a malformed body, an error body or a transport error", async () => {
  // One credential is in the environment (redact() knows it), one only in the provider env file (redact() does not).
  const inEnv = "tok_live_ENV0x9f3a";
  const inFile = "tok_live_FILE7c21";
  process.env.WEB_BENCH_TEST_ORACLE_TOKEN = inEnv;
  const root = await mkdtemp(join(tmpdir(), "web-bench-v3-oracle-leak-"));
  try {
    const storage = new Storage(root, parseV3RunId("wb-v3-oracle-leak"));
    await storage.init();
    // Each request of the fake oracle fails differently, and every failure carries both credentials.
    const failures: readonly (() => ReturnType<OracleTransport>)[] = [
      // Malformed JSON: V8's SyntaxError quotes the start of the body.
      async () => ({ status: 200, headers: {}, body: inEnv }),
      async () => ({ status: 200, headers: {}, body: inFile }),
      async () => ({ status: 200, headers: {}, body: `{"title": ${inFile}}` }),
      // Valid JSON of the wrong shape.
      async () => ({ status: 200, headers: {}, body: JSON.stringify({ id: inFile, title: inEnv, by: 7, type: "story" }) }),
      // An error status whose body echoes the credentials.
      async () => ({ status: 401, headers: {}, body: `bad token ${inEnv} ${inFile}` }),
      // Transport errors whose messages carry them.
      async () => {
        throw new Error(`connect ECONNREFUSED https://api.example/?token=${inFile}&key=${inEnv}\nsecond line ${inFile}`);
      },
      async () => {
        throw Object.assign(new Error(`timed out after ${inFile}`), { name: "TimeoutError" });
      },
    ];
    const reasons: string[] = [];
    for (const [i, fail] of failures.entries()) {
      const oracle = new Oracle({ storage, transport: () => fail(), clock: fakeClock(), retryMs: 1 });
      const f = await oracle.fetch({ source: "hn", entityId: "1", keyNames: ["title", "author", "site"], context: { windowId: `w${i}`, taskId: "hn/1", phase: "open" } });
      assert.equal(f.kind, "failed");
      if (f.kind === "failed") reasons.push(f.reason);
    }
    assert.deepEqual(reasons, ["parse-error", "parse-error", "parse-error", "schema-mismatch", "http-401", "network", "timeout"]);
    const credentials = configuredCredentials({ env: process.env, envFile: `PROVIDER_API_KEY=${inFile}\n` });
    assert.ok(credentials.includes(inEnv) && credentials.includes(inFile));
    // The whole results root, minus raw-private: oracle.jsonl and anything else a run wrote publicly.
    assert.deepEqual(await findLeaks({ dir: root, credentials }), []);
    const lines = (await readFile(join(storage.directory, "oracle.jsonl"), "utf8")).trim().split("\n").map((l) => z.object({ reason: z.string(), requests: z.array(z.object({ error: z.string().nullable() })) }).parse(JSON.parse(l)));
    assert.ok(lines.every((l) => /^(?:http-\d{3}|parse-error|schema-mismatch|field-missing|backoff-exceeded|timeout|network)$/.test(l.reason)), "public reasons are fixed codes");
    assert.ok(lines.flatMap((l) => l.requests).every((r) => r.error === null || r.error === "network" || r.error === "timeout"), "public request errors are fixed codes");
    // The detail is kept privately, through redact().
    const detail = await readFile(join(storage.privateDirectory, "oracle", "failures.jsonl"), "utf8");
    assert.match(detail, /is not valid JSON/);
    assert.match(detail, /ECONNREFUSED/);
    assert.ok(!detail.includes(inEnv) && detail.includes("[REDACTED]"), "the private detail is redacted");
  } finally {
    delete process.env.WEB_BENCH_TEST_ORACLE_TOKEN;
    await rm(root, { recursive: true, force: true });
  }
});
