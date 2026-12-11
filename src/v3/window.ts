// One v3 task window (plan: Live keys). The window id is persisted before the first oracle fetch and a completion
// marker after the closing render. Inside: the opening oracle fetch, a JS reference render compared with the key by
// typed agreement, the label probes, each provider (or control) in seeded rotating order with oracle fetches before
// and after each attempt at most every interval, then the closing oracle fetch, reference render and probes.
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { ExpectedField, ToolOutcome } from "../core/types.ts";
import { gradeField } from "../grade/index.ts";
import { gradeRaw, rawApplicable, V3_RAW_RULES } from "../raw/index.ts";
import type { Gate } from "../run/limits.ts";
import type { Storage } from "../run/storage.ts";
import { ProviderBudgetError } from "./agent.ts";
import { callTerms, laneOf, providerLabel, runV3Attempt, subjectLabel, type ProviderApiLedger, type V3Control, type V3Provider, type V3Row } from "./attempt.ts";
import type { V3Lane } from "./lanes.ts";
import { providerSession, stopRegistry, type SessionCall, type StopRegistry } from "./session.ts";
import { taskFieldName, type FrozenTask } from "./freeze.ts";
import { toExpected } from "./grading.ts";
import type { KeyField, Label } from "./match.ts";
import { keySha256, keyValues, type Clock, type Oracle, type OracleFetch, type OraclePhase } from "./oracle.ts";
import { probe, referenceRender, storeRender, type PageAccess, type Reference } from "./pages.ts";
import { V3_LIMITS } from "./profile.ts";
import { seededOrder } from "./sources.ts";
import type { LiveKey } from "./task.ts";

/** One retry after 30 seconds for a failed or challenged reference render (plan: Live keys). */
export const RENDER_RETRY_MS = 30_000;

export type SubjectProvider = { readonly provider: Extract<V3Provider, { kind: "real" | "fake" }>; readonly ledger: ProviderApiLedger };
export type Subject = { readonly kind: "providers"; readonly providers: readonly SubjectProvider[] } | { readonly kind: "control"; readonly control: V3Control };
export type SubjectKey = "providers" | `control:${V3Control}`;
export const subjectKey = (s: Subject): SubjectKey => (s.kind === "providers" ? "providers" : `control:${s.control}`);

/** Window exclusions a closed window can carry. `window-interrupted` belongs to windows that never closed. */
export type ClosedExclusion = "unstable" | "page-lag" | "reference-unavailable" | "oracle-unavailable";
export type WindowStatus =
  | { readonly kind: "eligible" }
  | { readonly kind: "excluded"; readonly exclusion: ClosedExclusion }
  /** The opening fetch failed after its retry: nothing was dispatched, and the task is retried once at campaign end. */
  | { readonly kind: "oracle-deferred" };

export type FetchSummary = { readonly phase: OraclePhase; readonly kind: OracleFetch["kind"]; readonly keySha256: string | null };
export type ReferenceSummary = { readonly phase: "open" | "close"; readonly kind: Reference["kind"]; readonly tries: 1 | 2; readonly why: string | null; readonly renderSha256: string | null; readonly privatePath: string | null };
export type ProbeSummary = { readonly phase: "open" | "close"; readonly plain: string; readonly noJs: string; readonly label: Label | null };

/**
 * The plan's classification, in order: a failed opening fetch defers the task (or, on its retry, makes it
 * `oracle-unavailable`); a failed later fetch or a changed key is `unstable`; a reference render that never loaded
 * is `reference-unavailable`; both loaded and either disagreed is `page-lag`.
 */
export function classify({ fetches, references, retry }: { fetches: readonly FetchSummary[]; references: readonly Pick<ReferenceSummary, "kind">[]; retry: boolean }): WindowStatus {
  const [opening, ...rest] = fetches;
  if (!opening || opening.kind === "failed") return retry ? { kind: "excluded", exclusion: "oracle-unavailable" } : { kind: "oracle-deferred" };
  if (rest.some((f) => f.kind === "failed") || new Set(fetches.map((f) => f.keySha256)).size > 1) return { kind: "excluded", exclusion: "unstable" };
  if (references.length < 2 || references.some((r) => r.kind === "unavailable")) return { kind: "excluded", exclusion: "reference-unavailable" };
  if (references.some((r) => r.kind === "disagree")) return { kind: "excluded", exclusion: "page-lag" };
  return { kind: "eligible" };
}

