import { test } from "node:test";
import assert from "node:assert/strict";
import type { ToolOutcome } from "../core/types.ts";
import type { Message, ModelCall, ModelClient } from "../model/index.ts";
import { paginate, renderOutcome } from "../../measure/render.ts";
import { REPLAY_PROMPT } from "../../measure/agent.ts";
import { worstCaseTurns } from "./allowance.ts";
import { pageHeader, ProviderBudgetError, REPLIES, resultPages, runV3Agent, sanitizeToolText, V3_SYSTEM_PROMPT, V3_TOOLS } from "./agent.ts";
import { V3_LIMITS } from "./profile.ts";
import type { V3Task } from "./task.ts";

const task: V3Task = {
  id: "appstore-123",
  family: "appstore",
  site: "apps.apple.com",
  instruction: "Read the App Store page and report the app's current version, seller and minimum iOS version.",
  pageUrl: "https://apps.apple.com/us/app/id123",
  redirectTargets: ["https://apps.apple.com/us/app/some-app/id123"],
  fields: [{ name: "version", kind: "version" }, { name: "seller", kind: "text" }, { name: "min_os", kind: "version" }],
};
const ANSWER = '{"version":"5.2.1","seller":"Acme Inc.","min_os":"16.0"}';

type Turn = { readonly name: string; readonly args: unknown } | { readonly answer: string } | { readonly raw: Message };
const call: ModelCall = { model: "claude-haiku-5-5", inputTokens: 1, outputTokens: 1, modelUsd: 0, ms: 0, attempt: 0, pricingBasis: "list-price-estimate" };

/** An in-process model that plays a script, one entry per turn, and records what it was sent. */
function scripted(turns: readonly Turn[]) {
  const seen: { messages: Message[]; forceAnswer: boolean }[] = [];
  const model: Pick<ModelClient, "complete"> = {
    complete: async ({ messages, forceAnswer }) => {
      seen.push({ messages: [...messages], forceAnswer: forceAnswer ?? false });
      const t = turns[seen.length - 1] ?? { answer: "" };
      const message =
        "raw" in t
          ? { role: "assistant" as const, content: t.raw.content, tool_calls: t.raw.tool_calls }
          : "answer" in t
            ? { role: "assistant" as const, content: t.answer, tool_calls: undefined }
            : { role: "assistant" as const, content: null, tool_calls: [{ id: `call_${seen.length}`, type: "function" as const, function: { name: t.name, arguments: JSON.stringify(t.args) } }] };
      return { message, call };
    },
  };
  return { model, seen };
}

const scrapeOk = (markdown: string): ToolOutcome => ({ kind: "ok", data: { track: "scrape", markdown, finalUrl: task.pageUrl }, ms: 1, billing: { usd: 0, basis: "list-price", credits: null } });
function provider(markdown: string) {
  const urls: string[] = [];
  return { urls, callProvider: async ({ url }: { url: string }) => (urls.push(url), scrapeOk(markdown)) };
}
const toolReplies = (messages: readonly Message[]) => messages.filter((m) => m.role === "tool").map((m) => m.content ?? "");
const signal = () => new AbortController().signal;

test("the live agent uses the replay's prompt and offers scrape and read_more every turn", () => {
  assert.equal(V3_SYSTEM_PROMPT, REPLAY_PROMPT);
  assert.deepEqual(V3_TOOLS.map((t) => t.function.name), ["scrape", "read_more"]);
});

