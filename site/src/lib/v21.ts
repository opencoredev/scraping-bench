import { z } from "zod";
import raw from "@/data/v21-live.json";

/**
 * The v2.1 live campaign (SCB-16), as written by `npm run v21:live -- report` in the repo root and copied by
 * `node scripts/v21-site-data.mjs`. Separate from results.json: these tasks never enter the v2 scoreboard.
 */

const interval = z.tuple([z.number(), z.number()]);
const ranked = z.object({ provider: z.string(), position: z.number(), pass: z.number(), n: z.number(), rate: z.number(), ci: interval, tiedWithLeader: z.boolean() });
const cell = z.object({ provider: z.string(), lane: z.enum(["default", "tuned"]), evaluation: z.string(), complete: z.boolean(), missing: z.number(), lenientPass: z.number(), statusReported: z.object({ reported: z.number(), matched: z.number() }), n: z.number(), pass: z.number(), rate: z.number(), ci: interval, verdicts: z.record(z.string(), z.number()) });
const trackKind = z.enum(["hardened", "rendered-field", "api-fetch", "markdown-structure", "drift"]);

export const v21Schema = z.object({
  formatVersion: z.literal(1),
  campaignId: z.string(),
  generatedAt: z.string(),
  window: z.object({ firstCall: z.string(), lastCall: z.string() }),
  inputs: z.object({ manifestSha256: z.string(), reportSha256: z.string(), model: z.string(), timeoutMs: z.number(), capUsd: z.object({ providers: z.number(), model: z.number(), total: z.number() }), env: z.object({ WEB_BENCH_JINA_TOKEN_BUDGET: z.string() }) }),
  coverage: z.object({ kind: z.literal("expected"), expectedUnits: z.number(), submittedUnits: z.number(), missingUnits: z.number() }),
  excluded: z.number(),
  statusUnverified: z.number(),
  spend: z.object({
    providersSettledUsd: z.number(), providersUnresolvedUsd: z.number(), providerUncertainCalls: z.number(),
    modelUsd: z.number(), modelUnresolvedUsd: z.number(), modelAttempts: z.number(), modelFailedAttempts: z.number(), modelRepeatedUnits: z.number(), truncatedEvidence: z.number(),
    unresolvedUnits: z.array(z.string()), modelBasis: z.string(),
  }),
  corrections: z.array(z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("drop-assertion"), taskId: z.string(), text: z.string(), foundAt: z.string(), reason: z.string(), short: z.string() }),
    z.object({ kind: z.literal("grader-fix"), code: z.string(), commit: z.string(), foundAt: z.string(), reason: z.string(), short: z.string(), changes: z.array(z.object({ track: z.string(), provider: z.string(), lane: z.enum(["default", "tuned"]), evaluation: z.string(), before: z.number(), after: z.number(), n: z.number() })) }),
  ])),
  declaredNotRun: z.array(z.object({ provider: z.string(), lane: z.enum(["default", "tuned"]), taskIds: z.array(z.string()), reason: z.string() })),
  providers: z.array(z.discriminatedUnion("status", [
    z.object({ id: z.string(), name: z.string(), status: z.literal("not-run"), reason: z.string() }),
    z.object({
      id: z.string(), name: z.string(), status: z.literal("run"), tuned: z.unknown(),
      calls: z.number(), ok: z.number(), errors: z.record(z.string(), z.number()), skipped: z.number(),
      billedUsd: z.number(), uncertainCalls: z.number(),
      wallet: z.union([z.object({ kind: z.literal("none"), note: z.string() }), z.object({ kind: z.enum(["credits", "requests"]), unit: z.string(), start: z.number(), floor: z.number(), used: z.number() })]),
      latencyMs: z.object({ n: z.number(), p50: z.number().nullable(), p90: z.number().nullable(), denominator: z.string() }),
      ttfbMs: z.object({ n: z.number(), of: z.number(), p50: z.number().nullable(), definition: z.string() }),
      executionPath: z.record(z.string(), z.number()),
    }),
  ])),
  tracks: z.array(z.object({
    kind: trackKind, label: z.string(), success: z.string(), tasks: z.number(),
    cells: z.array(cell),
    views: z.array(z.object({ lane: z.enum(["default", "tuned"]), evaluation: z.string(), incomplete: z.array(z.object({ provider: z.string(), pass: z.number(), n: z.number(), missing: z.number() })), ranked: z.array(ranked) })),
    paired: z.array(z.object({ provider: z.string(), evaluation: z.string(), recovered: z.number(), lost: z.number(), bothPass: z.number(), bothFail: z.number(), incomplete: z.number() })),
    frozenRule: z.array(z.object({ provider: z.string(), lane: z.enum(["default", "tuned"]), evaluation: z.string(), pass: z.number(), n: z.number() })),
    perTask: z.array(z.object({ taskId: z.string(), provider: z.string(), lane: z.enum(["default", "tuned"]), evaluation: z.string(), verdict: z.string(), success: z.boolean(), note: z.string() })),
  })),
  tasks: z.array(z.object({ id: z.string(), kind: trackKind, site: z.string(), url: z.string(), key: z.array(z.string()), retailer: z.string().nullable() })),
});
export type V21 = z.infer<typeof v21Schema>;
export type V21Track = V21["tracks"][number];
export type V21Provider = V21["providers"][number];

