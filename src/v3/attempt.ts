// One provider attempt at one task under the v3 profile: the seam phase 2b's task-window runner calls. Given a task,
// a provider and a live key it runs the paged agent, records signed ledger events, grades with the parser from
// measure/parser.ts and returns the row. Provider API spend and model spend have separate allowances, checked
// separately; the model allowance never blocks a provider call.
import { z } from "zod";
import type { Adapter, ErrorClass, ScrapeSettings, ToolOutcome } from "../core/types.ts";
import { PROVIDER_DEFAULT_SETTINGS } from "../adapters/settings.ts";
import { gradeAnswer } from "../grade/index.ts";
import { MAX_ANSWER_TOKENS, ModelClient, type ModelTelemetry } from "../model/index.ts";
import type { Gate } from "../run/limits.ts";
import type { RunResult } from "../run/result.ts";
import type { Storage } from "../run/storage.ts";
import { ModelAllowanceError, ProviderBudgetError, runV3Agent, type Rejection, type Stop, type V3AgentResult } from "./agent.ts";
import { rowOf, settingsFromRow, type MatrixRow, type SettingsMatrix, type V3ProviderId } from "./matrix.ts";
import type { RecommendedConfig, V3Lane } from "./lanes.ts";
import { V3_LIMITS, V3_MODEL_ALLOWANCE_USD, V3_PROFILE } from "./profile.ts";
import { providerSession, publicUrl, type ProviderSession } from "./session.ts";
import { assertKeyMatches, parseV3Task, type LiveKey, type V3Task } from "./task.ts";

export const V3_CONTROLS = ["no-tool", "correct-page"] as const;
export type V3Control = (typeof V3_CONTROLS)[number];

/**
 * A provider under the v3 profile: a real one configured by its matrix row, the fake used in tests, or a control.
 * The correct-page control's adapter serves the window's opening reference render; the no-tool control is offered no
 * tool, so its adapter is never called.
 */
export type V3Provider =
  | { readonly kind: "real"; readonly id: V3ProviderId; readonly adapter: Adapter; readonly row: MatrixRow; readonly matrixSha256: string; readonly lane: V3Lane; readonly recommended: RecommendedConfig | null }
  | { readonly kind: "fake"; readonly adapter: Adapter }
  | { readonly kind: "control"; readonly control: V3Control; readonly adapter: Adapter };

/** Row ids for the controls: v2's ids, `none` (no tool) and `oracle` (the correct page). */
export const CONTROL_ROW_ID = { "no-tool": "none", "correct-page": "oracle" } as const satisfies Record<V3Control, RunResult["provider"]>;

/** The label a provider's rows and ledger events carry. */
export function providerLabel(p: V3Provider): RunResult["provider"] {
  switch (p.kind) {
    case "real":
      return p.id;
    case "fake":
      return "fake";
    case "control":
      return CONTROL_ROW_ID[p.control];
    default: {
      const _exhaustive: never = p;
      return _exhaustive;
    }
  }
}

export function realProvider({ matrix, id, adapter, recommended = null }: { matrix: SettingsMatrix; id: V3ProviderId; adapter: Adapter; recommended?: RecommendedConfig | null }): Extract<V3Provider, { kind: "real" }> {
  if (adapter.id !== id) throw new Error(`Adapter ${adapter.id} is not ${id}`);
  if (recommended && recommended.provider !== id) throw new Error(`recommended config for ${recommended.provider} given to ${id}`);
  return { kind: "real", id, adapter, row: rowOf(matrix, id), matrixSha256: matrix.sha256, lane: recommended ? "recommended" : "default", recommended };
}

/** A provider's lane: `default` for every fake and control. */
export const laneOf = (p: V3Provider): V3Lane => (p.kind === "real" ? p.lane : "default");

/** The id a provider's windows, order and report rows use: the provider id, with `@recommended` on that lane. */
export function subjectLabel(p: V3Provider): string {
  const id = providerLabel(p);
  return laneOf(p) === "recommended" ? `${id}@recommended` : id;
}

