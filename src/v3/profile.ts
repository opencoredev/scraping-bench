// The v3 campaign profile. v3 tasks keep `track: "scrape"` (Track stays the four-value union); this profile, not
// a new track, selects the frozen agent limits, the settings matrix and the output directory. v2's
// TRACK_LIMITS.scrape and v2 output paths are untouched. See docs/PLAN-v3.md, "Agent limits".
import { join } from "node:path";
import { MAX_ANSWER_TOKENS } from "../model/index.ts";

export const V3_PROFILE = "v3";
export type ProfileId = typeof V3_PROFILE;

/** Frozen before the dev pilot. The task deadline may change once after the pilot, before the freeze, never after. */
export const V3_LIMITS = {
  /** Provider tool calls the agent may make per task (a rejected URL also costs one). */
  providerCalls: 2,
  /** Physical provider calls per task: the "answer in response" check reuses the agent's first call. */
  physicalCallsPerTask: 2,
  taskDeadlineMs: 120_000,
  readMorePageBytes: 32_000,
  /** Bytes of page text delivered to the model per task, first pages included; harness headers don't count. */
  readingBudgetBytes: 256_000,
  readMoreCalls: 8,
  /** 2 provider calls + 8 read_more calls + 1 final answer. */
  modelTurns: 11,
  maxTokens: 4096,
  /** Transport retries per model turn, frozen at the ModelClient default (3 attempts, backoff 250 ms × 2^attempt). */
  modelRetries: 2,
  /** Pages kept per provider result; later bytes are never offered and the call is recorded as truncated. */
  maxPagesPerResult: 999,
  /** Largest assistant message echoed back into the conversation, serialized (4 bytes per output token). */
  maxAssistantMessageBytes: 16_384,
} as const;

export const V3_MODEL_ATTEMPTS_PER_TURN = V3_LIMITS.modelRetries + 1;

/**
 * Agent runs per provider, lane and task. Each reads the window's raw call (src/v3/session.ts), so more runs measure
 * the model's spread on the same provider output and add no provider calls. Controls run once.
 */
export const V3_AGENT_SEEDS = 3;

// The limits are tied to each other; a change to one that breaks the others fails at import.
if (V3_LIMITS.modelTurns !== V3_LIMITS.providerCalls + V3_LIMITS.readMoreCalls + 1) throw new Error("v3 turns must be calls + read_more + 1");
if (V3_LIMITS.readingBudgetBytes / V3_LIMITS.readMorePageBytes !== V3_LIMITS.readMoreCalls) throw new Error("v3 reading budget must be read_more calls × page size");
if (V3_LIMITS.maxTokens !== MAX_ANSWER_TOKENS) throw new Error("v3 max_tokens must equal the v2 answer cap");
if (V3_LIMITS.maxAssistantMessageBytes !== 4 * V3_LIMITS.maxTokens) throw new Error("v3 assistant echo cap is 4 bytes per output token");

/**
 * Model allowance per provider attempt, in list-price USD: an accounting bound that never blocks a provider call.
 * Derived by `deriveModelAllowance()` in allowance.ts on the worst-case task; a test fails if the two differ.
 */
export const V3_MODEL_ALLOWANCE_USD = 14.12;

/** Run IDs of this profile start with this prefix, so its output never lands in a v2 directory. */
export const V3_RUN_PREFIX = "wb-v3-";

export type V3RunId = string & { readonly __brand: "V3RunId" };

export function isV3RunId(value: string): value is V3RunId {
  return value.startsWith(V3_RUN_PREFIX) && /^[a-z0-9][a-z0-9.-]*$/.test(value) && !value.includes("..");
}

export function parseV3RunId(value: string): V3RunId {
  if (!isV3RunId(value)) throw new Error(`v3 run IDs start with ${V3_RUN_PREFIX} and use [a-z0-9.-]: ${value}`);
  return value;
}

/** The public and private directories one v3 run writes to, and nothing else. */
export function v3Directories(root: string, runId: V3RunId): { readonly public: string; readonly private: string } {
  return { public: join(root, runId), private: join(root, "raw-private", runId) };
}
