// One provider's calls inside one task window, shared by the harness's raw call and every agent run (seed) on that
// task. The raw call is made by the harness, with no model, on the task's page URL; each agent run's scrape of a URL
// the window already fetched replays that response instead of calling again, so the agent runs measure the model's
// variance on the same provider output and the window never makes more than V3_LIMITS.physicalCallsPerTask physical
// calls, however many runs read it. Every physical call is reserved in the provider's ledger before dispatch and
// logged to calls.jsonl, as before.
import { randomUUID } from "node:crypto";
import type { Adapter, ScrapeSettings, ToolOutcome } from "../core/types.ts";
import { billingUncertain } from "../adapters/http.ts";
import { invoke } from "../agent/tools.ts";
import type { Storage } from "../run/storage.ts";
import { ProviderBudgetError } from "./agent.ts";
import type { ProviderApiLedger } from "./attempt.ts";
import { normalizeForAllowlist } from "./allowlist.ts";
import { V3_LIMITS, V3_PROFILE } from "./profile.ts";

/** Who asked for a call: the harness's raw call or one agent run. */
export type Caller = { readonly kind: "raw" } | { readonly kind: "agent"; readonly seed: number };
const callerLabel = (c: Caller) => (c.kind === "raw" ? "raw" : `agent:${c.seed}`);

/**
 * A billing or quota refusal, as the adapter's HTTP layer classified it from the provider's own API response (HTTP 402,
 * or a 403 or 429 whose body names credits, quota or payment). A target page's status relayed by the provider is
 * never one.
 */
export function isBillingRefusal(outcome: ToolOutcome): boolean {
  return outcome.kind === "error" && outcome.billingRefusal === true;
}

/**
 * Whether a calls.jsonl provider record is a billing or quota refusal, as the session classified it. Records written
 * before that classification existed carry no `billingRefusal`; for them a 402 status is the only evidence there is.
 */
export const refusalRecord = (c: { readonly kind: string; readonly status?: unknown; readonly billingRefusal?: boolean }) =>
  c.kind === "provider-refusal" || (c.kind === "provider" && (c.billingRefusal ?? c.status === 402));

/** Providers stopped for a billing or quota refusal in this run, with the reason; shared by every window. */
export type StopRegistry = { readonly reason: (provider: string) => string | null; readonly stop: (provider: string, reason: string) => void };
export function stopRegistry(initial: Iterable<readonly [string, string]> = []): StopRegistry {
  const stops = new Map<string, string>(initial);
  return {
    reason: (provider) => stops.get(provider) ?? null,
    stop: (provider, reason) => {
      if (!stops.has(provider)) stops.set(provider, reason);
    },
  };
}

/** A URL a provider is never sent: not absolute http(s), or carrying a username or password. */
export class UnsafeUrlError extends Error {
  constructor() {
    super("refused to send a provider a URL that isn't plain http(s) or that carries credentials");
  }
}

const SECRET_PARAM = /key|token|secret|pass(word)?|auth|sig(nature)?|credential|session/i;
/** A URL as public logs carry it: userinfo and fragment dropped, credential-like query values replaced. */
export function publicUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    // Fails closed: input that doesn't parse as a URL is never copied into a public file.
    return "[unparseable URL withheld]";
  }
  url.username = "";
  url.password = "";
  url.hash = "";
  for (const name of [...new Set(url.searchParams.keys())]) if (SECRET_PARAM.test(name)) url.searchParams.set(name, "[REDACTED]");
  return url.href;
}

export type SessionCall = { readonly callId: string; readonly url: string; readonly outcome: ToolOutcome; readonly privatePath: string; readonly responseHash: string; readonly billingRefusal: boolean };
/** A call as one caller received it: `charged` when this caller's request made the physical call, false for a replay. */
export type SessionResult = SessionCall & { readonly charged: boolean };

export type ProviderSession = {
  /** A scrape of `url`: the window's earlier response for the same normalized URL, or a new physical call. */
  readonly call: (args: { readonly url: string; readonly signal: AbortSignal; readonly caller: Caller; readonly attemptStartedAt: string }) => Promise<SessionResult>;
  /** Physical calls finished so far, in order. */
  readonly physical: () => readonly SessionCall[];
  /** Resolves once every physical call started so far has been logged and settled. */
  readonly settled: () => Promise<void>;
  readonly maxCallUsd: number;
};