export const v21: V21 = v21Schema.parse(raw);

export const V21_PATH = "/v21";
export const V21_RESULTS_DIR = `results/${v21.campaignId}`;

/** "raw" or "agent:<model>" as a column heading. */
export const evaluationLabel = (e: string): string => (e === "raw" ? "Raw response" : `Agent (${e.replace(/^agent:/, "").replace("claude-haiku-5-5", "Haiku 5.5")})`);
export const laneLabel = (l: "default" | "tuned"): string => (l === "default" ? "Default settings" : "Tuned settings");

const name = new Map(v21.providers.map((p) => [p.id, p.name]));
export const providerName = (id: string): string => name.get(id) ?? id;
export const pct = (x: number): string => `${Math.round(x * 100)}%`;
export const ciText = (ci: readonly [number, number]): string => `${Math.round(ci[0] * 100)}–${Math.round(ci[1] * 100)}%`;
export const msText = (ms: number | null): string => (ms === null ? "–" : ms >= 10_000 ? `${(ms / 1000).toFixed(0)} s` : `${(ms / 1000).toFixed(1)} s`);
export const usdText = (usd: number): string => (usd === 0 ? "$0" : usd < 0.01 ? `$${usd.toFixed(4)}` : `$${usd.toFixed(2)}`);
export const dayText = (iso: string): string => new Date(iso).toLocaleDateString("en-US", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
export const timeText = (iso: string): string => new Date(iso).toISOString().slice(11, 16);

/** Verdict vocabulary, shared by the matrix legend and the cells. */
export const VERDICTS: Readonly<Record<string, { readonly label: string; readonly glyph: string; readonly tone: "pass" | "block" | "fail" | "error" | "none" }>> = {
  pass: { label: "Content retrieved", glyph: "●", tone: "pass" },
  drift: { label: "Newer release, correct at fetch time", glyph: "●", tone: "pass" },
  "ambiguous-block": { label: "Content plus a challenge marker", glyph: "◆", tone: "block" },
  blocked: { label: "Blocked or challenge page", glyph: "■", tone: "block" },
  "soft-block": { label: "Redirected away from the page", glyph: "▲", tone: "block" },
  fail: { label: "Page returned, checks failed", glyph: "○", tone: "fail" },
  mangled: { label: "JSON damaged by Markdown conversion", glyph: "○", tone: "fail" },
  "not-json": { label: "Not JSON", glyph: "○", tone: "fail" },
  malformed: { label: "Malformed JSON", glyph: "○", tone: "fail" },
  stale: { label: "Older version", glyph: "○", tone: "fail" },
  wrong: { label: "Wrong version", glyph: "○", tone: "fail" },
  missing: { label: "No answer", glyph: "○", tone: "fail" },
  unavailable: { label: "Live key unavailable", glyph: "?", tone: "none" },
  "provider-error": { label: "Provider error or timeout", glyph: "×", tone: "error" },
  "not run": { label: "Not run", glyph: "–", tone: "none" },
};
export const verdictOf = (v: string) => VERDICTS[v] ?? { label: v, glyph: "?", tone: "none" as const };