/** Frozen labels never change: a probe that gives another label flags the window; an inconclusive probe never does. */
export const labelDrift = (frozen: Label, probes: readonly Pick<ProbeSummary, "label">[]) => probes.some((p) => p.label !== null && p.label !== frozen);

/** The graded form of a live key, under the task's field names. */
export function liveKey(frozen: FrozenTask, key: readonly KeyField[]): LiveKey {
  const fields = frozen.keyNames.map((name, i) => {
    const k = key.find((f) => f.name === name);
    if (!k) throw new Error(`${frozen.task.id}: key has no ${name}`);
    const spec = frozen.task.fields[i];
    const expected: ExpectedField = { ...toExpected(frozen.source, k), name: spec?.name ?? taskFieldName(name) };
    return expected;
  });
  const [a, b, c] = fields;
  if (!a || !b || !c) throw new Error("three fields expected");
  return [a, b, c];
}

/**
 * `stale-content`: an attempt that failed while both renders matched the oracle, with a failed field whose answer
 * is an older value of that field (seen at screening or earlier in the oracle history) and not the current one.
 */
export function isStale({ frozen, row, current, older }: { frozen: FrozenTask; row: Pick<V3Row, "success" | "fields">; current: readonly KeyField[]; older: readonly (readonly KeyField[])[] }): boolean {
  if (row.success) return false;
  const now = keyValues(current);
  const currentLive = liveKey(frozen, current);
  return older.some((o) => {
    const then = keyValues(o);
    const olderLive = liveKey(frozen, o);
    return frozen.keyNames.some((name, i) => {
      const verdict = row.fields.find((f) => f.name === currentLive[i]?.name);
      const before = olderLive[i];
      const nowValue = JSON.stringify(now.find((v) => v.name === name));
      const thenValue = JSON.stringify(then.find((v) => v.name === name));
      return verdict !== undefined && !verdict.pass && before !== undefined && nowValue !== thenValue && gradeField(before, verdict.got).pass;
    });
  });
}

/** Seeded rotating order: a fixed seeded base order, rotated by the task's position in the phase. */
export function rotatingOrder<T>(seed: string, items: readonly T[], id: (t: T) => string, index: number): T[] {
  const base = seededOrder(seed, items, id);
  if (base.length === 0) return [];
  const k = ((index % base.length) + base.length) % base.length;
  return [...base.slice(k), ...base.slice(0, k)];
}

const scrapedOutcome = z.object({ kind: z.literal("ok"), data: z.object({ track: z.literal("scrape"), markdown: z.string(), finalUrl: z.string().nullable() }) });
export type RawCheck = { readonly kind: "graded"; readonly applicability: "graded" | "n/a"; readonly fields: ReturnType<typeof gradeRaw>["fields"] } | { readonly kind: "no-response"; readonly reason: string };

/** Raw mode: the harness's own call graded against the live key with no model (src/raw's v3 rules). */
export function rawCheck(call: SessionCall | null, key: LiveKey): RawCheck {
  if (!call) return { kind: "no-response", reason: "no provider call was dispatched" };
  const outcome = scrapedOutcome.safeParse(call.outcome);
  if (!outcome.success) return { kind: "no-response", reason: call.outcome.kind === "error" ? `the call failed: ${call.outcome.error}${call.outcome.status === null ? "" : ` (HTTP ${call.outcome.status})`}` : "the call returned no scrape" };
  const graded = gradeRaw(key, outcome.data.data, V3_RAW_RULES);
  return { kind: "graded", applicability: graded.applicability, fields: graded.fields };
}

/** One raw-mode result: the harness's call to one provider on one lane in one window (raw.jsonl). */
export type RawRow = {
  readonly kind: "raw";
  readonly windowId: string;
  readonly taskId: string;
  readonly provider: string;
  readonly lane: V3Lane;
  readonly startedAt: string;
  readonly raw: RawCheck;
  /** Whether the window's live key can be established from raw page text at all, decided before the call. */
  readonly applicable: boolean;
  /** The physical call: its latency, HTTP status or "ok", error class and billed USD; null when none was made. */
  readonly call: { readonly ms: number; readonly status: number | "ok" | null; readonly errorClass: string | null; readonly billedUsd: number; readonly billingRefusal: boolean; readonly responseHash: string } | null;
};