/** Waits for `work`, or rejects as soon as this caller's own signal aborts; the shared work carries on. */
function until<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    work.then(
      (v) => {
        signal.removeEventListener("abort", abort);
        resolve(v);
      },
      (e) => {
        signal.removeEventListener("abort", abort);
        reject(e);
      },
    );
  });
}

export function providerSession({
  storage,
  adapter,
  ledger,
  settings,
  maxCallUsd,
  base,
  windowId,
  provider = String(base.provider),
  stopped = stopRegistry(),
  signal,
  callDeadlineMs = V3_LIMITS.taskDeadlineMs,
}: {
  storage: Storage;
  adapter: Adapter;
  ledger: ProviderApiLedger;
  settings: ScrapeSettings;
  maxCallUsd: number;
  /** Row fields every call record carries (task, provider, lane, client, ...). */
  base: Readonly<Record<string, unknown>>;
  windowId: string | null;
  /** The id the run's stop registry knows the provider by. */
  provider?: string;
  /** The run's billing stops: checked before every dispatch and written the moment a refusal is seen. */
  stopped?: StopRegistry;
  /** The window's own cancellation (operator stop); a caller's signal only ends that caller's wait. */
  signal?: AbortSignal;
  /** Every physical call's own deadline, the same whichever caller asked for it. */
  callDeadlineMs?: number;
}): ProviderSession {
  const cache = new Map<string, Promise<SessionCall>>();
  const physical: SessionCall[] = [];
  const inflight = new Set<Promise<unknown>>();
  const failures: unknown[] = [];
  let claimed = 0;
  const log = (event: Readonly<Record<string, unknown>>, billedUsd: number) => storage.jsonl("calls.jsonl", { ...base, profile: V3_PROFILE, windowId, ...event, billedUsd });
  const halted = () => stopped.reason(provider) !== null || signal?.aborted === true;

  // Runs with a physical slot already claimed; gives the slot back, and the reservation, if nothing was sent.
  const dispatch = async (key: string, { url, caller, attemptStartedAt }: { url: string; caller: Caller; attemptStartedAt: string }): Promise<SessionCall> => {
    const callId = randomUUID();
    if (!(await ledger.reserve(maxCallUsd, callId))) {
      claimed--;
      throw new ProviderBudgetError();
    }
    const unsent = async (logged: boolean) => {
      claimed--;
      await ledger.release({ reservedUsd: maxCallUsd, reservation: callId });
      if (logged) await log({ kind: "provider-unsent", callId, by: callerLabel(caller), startedAt: attemptStartedAt, request: { url: publicUrl(url) }, reason: stopped.reason(provider) ?? "window stopped" }, -maxCallUsd);
      throw new ProviderBudgetError();
    };
    // Stopped or cancelled while the reservation was being made: nothing is sent.
    if (halted()) return unsent(false);
    const by = callerLabel(caller);
    const request = { url: publicUrl(url) };
    let sent = false;
    let settled = false;
    try {
      try {
        await log({ kind: "provider-dispatch", callId, by, startedAt: attemptStartedAt, request, status: "pending", billing: { usd: maxCallUsd, basis: "list-price-estimate", uncertain: true } }, maxCallUsd);
      } catch (error) {
        // Nothing was sent: the reservation goes back before the write failure is raised.
        claimed--;
        await ledger.release({ reservedUsd: maxCallUsd, reservation: callId });
        throw error;
      }
      // The last check, right before the request: a stop seen during the log write still sends nothing.
      if (halted()) return await unsent(true);
      sent = true;
      const refused: { status: number | null; journal: Promise<void> | null } = { status: null, journal: null };
      // A refusal is journaled to calls.jsonl the moment it is seen, ahead of every later write, so a resume and the
      // report find it even when the call's own record never gets written.
      const onBillingRefusal = (status: number) => {
        if (refused.status !== null) return;
        refused.status = status;
        stopped.stop(provider, `stopped: billing or quota refusal (HTTP ${status}) at ${attemptStartedAt}`);
        refused.journal = log({ kind: "provider-refusal", callId, by, startedAt: attemptStartedAt, request, providerStatus: status, billingRefusal: true }, 0);
        // Awaited after the call returns; until then a failed write must not surface as an unhandled rejection.
        refused.journal.catch(() => undefined);
      };
      const physicalSignal = signal ? AbortSignal.any([signal, AbortSignal.timeout(callDeadlineMs)]) : AbortSignal.timeout(callDeadlineMs);
      const outcome = await invoke(adapter, "scrape", { url }, { lane: "default", timeoutMs: callDeadlineMs, signal: physicalSignal, scrapeSettings: settings, reportUnfollowedRedirects: true, onBillingRefusal }, maxCallUsd);
      // The adapter's HTTP layer reported any refusal as it happened; the outcome's own flag covers the rest.
      const billingRefusal = isBillingRefusal(outcome) || refused.status !== null;
      const providerStatus = outcome.kind === "error" && typeof outcome.providerStatus === "number" ? outcome.providerStatus : refused.status;
      if (billingRefusal) onBillingRefusal(providerStatus ?? 402);
      if (refused.journal) await refused.journal;
      const stored = await storage.privateBody(outcome);
      await log({ kind: "provider", callId, by, startedAt: attemptStartedAt, request, status: outcome.kind === "ok" ? "ok" : outcome.status, providerStatus, ms: outcome.ms, billing: outcome.billing, errorClass: outcome.kind === "error" ? outcome.error : null, billingRefusal, ...stored, billingUncertain: billingUncertain(outcome.billing) || (outcome.kind === "error" && outcome.status === null) }, outcome.billing.usd - maxCallUsd);
      settled = true;
      await ledger.settle({ reservedUsd: maxCallUsd, billedUsd: outcome.billing.usd, reservation: callId });
      const call: SessionCall = { callId, url, outcome, ...stored, billingRefusal };
      physical.push(call);
      // A response cut short by the window's own cancellation is not kept for replay.
      if (signal?.aborted) cache.delete(key);
      return call;
    } finally {
      // A sent call that was interrupted keeps its full reservation in the provider ledger, as in v2.
      if (sent && !settled) await ledger.settle({ reservedUsd: maxCallUsd, billedUsd: maxCallUsd, reservation: callId });
    }
  };

  return {
    maxCallUsd,
    physical: () => physical,
    settled: async () => {
      while (inflight.size) await Promise.allSettled([...inflight]);
      // A dispatch, log or settlement failure is a harness failure even when its caller had stopped waiting.
      if (failures.length) throw failures[0];
    },
    call: async (args) => {
      // The same boundary for raw and agent URLs: a URL the allowlist would refuse never reaches a provider.
      const key = normalizeForAllowlist(args.url);
      if (key === null) throw new UnsafeUrlError();
      const earlier = cache.get(key);
      if (earlier) {
        const call = await until(earlier, args.signal);
        await log({ kind: "replay", callId: call.callId, by: callerLabel(args.caller), startedAt: args.attemptStartedAt, request: { url: publicUrl(args.url) }, status: call.outcome.kind === "ok" ? "ok" : call.outcome.status }, 0);
        return { ...call, charged: false };
      }
      args.signal.throwIfAborted();
      // The slot is claimed before any await, so concurrent callers can never pass the cap together.
      if (halted() || claimed >= V3_LIMITS.physicalCallsPerTask) throw new ProviderBudgetError();
      claimed++;
      const pending = dispatch(key, args);
      cache.set(key, pending);
      const tracked = pending.then(
        () => undefined,
        (error: unknown) => {
          // A call that never produced a response (budget refusal, write failure) is not cached for later runs.
          if (cache.get(key) === pending) cache.delete(key);
          if (!(error instanceof ProviderBudgetError)) failures.push(error);
        },
      );
      inflight.add(tracked);
      void tracked.finally(() => inflight.delete(tracked));
      return { ...(await until(pending, args.signal)), charged: true };
    },
  };
}
