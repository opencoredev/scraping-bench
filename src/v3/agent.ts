// The live v3 agent: the replay's read_more paging (measure/agent.ts) with the frozen v3 limits, the scrape URL
// allowlist, and the answer parser from measure/parser.ts. Pure loop: the provider call and the model are injected,
// so budgets, storage and telemetry live in attempt.ts.
import { z } from "zod";
import type { ToolOutcome } from "../core/types.ts";
import { SYSTEM_PROMPT } from "../agent/index.ts";
import { neutralTool } from "../agent/tools.ts";
import type { Message, ModelCall, ModelClient, Tool } from "../model/index.ts";
import { paginate, renderOutcome } from "../../measure/render.ts";
import { parseAnswer, parsesStrictly, type Parsed } from "../../measure/parser.ts";
import { buildAllowlist, checkUrl, URL_REJECTED_MESSAGE, type UrlCheck } from "./allowlist.ts";
import { V3_LIMITS } from "./profile.ts";
import type { V3Task } from "./task.ts";

/** Same as the replay's prompt: the v2 system prompt plus the read_more sentence. */
export const V3_SYSTEM_PROMPT = `${SYSTEM_PROMPT} Long tool results arrive in pages; call read_more to see other pages.`;

export const READ_MORE_TOOL: Tool = {
  type: "function",
  function: {
    name: "read_more",
    description: "Read another page of an earlier tool result. Pages are numbered from 1.",
    parameters: {
      type: "object",
      properties: { call: { type: "integer", minimum: 1 }, page: { type: "integer", minimum: 1 } },
      required: ["call", "page"],
      additionalProperties: false,
    },
  },
};

/** Both tools are offered on every turn, so every turn's request has the same tool bytes. */
export const V3_TOOLS: readonly Tool[] = [neutralTool("scrape"), READ_MORE_TOOL];

/** Fixed replies. None echoes model output, so each has a known size. */
export const REPLIES = {
  urlRejected: URL_REJECTED_MESSAGE,
  noProviderCalls: "No more provider calls are available. Use read_more or answer.",
  noReadMore: "No more read_more calls are available. Answer with the evidence you have.",
  readLimit: "Reading limit reached. Answer with the evidence you have.",
  noSuchPage: "No such call or page.",
  unknownTool: "Unknown tool.",
} as const;

/** `maxToolCalls` is 0 for the no-tool control, which is offered no tool. */
export function initialMessages(task: V3Task, maxToolCalls: number = V3_LIMITS.providerCalls): Message[] {
  return [
    { role: "system", content: V3_SYSTEM_PROMPT },
    {
      role: "user",
      content: JSON.stringify({
        instruction: task.instruction,
        input: { track: "scrape", url: task.pageUrl },
        fields: task.fields.map((f) => ({ name: f.name, type: f.kind })),
        maxToolCalls,
      }),
    },
  ];
}

/** The line before every page. Page numbers are at most maxPagesPerResult, so its length is bounded. */
export function pageHeader({ call, page, of }: { call: number; page: number; of: number }): string {
  const more = page < of ? ` Call read_more with call=${call} and page=${page + 1} for the next page.` : "";
  return `[call ${call}, page ${page} of ${of}.${more}]\n`;
}

/**
 * C0 control characters other than tab, newline and carriage return become spaces, byte for byte. They carry no
 * text, and JSON escapes them to six bytes each; without them no page byte serializes to more than two.
 */
export function sanitizeToolText(text: string): string {
  return text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, " ");
}

/** The pages of one provider result, as the agent reads them. */
export function resultPages(outcome: ToolOutcome): { pages: readonly [string, ...string[]]; truncated: boolean } {
  const all = paginate(sanitizeToolText(renderOutcome(outcome)), V3_LIMITS.readMorePageBytes);
  const [first = "", ...rest] = all.slice(0, V3_LIMITS.maxPagesPerResult);
  return { pages: [first, ...rest], truncated: all.length > V3_LIMITS.maxPagesPerResult };
}

