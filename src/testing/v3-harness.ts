// Shared pieces for v3 window, campaign and control tests: a frozen Hacker News task served by the fake site, fake
// providers on real matrix rows, a model that answers from the evidence it was given, and a virtual clock.
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import type { Adapter, ToolOutcome } from "../core/types.ts";
import { Gate } from "../run/limits.ts";
import { Storage } from "../run/storage.ts";
import { memoryApiLedger, type ProviderApiLedger } from "../v3/attempt.ts";
import type { FrozenTask } from "../v3/freeze.ts";
import { loadSettingsMatrix, rowOf, type V3ProviderId } from "../v3/matrix.ts";
import { Oracle, oracleRequests, type Clock } from "../v3/oracle.ts";
import { parseV3RunId } from "../v3/profile.ts";
import type { SubjectProvider, WindowEnv } from "../v3/window.ts";
import { scriptedModel, type ScriptedModel, type ScriptedRequest, type ScriptedReply } from "./v3-model.ts";
import { fakeSite, type FakeSite } from "./v3-site.ts";

export const matrix = await loadSettingsMatrix();

/** An HN task, its page and its oracle entry on the fake site. `n` makes ids distinct. */
export function hnTask(n: number, label: FrozenTask["label"] = "static"): FrozenTask {
  return {
    task: {
      id: `hn/${n}`,
      family: "hn",
      site: "ycombinator",
      instruction: "Read this Hacker News item page and return one JSON object with exactly these fields.",
      pageUrl: `https://news.ycombinator.com/item?id=${n}`,
      redirectTargets: [],
      fields: [{ name: "title", kind: "text" }, { name: "author", kind: "identifier" }, { name: "site", kind: "text" }],
    },
    source: "hn",
    entityId: String(n),
    operator: "ycombinator",
    stack: "hn",
    label,
    group: "core",
    keyNames: ["title", "author", "site"],
    screeningKey: [{ kind: "text", name: "title", value: `Old story ${n}` }, { kind: "identifier", name: "author", value: "pg" }, { kind: "text", name: "site", value: "example.org", forms: ["example.org/a"] }],
    replacedFields: [],
  };
}
export const hnItem = (n: number, title = `Story number ${n}`) => JSON.stringify({ id: n, title, by: "pg", url: "https://www.example.org/a/b", type: "story" });
export const hnPage = (title: string) => ({ js: [title, "pg", "example.org"], noJs: [title, "pg", "example.org"] });

export function serveHn(site: FakeSite, n: number, title = `Story number ${n}`) {
  site.oracle.set(oracleRequests("hn", String(n))[0].url, { status: 200, body: hnItem(n, title) });
  site.pages.set(`https://news.ycombinator.com/item?id=${n}`, hnPage(title));
}

/** Evidence a fake provider returns: the answer object behind an `ANSWER ` marker, which the fake model echoes. */
export const evidence = (answer: Record<string, unknown>) => `Some page text.\nANSWER ${JSON.stringify(answer)}\nMore text.`;

export type FakeProvider = SubjectProvider & { readonly calls: string[] };
export function fakeProvider({ id, markdown, ledger }: { id: V3ProviderId; markdown: (url: string) => string; ledger?: ProviderApiLedger }): FakeProvider {
  const calls: string[] = [];
  const adapter: Adapter = {
    id,
    displayName: `FAKE ${id}`,
    cohort: "content-api",
    apiVersion: "fake-v3",
    scrape: async ({ url }): Promise<ToolOutcome> => {
      calls.push(url);
      return { kind: "ok", data: { track: "scrape", markdown: markdown(url), finalUrl: url }, ms: 1, billing: { usd: rowOf(matrix, id).maxCallUsd.usd / 5, basis: "reported", credits: 1 } };
    },
  };
  return { provider: { kind: "real", id, adapter, row: rowOf(matrix, id), matrixSha256: matrix.sha256, lane: "default", recommended: null }, ledger: ledger ?? memoryApiLedger({ capUsd: 10 }), calls };
}

const userSchema = z.object({ input: z.object({ url: z.string() }), fields: z.array(z.object({ name: z.string() })) });
/**
 * Scrapes the task URL once, then answers with the evidence's ANSWER object. With no tool offered (the no-tool
 * control) it answers nulls; on text with no marker (the correct-page control's rendered page) it answers the last
 * lines of the page, one per requested field, in order.
 */
export function evidenceReply(_turn: number, request: ScriptedRequest): ScriptedReply {
  const last = request.messages.at(-1);
  const user = userSchema.parse(JSON.parse(request.messages.find((m) => m.role === "user")?.content ?? "{}"));
  const names = user.fields.map((f) => f.name);
  if (!request.tools?.length) return { kind: "answer", content: JSON.stringify(Object.fromEntries(names.map((n) => [n, null]))) };
  if (last?.role === "tool") {
    const text = last.content ?? "";
    const marked = /ANSWER (\{.*\})/.exec(text)?.[1];
    if (marked) return { kind: "answer", content: marked };
    const lines = text.split("\n").filter((l) => l.trim() !== "").slice(-names.length);
    return { kind: "answer", content: JSON.stringify(Object.fromEntries(names.map((n, i) => [n, lines[i] ?? null]))) };
  }
  return { kind: "tool", name: "scrape", args: { url: user.input.url } };
}

/** A clock that only moves when the code under test sleeps on it. */
export function virtualClock(): Clock {
  let t = 1_700_000_000_000;
  return { now: () => t, sleep: async (ms) => { t += ms; } };
}

export type Harness = { readonly site: FakeSite; readonly model: ScriptedModel; readonly root: string; close(): Promise<void> };
export async function harness(): Promise<Harness> {
  const site = await fakeSite();
  const model = await scriptedModel({ reply: evidenceReply });
  const root = await mkdtemp(join(tmpdir(), "web-bench-v3-window-"));
  return {
    site,
    model,
    root,
    close: async () => {
      await site.close();
      await model.close();
    },
  };
}

export const TEST_TOKEN = "not-secret-v3-window-token";
export async function windowEnv(h: Harness, runId: string, opts: { intervalMs?: number; clock?: Clock; signal?: AbortSignal } = {}): Promise<WindowEnv & { readonly storage: Storage }> {
  const storage = new Storage(h.root, parseV3RunId(runId));
  await storage.init();
  const clock = opts.clock ?? virtualClock();
  const interval = opts.intervalMs ?? 0;
  const oracle = new Oracle({ storage, transport: h.site.transport, clock, retryMs: 10, intervalMs: { shopify: interval, appstore: interval, steam: interval, npm: interval, hn: interval, github: interval, crates: interval, mastodon: interval, bluesky: interval, huggingface: interval } });
  return { storage, client: "test", model: { baseUrl: h.model.baseUrl, token: TEST_TOKEN, gate: new Gate(4, 1000) }, oracle, pages: h.site.pageAccess, clock, seed: "test-seed", renderRetryMs: 10, signal: opts.signal };
}