/** The per-call bound and the request settings a v3 call to this provider uses on its lane. */
export function callTerms(p: V3Provider): { readonly maxCallUsd: number; readonly settings: ScrapeSettings } {
  if (p.kind !== "real") return { maxCallUsd: 0, settings: PROVIDER_DEFAULT_SETTINGS };
  const settings = settingsFromRow(p.row);
  if (!p.recommended) return { maxCallUsd: p.row.maxCallUsd.usd, settings };
  return { maxCallUsd: p.recommended.maxCallUsd.usd, settings: { ...settings, extra: p.recommended.request } };
}

/**
 * The provider's cross-task API allowance (phase 2b backs it with the shared wallet ledger in wallet.ts, which other
 * campaigns reserve against too, so every method is asynchronous). `reserve` holds a call's upper bound before
 * dispatch; `settle` replaces it with the billed amount.
 */
export interface ProviderApiLedger {
  /** `reservation` names the call, so its settlement can be matched to it in the wallet. */
  reserve(usd: number, reservation?: string): Promise<boolean>;
  settle(args: { readonly reservedUsd: number; readonly billedUsd: number; readonly reservation?: string }): Promise<void>;
  /** Returns a reservation whose request was never sent, in full, whatever the wallet kind. */
  release(args: { readonly reservedUsd: number; readonly reservation?: string }): Promise<void>;
  /** Whether `usd` more would still fit, without reserving it: the check before a provider is dispatched a task. */
  canFund(usd: number): Promise<boolean>;
}

/** A ledger held in memory, for tests and the controls (which call no provider). */
export function memoryApiLedger({ capUsd, spentUsd = 0 }: { capUsd: number; spentUsd?: number }): ProviderApiLedger & { readonly spentUsd: () => number } {
  let spent = spentUsd;
  return {
    canFund: async (usd) => spent + usd <= capUsd + 1e-9,
    reserve: async (usd) => {
      if (spent + usd > capUsd + 1e-9) return false;
      spent += usd;
      return true;
    },
    settle: async ({ reservedUsd, billedUsd }) => {
      spent += billedUsd - reservedUsd;
    },
    release: async ({ reservedUsd }) => {
      spent -= reservedUsd;
    },
    spentUsd: () => spent,
  };
}

/** A rejected tool input as results.jsonl carries it: unparseable input withheld, a URL without its credentials. */
export const publicRejection = (_r: Rejection) => "[withheld; the input is in the private record]";

export type FirstCall = { readonly callId: string; readonly url: string; readonly privatePath: string; readonly responseHash: string };

export type V3Diagnostics = {
  readonly stop: Stop["kind"];
  readonly parse: V3AgentResult["parse"];
  /** The v2 parser's verdict on the same reply: reported, never graded. */
  readonly parsesStrictly: boolean;
  readonly turns: number;
  readonly providerCalls: number;
  readonly dispatchedCalls: number;
  readonly readMoreCalls: number;
  readonly pagesRead: number;
  readonly bytesRead: number;
  readonly hitReadLimit: boolean;
  readonly rejectedUrls: readonly Rejection[];
  readonly droppedToolCalls: number;
  readonly maxCallUsd: number;
  readonly apiAllowanceUsd: number;
  readonly modelAllowanceUsd: number;
  readonly settings: ScrapeSettings;
  readonly matrixSha256: string | null;
  /** The agent's first dispatched call: a replay of the window's raw call, or a physical call of its own. */
  readonly firstCall: FirstCall | null;
  /** v3 lane: `default` (the frozen settings matrix) or `recommended` (the provider's own documented config). */
  readonly lane: V3Lane;
  /** Which agent run this is, 1 to V3_AGENT_SEEDS. */
  readonly seed: number;
};

export type V3Row = RunResult & { readonly profile: typeof V3_PROFILE; readonly v3: V3Diagnostics };

const LIMIT_REASONS = {
  answered: null,
  "turns-exhausted": null,
  "provider-budget": "provider-budget-limit",
  "model-allowance": "model-allowance-limit",
  deadline: "task-time-limit",
  "model-error": null,
  "model-protocol": "model-protocol",
} as const satisfies Record<Stop["kind"], string | null>;