test("a long result is paged at 32,000 bytes and read with read_more, as in the replay", async () => {
  const body = "x".repeat(100_000);
  const p = provider(body);
  const { model, seen } = scripted([{ name: "scrape", args: { url: task.pageUrl } }, { name: "read_more", args: { call: 1, page: 2 } }, { name: "read_more", args: { call: 1, page: 9 } }, { answer: ANSWER }]);
  const r = await runV3Agent({ task, model, callProvider: p.callProvider, signal: signal() });
  const pages = paginate(renderOutcome(scrapeOk(body)), 32_000);
  assert.deepEqual(resultPages(scrapeOk(body)).pages, pages);
  const replies = toolReplies(seen.at(-1)?.messages ?? []);
  assert.equal(replies[0], pageHeader({ call: 1, page: 1, of: pages.length }) + pages[0]);
  assert.equal(replies[1], pageHeader({ call: 1, page: 2, of: pages.length }) + pages[1]);
  assert.equal(replies[2], REPLIES.noSuchPage);
  assert.equal(r.stop.kind, "answered");
  assert.deepEqual([r.pagesRead, r.bytesRead, r.readMoreCalls, r.dispatchedCalls], [2, Buffer.byteLength((pages[0] ?? "") + (pages[1] ?? "")), 2, 1]);
  assert.deepEqual(r.answer, JSON.parse(ANSWER));
});

test("the reading budget stops at 256,000 bytes of page text, then the agent still answers", async () => {
  const p = provider("y".repeat(32_000 * 12));
  const script: Turn[] = [{ name: "scrape", args: { url: task.pageUrl } }, { name: "scrape", args: { url: task.pageUrl } }];
  for (let page = 2; page <= 9; page++) script.push({ name: "read_more", args: { call: 1, page } });
  script.push({ answer: ANSWER });
  const { model, seen } = scripted(script);
  const r = await runV3Agent({ task, model, callProvider: p.callProvider, signal: signal() });
  assert.equal(r.pagesRead, 8);
  assert.ok(r.bytesRead <= V3_LIMITS.readingBudgetBytes);
  assert.equal(r.hitReadLimit, true);
  assert.equal(r.turns, 11);
  assert.equal(r.stop.kind, "answered");
  assert.deepEqual(seen.map((s) => s.forceAnswer), [...Array(10).fill(false), true]);
  assert.deepEqual(toolReplies(seen.at(-1)?.messages ?? []).slice(-2), [REPLIES.readLimit, REPLIES.readLimit]);
  // Every request the agent sent is no larger than the worst case the allowance was derived from.
  const worst = worstCaseTurns();
  seen.forEach((s, i) => assert.ok(Buffer.byteLength(JSON.stringify(s.messages)) <= Buffer.byteLength(JSON.stringify(worst[i])), `turn ${i + 1}`));
});

test("a URL outside the allowlist costs a tool call, calls no provider and is reported", async () => {
  const p = provider("page");
  const rejected: unknown[] = [];
  const { model, seen } = scripted([
    { name: "scrape", args: { url: "https://itunes.apple.com/lookup?id=123" } },
    { name: "scrape", args: { url: "http://apps.apple.com/us/app/id123/" } },
    { name: "scrape", args: { url: task.pageUrl } },
    { answer: ANSWER },
  ]);
  const r = await runV3Agent({ task, model, callProvider: p.callProvider, signal: signal(), onRejection: async (x) => void rejected.push(x) });
  assert.deepEqual(p.urls, [task.pageUrl]);
  assert.deepEqual(r.rejections, [{ turn: 1, requested: "https://itunes.apple.com/lookup?id=123", reason: "not-allowlisted" }]);
  assert.deepEqual(rejected, r.rejections);
  assert.deepEqual([r.providerCalls, r.dispatchedCalls], [2, 1]);
  const replies = toolReplies(seen.at(-1)?.messages ?? []);
  assert.equal(replies[0], REPLIES.urlRejected);
  assert.equal(replies[2], REPLIES.noProviderCalls);
});

test("malformed scrape arguments are a rejected call, not a crash", async () => {
  const p = provider("page");
  const { model } = scripted([{ name: "scrape", args: { href: task.pageUrl } }, { answer: ANSWER }]);
  const r = await runV3Agent({ task, model, callProvider: p.callProvider, signal: signal() });
  assert.equal(r.rejections[0]?.reason, "not-a-url");
  assert.equal(p.urls.length, 0);
});

