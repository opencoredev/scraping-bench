// Derives the v3 model allowance from the worst-case task instead of assuming one (docs/PLAN-v3.md, "Agent limits").
// The worst case is built with the live agent's own message builders and priced by ModelClient.estimate() on the
// serialized messages and tools of every turn, times every permitted attempt per turn.
import type { Message } from "../model/index.ts";
import { ModelClient } from "../model/index.ts";
import { initialMessages, pageHeader, REPLIES, V3_TOOLS } from "./agent.ts";
import { V3_LIMITS, V3_MODEL_ATTEMPTS_PER_TURN } from "./profile.ts";
import { FIELD_KINDS, V3_TASK_BOUNDS, type V3Task } from "./task.ts";

const repeat = (char: string, bytes: number) => char.repeat(bytes);
/** `"` is escaped once inside the user message's own JSON and again in the request: the costliest legal prose byte. */
const QUOTE = '"';

/**
 * The costliest canonical URL byte. A canonical URL (`new URL(u).href === u`, which v3TaskSchema requires) is ASCII,
 * percent-encodes `"`, control characters and non-ASCII, and keeps `\` only in the query and fragment, where, like a
 * quote in the instruction, it is escaped in the user message's JSON and again in the request.
 */
const BACKSLASH = "\\";

/** A task at every bound of v3TaskSchema: longest instruction of quotes, longest backslash-heavy URL, longest names. */
export function worstCaseTask(): V3Task {
  const longestKind = [...FIELD_KINDS].sort((a, b) => b.length - a.length)[0] ?? "text";
  const name = (i: number) => `f${i}${"x".repeat(V3_TASK_BOUNDS.fieldNameLength - 2)}`;
  const origin = "https://example.com/?";
  return {
    id: "worst-case",
    family: "worst-case",
    site: "worst-case",
    instruction: repeat(QUOTE, V3_TASK_BOUNDS.instructionBytes),
    pageUrl: origin + repeat(BACKSLASH, V3_TASK_BOUNDS.urlBytes - origin.length),
    redirectTargets: [],
    fields: [{ name: name(1), kind: longestKind }, { name: name(2), kind: longestKind }, { name: name(3), kind: longestKind }],
  };
}

/** An assistant tool-call turn serialized at exactly the echo cap, with the longest legal tool call ID. */
function worstAssistant(): Message {
  const id = "i".repeat(64);
  const shell: Message = { role: "assistant", content: "", tool_calls: [{ id, type: "function", function: { name: "read_more", arguments: '{"call":1,"page":1}' } }] };
  const pad = V3_LIMITS.maxAssistantMessageBytes - Buffer.byteLength(JSON.stringify(shell), "utf8");
  return { ...shell, content: "a".repeat(pad) };
}

/** The longest page header the agent can write. */
function worstHeader(): string {
  const max = V3_LIMITS.maxPagesPerResult;
  return [pageHeader({ call: V3_LIMITS.providerCalls, page: max - 1, of: max }), pageHeader({ call: V3_LIMITS.providerCalls, page: max, of: max })].sort((a, b) => b.length - a.length)[0] ?? "";
}

/**
 * Turn by turn, the largest conversation the agent can send: every turn echoes a full assistant message and gets
 * one reply. The first 8 replies are full pages of quotes (the reading budget in pages; sanitizeToolText leaves no
 * byte that serializes to more than two), the rest the longest fixed reply.
 */
export function worstCaseTurns(task: V3Task = worstCaseTask()): Message[][] {
  const id = "i".repeat(64);
  const page = worstHeader() + repeat(QUOTE, V3_LIMITS.readMorePageBytes);
  const longestReply = Object.values(REPLIES).sort((a, b) => b.length - a.length)[0] ?? "";
  const pagesInBudget = V3_LIMITS.readingBudgetBytes / V3_LIMITS.readMorePageBytes;
  const turns: Message[][] = [];
  const messages = initialMessages(task);
  for (let turn = 1; turn <= V3_LIMITS.modelTurns; turn++) {
    turns.push([...messages]);
    messages.push(worstAssistant());
    messages.push({ role: "tool", tool_call_id: id, content: turn <= pagesInBudget ? page : longestReply });
  }
  return turns;
}

export type AllowanceDerivation = {
  readonly perTurnUsd: readonly number[];
  readonly attemptsPerTurn: number;
  readonly exactUsd: number;
  /** Rounded up to the cent. */
  readonly allowanceUsd: number;
  readonly lastTurnRequestBytes: number;
};

export function deriveModelAllowance(task: V3Task = worstCaseTask()): AllowanceDerivation {
  const client = new ModelClient();
  const perTurnUsd = worstCaseTurns(task).map((messages) => client.estimate({ messages, tools: V3_TOOLS, maxTokens: V3_LIMITS.maxTokens }));
  const exactUsd = perTurnUsd.reduce((sum, usd) => sum + usd * V3_MODEL_ATTEMPTS_PER_TURN, 0);
  const last = worstCaseTurns(task).at(-1) ?? [];
  return {
    perTurnUsd,
    attemptsPerTurn: V3_MODEL_ATTEMPTS_PER_TURN,
    exactUsd,
    allowanceUsd: Math.ceil(exactUsd * 100) / 100,
    lastTurnRequestBytes: Buffer.byteLength(JSON.stringify({ messages: last, tools: V3_TOOLS }), "utf8"),
  };
}