/**
 * A provider is stopped for the rest of the run after a billing or quota refusal, on every lane, the moment the
 * session sees it. Seeded from the run's calls.jsonl on resume, so a resumed run never calls a stopped provider again.
 */
export { stopRegistry, type StopRegistry };

export type AttemptSummary = { readonly provider: string; readonly success: boolean; readonly staleContent: boolean; readonly lane?: V3Lane; readonly seed?: number };
export type WindowClose = {
  readonly kind: "window-close";
  readonly windowId: string;
  readonly taskId: string;
  readonly subject: SubjectKey;
  readonly at: string;
  readonly status: WindowStatus;
  readonly labelDrift: boolean;
  readonly keySha256: string | null;
  readonly oracle: { readonly fetched: number; readonly skipped: number; readonly failed: number; readonly distinctKeys: number; readonly fetches: readonly FetchSummary[] };
  readonly references: readonly ReferenceSummary[];
  readonly probes: readonly ProbeSummary[];
  readonly attempts: readonly AttemptSummary[];
  readonly notDispatched: readonly { readonly provider: string; readonly reason: string }[];
};
export type WindowOpen = { readonly kind: "window-open"; readonly windowId: string; readonly taskId: string; readonly subject: SubjectKey; readonly order: readonly string[]; readonly retryOf: string | null; readonly at: string };

export type WindowEnv = {
  readonly storage: Storage;
  readonly client: string;
  readonly model: { readonly baseUrl?: string; readonly token?: string; readonly gate?: Gate };
  readonly oracle: Oracle;
  readonly pages: PageAccess;
  readonly clock: Clock;
  readonly seed: string;
  readonly renderRetryMs?: number;
  /** Earlier oracle keys for a task in this campaign, for the stale-content tag. */
  readonly olderKeys?: (taskId: string) => readonly (readonly KeyField[])[];
  readonly signal?: AbortSignal;
  /** Agent runs per provider and lane on each task (controls run once). Defaults to 1. */
  readonly seeds?: number;
  /** Providers stopped by a billing or quota refusal earlier in the run. */
  readonly stopped?: StopRegistry;
};

const correctPageAdapter = (text: string, finalUrl: string): V3Provider => ({
  kind: "control",
  control: "correct-page",
  adapter: {
    id: "exa",
    displayName: "Correct-page control: the window's opening reference render",
    cohort: "content-api",
    apiVersion: "v3-correct-page",
    scrape: async (): Promise<ToolOutcome> => ({ kind: "ok", data: { track: "scrape", markdown: text, finalUrl }, ms: 0, billing: { usd: 0, basis: "reported", credits: null } }),
  },
});
const noToolProvider: V3Provider = {
  kind: "control",
  control: "no-tool",
  adapter: { id: "exa", displayName: "No-tool control", cohort: "content-api", apiVersion: "v3-no-tool", scrape: async () => { throw new Error("the no-tool control has no tool"); } },
};