for (const [label, content, parse, strict] of [
  ["a bare object", ANSWER, "answer", true],
  ["a fenced object", "```json\n" + ANSWER + "\n```", "answer", true],
  ["an object wrapped in prose", `Here is the answer: ${ANSWER} Hope that helps.`, "answer", false],
  ["two candidate objects", `${ANSWER} or maybe ${ANSWER.replace("5.2.1", "5.2.0")}`, "several-objects", false],
  ["no object", "I could not find it.", "no-object", false],
] as const)
  test(`the answer parser grades ${label} as ${parse}, with parsesStrictly=${strict} as a diagnostic`, async () => {
    const { model } = scripted([{ answer: content }]);
    const r = await runV3Agent({ task, model, callProvider: provider("").callProvider, signal: signal() });
    assert.equal(r.parse, parse);
    assert.equal(r.parsesStrictly, strict);
    assert.equal(r.answer === null, parse !== "answer");
  });

test("extra tool calls in one turn are dropped, so each turn adds exactly one reply", async () => {
  const p = provider("page");
  const two: Message = { role: "assistant", content: null, tool_calls: [1, 2].map((i) => ({ id: `c${i}`, type: "function" as const, function: { name: "scrape", arguments: JSON.stringify({ url: task.pageUrl }) } })) };
  const { model, seen } = scripted([{ raw: two }, { answer: ANSWER }]);
  const r = await runV3Agent({ task, model, callProvider: p.callProvider, signal: signal() });
  assert.equal(r.droppedToolCalls, 1);
  assert.equal(p.urls.length, 1);
  const history = seen.at(-1)?.messages ?? [];
  assert.equal(history.filter((m) => m.role === "assistant")[0]?.tool_calls?.length, 1);
  assert.equal(history.filter((m) => m.role === "tool").length, 1);
});

test("an assistant turn past the echo cap or with an unusual tool call ID stops as a model protocol failure", async () => {
  const big: Message = { role: "assistant", content: "z".repeat(V3_LIMITS.maxAssistantMessageBytes), tool_calls: [{ id: "c1", type: "function", function: { name: "read_more", arguments: "{}" } }] };
  const oversize = await runV3Agent({ task, model: scripted([{ raw: big }]).model, callProvider: provider("").callProvider, signal: signal() });
  assert.deepEqual(oversize.stop, { kind: "model-protocol", reason: "assistant-message-oversize" });
  const badId: Message = { role: "assistant", content: null, tool_calls: [{ id: "x".repeat(65), type: "function", function: { name: "read_more", arguments: "{}" } }] };
  const id = await runV3Agent({ task, model: scripted([{ raw: badId }]).model, callProvider: provider("").callProvider, signal: signal() });
  assert.deepEqual(id.stop, { kind: "model-protocol", reason: "tool-call-id" });
  assert.equal(id.parse, "no-object");
});

test("a provider budget stop ends the attempt without an answer", async () => {
  const { model } = scripted([{ name: "scrape", args: { url: task.pageUrl } }]);
  const r = await runV3Agent({ task, model, callProvider: async () => { throw new ProviderBudgetError(); }, signal: signal() });
  assert.deepEqual(r.stop, { kind: "provider-budget" });
  assert.equal(r.answer, null);
});

test("tool calls on the forced final turn end the attempt with no answer", async () => {
  const script: Turn[] = Array.from({ length: 11 }, () => ({ name: "read_more", args: { call: 1, page: 1 } }));
  const r = await runV3Agent({ task, model: scripted(script).model, callProvider: provider("").callProvider, signal: signal() });
  assert.deepEqual([r.stop.kind, r.turns, r.readMoreCalls, r.parse], ["turns-exhausted", 11, 8, "no-object"]);
});

test("control characters become spaces byte for byte, so no page byte serializes to more than two", () => {
  const raw = "a\u0000b\u0007c\u000bd\u001fe\tf\ng\rh";
  const clean = sanitizeToolText(raw);
  assert.equal(clean, "a b c d e\tf\ng\rh");
  assert.equal(Buffer.byteLength(clean), Buffer.byteLength(raw));
  const every = Array.from({ length: 128 }, (_, i) => String.fromCharCode(i)).join("");
  assert.ok(JSON.stringify(sanitizeToolText(every)).length - 2 <= 2 * every.length);
  for (const ch of sanitizeToolText(every)) assert.ok(JSON.stringify(ch).length - 2 <= 2, JSON.stringify(ch));
});