export async function runV3Attempt({
  task,
  key,
  provider,
  storage,
  ledger,
  client,
  model,
  signal,
  session,
  seed = 1,
  windowId = null,
}: {
  task: V3Task;
  key: LiveKey;
  provider: V3Provider;
  storage: Storage;
  ledger: ProviderApiLedger;
  /** The window's shared provider calls; without one the attempt gets its own (no replay). */
  session?: ProviderSession;
  seed?: number;
  windowId?: string | null;
  /** The machine label recorded on every row, as in v2. */
  client: string;
  model: { readonly baseUrl?: string; readonly token?: string; readonly gate?: Gate };
  signal?: AbortSignal;
}): Promise<V3Row> {
  // Validate at the boundary, before any write or dispatch: the derived model allowance holds only for tasks within
  // v3TaskSchema's bounds, whoever built the task object.
  parseV3Task(task);
  assertKeyMatches(task, key);
  const providerId = providerLabel(provider);
  const { maxCallUsd, settings } = callTerms(provider);
  const lane = laneOf(provider);
  const apiAllowanceUsd = V3_LIMITS.physicalCallsPerTask * maxCallUsd;
  const modelAllowanceUsd = V3_MODEL_ALLOWANCE_USD;
  const startedAt = new Date().toISOString();
  const start = performance.now();
  const deadline = AbortSignal.timeout(V3_LIMITS.taskDeadlineMs);
  const taskSignal = signal ? AbortSignal.any([deadline, signal]) : deadline;
  const base = {
    taskId: task.id,
    provider: providerId,
    lane: lane === "recommended" ? "tuned" : "default",
    mode: "agent",
    seed,
    client,
    startedAt,
    track: "scrape",
    family: task.family,
    site: task.site,
    cohort: provider.kind === "real" ? provider.adapter.cohort : provider.kind === "control" ? "control" : "fake",
  } as const;

  let apiSpent = 0;
  let modelSpent = 0;
  let toolCalls = 0;
  let toolMs = 0;
  const providerErrors: ErrorClass[] = [];
  let firstCall: FirstCall | null = null;
  // A failed ledger or private-body write is a harness failure, never a model or provider outcome: it is
  // remembered here and rethrown after the agent returns, as v2 does.
  let persistenceError: unknown = null;
  const persist = async <T>(work: () => Promise<T>): Promise<T> => {
    try {
      return await work();
    } catch (error) {
      persistenceError ??= error;
      throw error;
    }
  };
  const log = async (event: { readonly kind: string; readonly [key: string]: unknown }, billedUsd = 0) => {
    await persist(() => storage.jsonl("calls.jsonl", { ...base, profile: V3_PROFILE, ...event, billedUsd }));
    if (!event.kind.startsWith("provider")) modelSpent += billedUsd;
  };

  const calls = session ?? providerSession({ storage, adapter: provider.adapter, ledger, settings, maxCallUsd, base: { ...base, mode: "raw-and-agent" }, windowId, signal: taskSignal });
  const callProvider = async ({ url, signal: callSignal }: { url: string; signal: AbortSignal }): Promise<ToolOutcome> => {
    // Only API spend counts here: model spend can never stop a provider call. The session holds the window to its
    // physical-call allowance and reserves each physical call in the provider's ledger.
    let call: Awaited<ReturnType<ProviderSession["call"]>>;
    try {
      call = await calls.call({ url, signal: callSignal, caller: { kind: "agent", seed }, attemptStartedAt: startedAt });
    } catch (error) {
      // A budget refusal or an abort is an outcome the agent reports; anything else is a failed ledger or body write.
      if (!(error instanceof ProviderBudgetError) && !callSignal.aborted) persistenceError ??= error;
      throw error;
    }
    toolCalls++;
    // Only the run whose request made the physical call is charged for it; a replay costs nothing.
    if (call.charged) {
      toolMs += call.outcome.ms;
      apiSpent += call.outcome.billing.usd;
    }
    if (call.outcome.kind === "error") providerErrors.push(call.outcome.error);
    firstCall ??= { callId: call.callId, url: publicUrl(url), privatePath: call.privatePath, responseHash: call.responseHash };
    return call.outcome;
  };

  const telemetry: ModelTelemetry = async (event) => {
    switch (event.kind) {
      case "model-dispatch":
        if (modelSpent + event.estimatedUsd > modelAllowanceUsd + 1e-9) throw new ModelAllowanceError();
        await log({ ...event, billingUncertain: true }, event.estimatedUsd);
        return;
      case "model": {
        const stored = await persist(() => storage.privateBody({ request: event.request, response: event.response }));
        await log({ kind: "model", callId: event.callId, request: { model: event.call.model, temperature: 0, max_tokens: MAX_ANSWER_TOKENS }, status: "ok", ms: event.call.ms, billing: { usd: event.call.modelUsd, basis: "list-price-estimate" }, usage: event.call, errorClass: null, ...stored }, event.call.modelUsd - event.estimatedUsd);
        return;
      }
      case "model-error":
        // A 4xx answer was not billed; anything else keeps its reservation.
        await log({ ...event, errorClass: taskSignal.aborted ? "timeout" : "other" }, event.status !== null && event.status >= 400 && event.status < 500 ? -event.estimatedUsd : 0);
        return;
      case "model-transport-error":
        await log({ ...event, errorClass: "model-proxy-transport" });
        return;
      default: {
        const _exhaustive: never = event;
        return _exhaustive;
      }
    }
  };
  const modelClient = new ModelClient({ baseUrl: model.baseUrl, token: model.token, gate: model.gate, telemetry, retries: V3_LIMITS.modelRetries });

  const result = await runV3Agent({
    task,
    model: modelClient,
    callProvider,
    signal: taskSignal,
    // The model's original input stays private: no name-based redaction can catch every secret a URL may carry (an
    // OAuth code, a signed link), so public logs get only the reason, the turn and where the private record is.
    onRejection: async (rejection) => {
      const { privatePath } = await persist(() => storage.privateBody({ requested: rejection.requested }));
      await log({ kind: "provider-rejected", reason: rejection.reason, turn: rejection.turn, privatePath });
    },
    tools: provider.kind === "control" && provider.control === "no-tool" ? "none" : "scrape",
  });
  // A session of its own is this attempt's alone: its calls are logged and settled before the row is.
  if (!session) await calls.settled();
  if (persistenceError) throw persistenceError;
  const totalMs = performance.now() - start;
  const fields = gradeAnswer(key, result.answer);
  const overTime = totalMs > V3_LIMITS.taskDeadlineMs;
  const stop: Stop["kind"] = overTime && result.stop.kind === "answered" ? "deadline" : result.stop.kind;
  const errors: ErrorClass[] = [...providerErrors, ...(stop === "deadline" ? (["timeout"] as const) : []), ...(stop === "model-error" || stop === "model-protocol" ? (["other"] as const) : [])];
  return {
    ...base,
    profile: V3_PROFILE,
    success: stop === "answered" && result.parse === "answer" && fields.every((f) => f.pass),
    fields,
    toolCalls,
    toolMs,
    totalMs,
    apiUsd: Math.max(0, apiSpent),
    modelUsd: Math.max(0, modelSpent),
    errors,
    modelCalls: result.modelCalls,
    truncations: result.truncations,
    limitReason: LIMIT_REASONS[stop],
    applicability: "graded",
    v3: {
      stop,
      parse: result.parse,
      parsesStrictly: result.parsesStrictly,
      turns: result.turns,
      providerCalls: result.providerCalls,
      dispatchedCalls: result.dispatchedCalls,
      readMoreCalls: result.readMoreCalls,
      pagesRead: result.pagesRead,
      bytesRead: result.bytesRead,
      hitReadLimit: result.hitReadLimit,
      rejectedUrls: result.rejections.map((r) => ({ ...r, requested: publicRejection(r) })),
      droppedToolCalls: result.droppedToolCalls,
      maxCallUsd,
      apiAllowanceUsd,
      modelAllowanceUsd,
      settings,
      matrixSha256: provider.kind === "real" ? provider.matrixSha256 : null,
      firstCall,
      lane,
      seed,
    },
  };
}

/** Reads a v3 row back from results.jsonl: the v2 row fields plus the v3 diagnostics. */
export const v3RowSchema = z.object({ profile: z.literal(V3_PROFILE), taskId: z.string(), provider: z.string(), success: z.boolean(), v3: z.object({ stop: z.string(), parse: z.enum(["answer", "no-object", "several-objects"]), parsesStrictly: z.boolean() }).passthrough() }).passthrough();
