// Captures what v2 sends: every adapter's scrape request in both lanes, the v2 limits and the model requests
// of a fake v2 scrape run. The committed golden was written before any v3 change, so a test comparing the
// current capture with it proves v3 left v2 byte-identical.
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { z } from "zod";
import type { CallContext, Lane, Task } from "../core/types.ts";
import { adapters } from "../adapters/index.ts";
import { scrapeLanes } from "../adapters/lanes.ts";
import { SYSTEM_PROMPT } from "../agent/index.ts";
import { neutralTool } from "../agent/tools.ts";
import { MAX_ANSWER_TOKENS } from "../model/index.ts";
import { CRAWL_TOOL_OUTPUT_TOKEN_CAP, PROVIDER_DEFAULTS, TOOL_OUTPUT_TOKEN_CAP, TRACK_LIMITS } from "../run/config.ts";
import { runBenchmark } from "../run/index.ts";
import { isModelRequest } from "../testing/model-route.ts";

/** Placeholder credentials for every adapter, so headers are deterministic. Never real keys. */
export const PLACEHOLDER_ENV: Readonly<Record<string, string>> = Object.fromEntries(
  ["STRING_API_KEY", "FIRECRAWL_API_KEY", "JINA_API_KEY", "SPIDER_API_KEY", "SCRAPFLY_API_KEY", "LINKUP_API_KEY", "CONTEXT_DEV_API_KEY", "TINYFISH_API_KEY", "EXA_API_KEY", "TAVILY_API_KEY", "PARALLEL_API_KEY", "BROWSERBASE_API_KEY", "BRIGHTDATA_API_KEY", "BRIGHTDATA_UNLOCKER_ZONE", "YDC_API_KEY", "MRSCRAPER_API_TOKEN"].map((k) => [k, `test-${k.toLowerCase()}`]),
);

export type Wire = { readonly method: string; readonly url: string; readonly headers: Readonly<Record<string, string>>; readonly body: string | null };

/**
 * Runs `work` with fetch replaced by a stand-in that records each request and answers 400, so no response parsing
 * and no network is involved. Restores fetch afterwards.
 */
export async function captureWire(work: () => Promise<unknown>): Promise<Wire[]> {
  const wire: Wire[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    wire.push({ method: init?.method ?? "GET", url, headers: Object.fromEntries(new Headers(init?.headers)), body: typeof init?.body === "string" ? init.body : null });
    return new Response('{"error":"stand-in"}', { status: 400, headers: { "content-type": "application/json" } });
  };
  try {
    await work();
  } finally {
    globalThis.fetch = realFetch;
  }
  return wire;
}

export const GOLDEN_URL = "https://fixture.invalid/products/orbit";

/** One scrape per provider and lane, in a fixed order, as each provider would receive it. */
export async function v2ScrapeWire(): Promise<Record<string, Wire[]>> {
  const out: Record<string, Wire[]> = {};
  const sorted = Object.values(adapters).sort((a, b) => (a.id < b.id ? -1 : 1));
  for (const { id, scrape } of sorted) {
    if (!scrape) continue;
    for (const lane of ["default", "tuned"] satisfies Lane[]) {
      const ctx: CallContext = { lane, timeoutMs: 5000, signal: new AbortController().signal };
      out[`${id}/${lane}`] = await captureWire(() => scrape({ url: GOLDEN_URL }, ctx));
    }
  }
  return out;
}

export function v2Limits() {
  return {
    trackLimits: TRACK_LIMITS,
    toolOutputTokenCap: TOOL_OUTPUT_TOKEN_CAP,
    crawlToolOutputTokenCap: CRAWL_TOOL_OUTPUT_TOKEN_CAP,
    providerDefaults: PROVIDER_DEFAULTS,
    maxAnswerTokens: MAX_ANSWER_TOKENS,
    systemPrompt: SYSTEM_PROMPT,
    scrapeTool: neutralTool("scrape"),
    scrapeLanes,
  };
}

const callEvent = z.object({ kind: z.string(), request: z.unknown().optional(), billedUsd: z.number() }).passthrough();

/**
 * A fake-adapter v2 agent run of one scrape task against a local mock model. Returns the model request bodies and
 * the provider requests the runner logged, with call IDs and timestamps dropped.
 */
export async function v2FakeScrapeRun(task: Task): Promise<{ modelRequests: unknown[]; providerEvents: unknown[] }> {
  const modelRequests: unknown[] = [];
  const server = createServer(async (req, res) => {
    if (!isModelRequest(req, res)) return;
    try {
      let body = "";
      for await (const part of req) body += part;
      // Tool results carry the call's elapsed time (an escaped `\"ms\":<n>` inside a JSON string); that is the
      // only nondeterministic value, so it is masked to 0.
      const request: unknown = JSON.parse(body.replace(/\\"ms\\":[0-9.eE+-]+/g, '\\"ms\\":0'));
      modelRequests.push(request);
      const hasTool = z.object({ messages: z.array(z.object({ role: z.string() })) }).parse(request).messages.some((m) => m.role === "tool");
      const message = hasTool
        ? { role: "assistant", content: '{"price":42}' }
        : { role: "assistant", content: null, tool_calls: [{ id: "t1", type: "function", function: { name: "scrape", arguments: JSON.stringify({ url: GOLDEN_URL }) } }] };
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ choices: [{ message }], usage: { prompt_tokens: 20, completion_tokens: 10 } }));
    } catch {
      // A 400 is not retried, so a broken mock fails the run at once instead of hanging it.
      res.writeHead(400).end();
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No address");
  const root = await mkdtemp(join(tmpdir(), "web-bench-v2-golden-"));
  try {
    const run = await runBenchmark({ tasks: [task], providers: ["fake"], lane: "default", mode: "agent", client: "golden", seed: 3, concurrency: 1, runId: "golden", root, modelBaseUrl: `http://127.0.0.1:${address.port}`, modelToken: "not-secret-test-token" });
    const events = (await readFile(join(run.directory, "calls.jsonl"), "utf8")).trim().split("\n").map((l) => callEvent.parse(JSON.parse(l)));
    const providerEvents = events.filter((e) => e.kind.startsWith("provider")).map((e) => ({ kind: e.kind, request: e.request, billedUsd: e.billedUsd }));
    return { modelRequests, providerEvents };
  } finally {
    server.close();
    server.closeAllConnections();
    await rm(root, { recursive: true, force: true });
  }
}

export async function captureV2(task: Task) {
  const saved = { ...process.env };
  Object.assign(process.env, PLACEHOLDER_ENV);
  try {
    return { limits: v2Limits(), scrapeWire: await v2ScrapeWire(), fakeRun: await v2FakeScrapeRun(task) };
  } finally {
    for (const key of Object.keys(PLACEHOLDER_ENV)) if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key];
  }
}