const TOOL_CALL_ID = /^[\w.:-]{1,64}$/;
const scrapeArgs = z.object({ url: z.string() });
const readMoreArgs = z.object({ call: z.number().int(), page: z.number().int() });

function parseArgs<T>(schema: z.ZodType<T>, raw: string): T | null {
  try {
    const parsed = schema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** Thrown by the provider caller when the provider's API allowance can't fund the next call. */
export class ProviderBudgetError extends Error {
  constructor() {
    super("Provider API budget exhausted");
  }
}
/** Thrown by the model telemetry when an attempt would pass the model allowance. Never thrown by a provider call. */
export class ModelAllowanceError extends Error {
  constructor() {
    super("Model allowance exceeded");
  }
}

export type Rejection = { readonly turn: number; readonly requested: string; readonly reason: Extract<UrlCheck, { kind: "rejected" }>["reason"] };

/** Why the loop ended. Only `answered` and `turns-exhausted` reach the parser with model text. */
export type Stop =
  | { readonly kind: "answered" }
  | { readonly kind: "turns-exhausted" }
  | { readonly kind: "provider-budget" }
  | { readonly kind: "model-allowance" }
  | { readonly kind: "deadline" }
  | { readonly kind: "model-error"; readonly message: string }
  | { readonly kind: "model-protocol"; readonly reason: "tool-call-id" | "assistant-message-oversize" };

export type V3AgentResult = {
  readonly stop: Stop;
  readonly parse: Parsed["kind"];
  readonly parsesStrictly: boolean;
  readonly answer: Readonly<Record<string, unknown>> | null;
  readonly turns: number;
  /** Provider tool calls the agent used, rejected URLs included. */
  readonly providerCalls: number;
  readonly dispatchedCalls: number;
  readonly readMoreCalls: number;
  readonly pagesRead: number;
  readonly bytesRead: number;
  readonly hitReadLimit: boolean;
  readonly rejections: readonly Rejection[];
  readonly droppedToolCalls: number;
  /** Per dispatched call: the result had more than maxPagesPerResult pages. */
  readonly truncations: readonly boolean[];
  readonly modelCalls: readonly ModelCall[];
};

export type ProviderCaller = (args: { readonly url: string; readonly signal: AbortSignal }) => Promise<ToolOutcome>;

export async function runV3Agent({
  task,
  model,
  callProvider,
  onRejection,
  signal,
  tools = "scrape",
}: {
  task: V3Task;
  model: Pick<ModelClient, "complete">;
  callProvider: ProviderCaller;
  onRejection?: (rejection: Rejection) => Promise<void>;
  signal: AbortSignal;
  /** `none`: the no-tool control. No tool is offered and any tool call the model makes anyway is refused. */
  tools?: "scrape" | "none";
}): Promise<V3AgentResult> {
  const allowlist = buildAllowlist(task);
  const messages = initialMessages(task, tools === "none" ? 0 : V3_LIMITS.providerCalls);
  const results: (readonly string[])[] = [];
  const truncations: boolean[] = [];
  const rejections: Rejection[] = [];
  const modelCalls: ModelCall[] = [];
  let providerCalls = 0;
  let readMoreCalls = 0;
  let pagesRead = 0;
  let bytesRead = 0;
  let hitReadLimit = false;
  let droppedToolCalls = 0;
  let content = "";
  let turns = 0;
  let stop: Stop = { kind: "turns-exhausted" };

  const deliver = (call: number, page: number): string => {
    const pages = results[call - 1];
    const text = pages?.[page - 1];
    if (!pages || text === undefined) return REPLIES.noSuchPage;
    const size = Buffer.byteLength(text, "utf8");
    if (bytesRead + size > V3_LIMITS.readingBudgetBytes) {
      hitReadLimit = true;
      return REPLIES.readLimit;
    }
    bytesRead += size;
    pagesRead++;
    return pageHeader({ call, page, of: pages.length }) + text;
  };

  const reply = async (turn: number, request: { function: { name: string; arguments: string } }): Promise<string> => {
    if (tools === "none") return REPLIES.unknownTool;
    switch (request.function.name) {
      case "scrape": {
        if (providerCalls >= V3_LIMITS.providerCalls) return REPLIES.noProviderCalls;
        providerCalls++;
        const args = parseArgs(scrapeArgs, request.function.arguments);
        const check: UrlCheck = args ? checkUrl(allowlist, args.url) : { kind: "rejected", requested: request.function.arguments, reason: "not-a-url" };
        if (check.kind === "rejected") {
          const rejection = { turn, requested: check.requested.slice(0, 2048), reason: check.reason } satisfies Rejection;
          rejections.push(rejection);
          await onRejection?.(rejection);
          return REPLIES.urlRejected;
        }
        const outcome = await callProvider({ url: check.dispatch, signal });
        const { pages, truncated } = resultPages(outcome);
        results.push(pages);
        truncations.push(truncated);
        return deliver(results.length, 1);
      }
      case "read_more": {
        if (readMoreCalls >= V3_LIMITS.readMoreCalls) return REPLIES.noReadMore;
        readMoreCalls++;
        const args = parseArgs(readMoreArgs, request.function.arguments);
        return args ? deliver(args.call, args.page) : REPLIES.noSuchPage;
      }
      default:
        return REPLIES.unknownTool;
    }
  };

  try {
    for (turns = 1; turns <= V3_LIMITS.modelTurns; turns++) {
      const response = await model.complete({ messages, tools: tools === "none" ? [] : V3_TOOLS, signal, forceAnswer: turns === V3_LIMITS.modelTurns, maxTokens: V3_LIMITS.maxTokens });
      modelCalls.push(response.call);
      const [request, ...extra] = response.message.tool_calls ?? [];
      if (!request) {
        content = response.message.content ?? "";
        stop = { kind: "answered" };
        break;
      }
      if (turns === V3_LIMITS.modelTurns) break;
      if (!TOOL_CALL_ID.test(request.id)) {
        stop = { kind: "model-protocol", reason: "tool-call-id" };
        break;
      }
      // parallel_tool_calls is off; a turn that still asks for several gets its first served and the rest dropped
      // from the history, so each turn adds exactly one tool reply.
      droppedToolCalls += extra.length;
      const echoed: Message = { role: "assistant", content: response.message.content, tool_calls: [request] };
      if (Buffer.byteLength(JSON.stringify(echoed), "utf8") > V3_LIMITS.maxAssistantMessageBytes) {
        stop = { kind: "model-protocol", reason: "assistant-message-oversize" };
        break;
      }
      messages.push(echoed);
      messages.push({ role: "tool", tool_call_id: request.id, content: await reply(turns, request) });
    }
  } catch (error) {
    stop = signal.aborted
      ? { kind: "deadline" }
      : error instanceof ProviderBudgetError
        ? { kind: "provider-budget" }
        : error instanceof ModelAllowanceError
          ? { kind: "model-allowance" }
          : { kind: "model-error", message: error instanceof Error ? error.message.slice(0, 200) : "unknown" };
  }
  const names = task.fields.map((f) => f.name);
  const parsed: Parsed = stop.kind === "answered" ? parseAnswer(content, names) : { kind: "no-object" };
  return {
    stop,
    parse: parsed.kind,
    parsesStrictly: stop.kind === "answered" && parsesStrictly(content, names),
    answer: parsed.kind === "answer" ? parsed.value : null,
    turns: Math.min(turns, V3_LIMITS.modelTurns),
    providerCalls,
    dispatchedCalls: results.length,
    readMoreCalls,
    pagesRead,
    bytesRead,
    hitReadLimit,
    rejections,
    droppedToolCalls,
    truncations,
    modelCalls,
  };
}