export async function runWindow({ env, frozen, subject, index, retryOf }: { env: WindowEnv; frozen: FrozenTask; subject: Subject; index: number; retryOf: string | null }): Promise<{ readonly close: WindowClose; readonly rows: readonly (V3Row & { readonly windowId: string; readonly raw: RawCheck | null })[] }> {
  const { storage, oracle, pages, clock } = env;
  const windowId = randomUUID();
  const taskId = frozen.task.id;
  const source = frozen.source;
  const ordered: readonly (SubjectProvider | { readonly control: V3Control })[] =
    subject.kind === "providers" ? rotatingOrder(env.seed, subject.providers, (p) => subjectLabel(p.provider), index) : [{ control: subject.control }];
  const labelOf = (x: (typeof ordered)[number]) => ("control" in x ? x.control : subjectLabel(x.provider));
  const open: WindowOpen = { kind: "window-open", windowId, taskId, subject: subjectKey(subject), order: ordered.map(labelOf), retryOf, at: new Date().toISOString() };
  // Persisted before the first oracle fetch: a window that never writes its close marker is interrupted.
  await storage.jsonl("windows.jsonl", open);

  const fetches: FetchSummary[] = [];
  let skipped = 0;
  let lastFetch = -Infinity;
  const fetchKey = async (phase: OraclePhase) => {
    const f = await oracle.fetch({ source, entityId: frozen.entityId, keyNames: frozen.keyNames, context: { windowId, taskId, phase } });
    fetches.push({ phase, kind: f.kind, keySha256: f.kind === "ok" ? f.keySha256 : null });
    lastFetch = clock.now();
    return f;
  };
  const references: ReferenceSummary[] = [];
  const probes: ProbeSummary[] = [];
  const attempts: AttemptSummary[] = [];
  const notDispatched: { provider: string; reason: string }[] = [];
  const rows: (V3Row & { windowId: string; raw: RawCheck | null })[] = [];
  const stopped = env.stopped ?? stopRegistry();
  const seeds = env.seeds ?? 1;
  const retry = retryOf !== null;

  const finish = async (status: WindowStatus, keyFields: readonly KeyField[] | null) => {
    const older = [frozen.screeningKey, ...(env.olderKeys?.(taskId) ?? [])].filter((o) => keyFields === null || keySha256(o) !== keySha256(keyFields));
    const tagged = attempts.map((a, i) => {
      const row = rows[i];
      const stale = status.kind === "eligible" && keyFields !== null && row !== undefined && isStale({ frozen, row, current: keyFields, older });
      return { ...a, staleContent: stale };
    });
    const close: WindowClose = {
      kind: "window-close",
      windowId,
      taskId,
      subject: subjectKey(subject),
      at: new Date().toISOString(),
      status,
      labelDrift: labelDrift(frozen.label, probes),
      keySha256: keyFields ? keySha256(keyFields) : null,
      oracle: { fetched: fetches.length, skipped, failed: fetches.filter((f) => f.kind === "failed").length, distinctKeys: new Set(fetches.flatMap((f) => (f.keySha256 ? [f.keySha256] : []))).size, fetches },
      references,
      probes,
      attempts: tagged,
      notDispatched,
    };
    // The completion marker, written after the closing render and probes.
    await storage.jsonl("windows.jsonl", close);
    return { close, rows };
  };

  const opening = await fetchKey("open");
  if (opening.kind === "failed") {
    for (const x of ordered) notDispatched.push({ provider: labelOf(x), reason: "opening oracle fetch failed" });
    return finish(classify({ fetches, references, retry }), null);
  }
  const key = opening.key;
  const graded = liveKey(frozen, key);

  const look = async (phase: "open" | "close") => {
    const { reference, tries } = await referenceRender({ pages, url: frozen.task.pageUrl, key, retryMs: env.renderRetryMs ?? RENDER_RETRY_MS, sleep: clock.sleep });
    const stored = reference.kind === "unavailable" ? null : await storeRender(storage, { phase, mode: "js", render: reference.render, fields: reference.fields });
    references.push({ phase, kind: reference.kind, tries, why: reference.kind === "unavailable" ? reference.why : null, renderSha256: stored?.responseHash ?? null, privatePath: stored?.privatePath ?? null });
    const p = await probe({ pages, url: frozen.task.pageUrl, key });
    if (p.noJsRender.kind === "ok") await storeRender(storage, { phase, mode: "no-js", render: p.noJsRender, fields: [] });
    probes.push({ phase, plain: p.plain, noJs: p.noJs, label: p.label });
    return reference;
  };
  const openRef = await look("open");
  // Once the window's exclusion is certain, nothing more is dispatched; the closing steps still run.
  let settled: string | null = openRef.kind === "agree" ? null : `opening reference render ${openRef.kind}`;

  const maybeFetch = async (phase: "before" | "after") => {
    const since = clock.now() - lastFetch;
    if (since < oracle.intervalFor(source)) {
      skipped++;
      await oracle.skipped({ windowId, taskId, phase }, since);
      return;
    }
    const f = await fetchKey(phase);
    if (f.kind === "failed") settled ??= "a mid-window oracle fetch failed";
    else if (f.keySha256 !== opening.keySha256) settled ??= "the key changed inside the window";
  };

  for (const entry of ordered) {
    const label = labelOf(entry);
    if (env.signal?.aborted) throw new Error("stopped; the window stays open and is excluded as window-interrupted");
    if (settled === null) await maybeFetch("before");
    if (settled !== null) {
      notDispatched.push({ provider: label, reason: settled });
      continue;
    }
    if ("control" in entry) {
      if (entry.control === "correct-page" && openRef.kind !== "agree") throw new Error("unreachable: correct-page without an agreeing render");
      const provider = entry.control === "correct-page" && openRef.kind === "agree" ? correctPageAdapter(openRef.render.text, openRef.render.finalUrl) : noToolProvider;
      const ledger: ProviderApiLedger = { canFund: async () => true, reserve: async () => true, settle: async () => undefined, release: async () => undefined };
      const row = await runV3Attempt({ task: frozen.task, key: graded, provider, storage, ledger, client: env.client, model: env.model, signal: env.signal, windowId });
      const out = { ...row, windowId, raw: null };
      await storage.jsonl("results.jsonl", out);
      rows.push(out);
      attempts.push({ provider: label, success: row.success, staleContent: false });
    } else {
      const { provider, ledger } = entry;
      const id = providerLabel(provider);
      const lane = laneOf(provider);
      const stop = stopped.reason(id);
      if (stop !== null) {
        notDispatched.push({ provider: label, reason: stop });
        continue;
      }
      const { maxCallUsd, settings } = callTerms(provider);
      if (!(await ledger.canFund(V3_LIMITS.physicalCallsPerTask * maxCallUsd))) {
        notDispatched.push({ provider: label, reason: "not run: balance (the provider's ledger can't fund this task's worst case)" });
        continue;
      }
      const base = { taskId, provider: id, lane: lane === "recommended" ? "tuned" : "default", client: env.client, track: "scrape", family: frozen.task.family, site: frozen.task.site, cohort: provider.adapter.cohort };
      const session = providerSession({ storage, adapter: provider.adapter, ledger, settings, maxCallUsd, base: { ...base, mode: "raw" }, windowId, provider: id, stopped, signal: env.signal });
      // Raw mode: the harness calls the provider on the task's page URL itself, with no model, and grades the response.
      // The harness waits for the call's own outcome: the session's deadline, or the window's stop, which cuts the call
      // short and is recorded as such before the window is left open.
      const rawStartedAt = new Date().toISOString();
      let rawCall: SessionCall | null = null;
      try {
        rawCall = await session.call({ url: frozen.task.pageUrl, signal: new AbortController().signal, caller: { kind: "raw" }, attemptStartedAt: rawStartedAt });
      } catch (error) {
        if (!(error instanceof ProviderBudgetError)) throw error;
      }
      await session.settled();
      const raw = rawCheck(rawCall, graded);
      const rawRow: RawRow = { kind: "raw", windowId, taskId, provider: id, lane, startedAt: rawStartedAt, raw, applicable: rawApplicable(graded, "scrape"), call: rawCall ? { ms: rawCall.outcome.ms, status: rawCall.outcome.kind === "ok" ? "ok" : rawCall.outcome.status, errorClass: rawCall.outcome.kind === "error" ? rawCall.outcome.error : null, billedUsd: rawCall.outcome.billing.usd, billingRefusal: rawCall.billingRefusal, responseHash: rawCall.responseHash } : null };
      await storage.jsonl("raw.jsonl", rawRow);
      // The session wrote any billing refusal to the run's stop registry when it saw it.
      if (stopped.reason(id) !== null) {
        notDispatched.push({ provider: label, reason: rawCall?.billingRefusal ? "agent runs skipped: the raw call was refused for billing or quota" : `agent runs skipped: ${stopped.reason(id)}` });
      } else {
        // Agent mode: the seeds run side by side on the same session, so each reads the raw call's response.
        // Every seed and every physical call is drained before anything is rethrown, so no work outlives the window
        // (or the phase's lock); a call a seed stopped waiting for is still logged and settled first.
        const results = await Promise.allSettled(Array.from({ length: seeds }, (_, i) => runV3Attempt({ task: frozen.task, key: graded, provider, storage, ledger, client: env.client, model: env.model, signal: env.signal, session, seed: i + 1, windowId })));
        await session.settled();
        const failed = results.find((r) => r.status === "rejected");
        if (failed) throw failed.reason;
        const seeded = results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
        for (const row of seeded) {
          const out = { ...row, windowId, raw };
          await storage.jsonl("results.jsonl", out);
          rows.push(out);
          attempts.push({ provider: label, success: row.success, staleContent: false, lane, seed: row.v3.seed });
        }
      }
    }
    if (env.signal?.aborted) throw new Error("stopped; the window stays open and is excluded as window-interrupted");
    await maybeFetch("after");
  }

  const closing = await fetchKey("close");
  await look("close");
  const status = classify({ fetches, references, retry });
  return finish(status, closing.kind === "ok" && status.kind === "eligible" ? closing.key : key);
}
