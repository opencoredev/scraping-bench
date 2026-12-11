import { z } from "zod";
import crawl from "@/data/v3-tracks/crawl.json";
import documents from "@/data/v3-tracks/documents.json";
import map from "@/data/v3-tracks/map.json";
import mapRerun from "@/data/v3-tracks/map-contextdev-rerun.json";
import search from "@/data/v3-tracks/search.json";
import { listText } from "@/lib/catalog";
import { pct, providerName } from "@/lib/v3";

/**
 * v3's search, documents, map and crawl tracks: the report summaries of campaign 20261128d, copied unchanged from
 * results/wb-v3t-<track>-20261128d-core/report/summary.json on the v3-tracks branch. Ranked providers are compared on
 * the tasks every one of them ran; a provider that was stopped is listed with the reason the run recorded. Context.dev
 * was rerun alone on Map (campaign 20261128e, results/wb-v3t-map-20261128e-core, v3-tracks d9f1f7a) on the same frozen
 * tasks; its rerun row replaces the stopped one and is marked †.
 */

const rate = z.object({ successes: z.number().int(), rate: z.number().nullable() });
const providerRow = z.object({
  provider: z.string(),
  status: z.enum(["ranked", "not ranked"]),
  note: z.string().nullable(),
  tasks: z.number().int(),
  raw: rate,
  rawShared: rate.extend({ tasks: z.number().int() }).nullable(),
  agentShared: z.number().nullable(),
  latencyMs: z.object({ p50: z.number().nullable(), p95: z.number().nullable() }),
  errorRate: z.number().nullable(),
  calls: z.number().int(),
  usdPerSolvedRawTask: z.number().nullable(),
});
const trackSchema = z.object({
  profile: z.literal("v3-tracks"),
  track: z.string().regex(/^[a-z][a-z0-9-]*$/),
  campaign: z.string().regex(/^\d{8}[a-z]?$/),
  runId: z.string(),
  frozenTasks: z.number().int(),
  eligibleTasks: z.number().int(),
  scoredTasks: z.number().int(),
  sharedTasks: z.number().int(),
  agentSharedRuns: z.number().int(),
  controls: z.object({ noTool: z.number(), correctPage: z.number(), dropped: z.number().int() }),
  providers: z.array(providerRow),
  leftOut: z.array(z.object({ provider: z.string(), reason: z.string() })),
});

type TrackSummary = z.infer<typeof trackSchema>;
type TrackProvider = TrackSummary["providers"][number];
/** A provider's row taken from a later rerun on the same frozen tasks. */
type Rerun = { campaign: string; runId: string };
export type V3Track = TrackSummary & { reruns: ReadonlyMap<string, Rerun> };

/** Replaces each provider stopped in `base` with its ranked row from `rerun`, a run of the same track on the same tasks. */
function withRerun(base: TrackSummary, rerun: TrackSummary): V3Track {
  if (rerun.track !== base.track || rerun.frozenTasks !== base.frozenTasks || rerun.sharedTasks !== base.sharedTasks) throw new Error(`${rerun.runId} doesn't rerun ${base.runId}'s tasks`);
  const reruns = new Map<string, Rerun>();
  const providers = base.providers.map((p) => {
    const again = rerun.providers.find((r) => r.provider === p.provider && r.status === "ranked");
    if (p.status === "ranked" || !again) return p;
    reruns.set(p.provider, { campaign: rerun.campaign, runId: rerun.runId });
    return again;
  });
  return { ...base, providers, reruns };
}

/**
 * Every track after Scrape, in tab order. To add one, copy its report's summary.json to data/v3-tracks/<track>.json,
 * import it above and add a line here: the tabs, short answer and how-to-pick cards all follow this list.
 */
export const v3Tracks: readonly V3Track[] = [
  { ...trackSchema.parse(search), reruns: new Map() },
  { ...trackSchema.parse(documents), reruns: new Map() },
  withRerun(trackSchema.parse(map), trackSchema.parse(mapRerun)),
  { ...trackSchema.parse(crawl), reruns: new Map() },
];

/** A provider's name on a track, marked † when its row comes from a rerun. */
export const trackName = (t: V3Track, provider: string): string => `${providerName(provider)}${t.reruns.has(provider) ? "†" : ""}`;

/** The rerun footnotes, one per rerun provider. */
export const rerunNotes = (t: V3Track): string[] =>
  [...t.reruns.entries()].map(([provider, r]) => `† ${providerName(provider)}'s row comes from its rerun alone in campaign ${r.campaign} (${r.runId}), on the same ${t.frozenTasks} frozen tasks.`);

/** The tab name: the track id capitalized, "anti-bot" as "Anti bot". */
export const trackLabel = (t: V3Track): string => t.track.charAt(0).toUpperCase() + t.track.slice(1).replace(/-/g, " ");

/** The campaign's day, from its id: 20261128d ran on November 28, 2026. */
const campaignDate = (t: V3Track): Date => new Date(`${t.campaign.slice(0, 4)}-${t.campaign.slice(4, 6)}-${t.campaign.slice(6, 8)}T00:00:00Z`);
export const campaignDay = (t: V3Track): string => campaignDate(t).toLocaleDateString("en-US", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
export const campaignShortDay = (t: V3Track): string => campaignDate(t).toLocaleDateString("en-US", { day: "numeric", month: "short", timeZone: "UTC" });

/** Tracks designed but not run yet, so they have no numbers. */
export const PLANNED_TRACKS = ["Structured extraction", "JS/SPA pages", "Anti-bot"] as const;

type Row = { id: string; label: string; sub: string; value: number; text: string; extra: string; detail: string };

/** At the reports' own precision: seconds to one decimal, cents to two. */
const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)} s`;
const cents = (usd: number): string => (usd === 0 ? "free" : `${(usd * 100).toFixed(2)}¢`);
type Ranked = TrackProvider & { rawShared: { successes: number; tasks: number; rate: number }; agentShared: number };

const isRanked = (p: TrackProvider): p is Ranked => p.status === "ranked" && p.rawShared !== null && p.rawShared.rate !== null && p.agentShared !== null;
const sortBy = (rows: Row[], better: "higher" | "lower"): Row[] => rows.sort((a, b) => (better === "higher" ? b.value - a.value : a.value - b.value));

/** The ranked providers by raw score on the shared tasks, best first. */
export const rankedProviders = (t: V3Track): Ranked[] => t.providers.filter(isRanked).sort((a, b) => b.rawShared.rate - a.rawShared.rate);

/** One track's charts, from the ranked providers only; each figure is the one the run's report prints. */
export function trackCharts(t: V3Track) {
  const ranked = rankedProviders(t);
  const name = (p: TrackProvider): string => trackName(t, p.provider);
  return {
    raw: sortBy(
      ranked.map((p) => ({ id: p.provider, label: name(p), sub: "", value: p.rawShared.rate, text: pct(p.rawShared.rate), extra: `${p.rawShared.successes}/${p.rawShared.tasks}`, detail: `${name(p)}: the response answered ${p.rawShared.successes} of ${p.rawShared.tasks} shared tasks` })),
      "higher",
    ),
    agent: sortBy(
      ranked.map((p) => ({ id: p.provider, label: name(p), sub: "", value: p.agentShared, text: pct(p.agentShared), extra: `${t.agentSharedRuns} runs`, detail: `${name(p)}: the agent answered ${pct(p.agentShared)} of ${t.agentSharedRuns} shared task and seed runs` })),
      "higher",
    ),
    time: sortBy(
      ranked.flatMap((p) => (p.latencyMs.p50 === null ? [] : [{ id: p.provider, label: name(p), sub: "", value: p.latencyMs.p50, text: seconds(p.latencyMs.p50), extra: "", detail: `${name(p)}: median raw call ${seconds(p.latencyMs.p50)}${p.latencyMs.p95 === null ? "" : `, p95 ${seconds(p.latencyMs.p95)}`}` }])),
      "lower",
    ),
    errors: sortBy(
      ranked.flatMap((p) => (p.errorRate === null ? [] : [{ id: p.provider, label: name(p), sub: "", value: p.errorRate, text: pct(p.errorRate), extra: "", detail: `${name(p)}: ${pct(p.errorRate)} of raw calls failed` }])),
      "lower",
    ),
    cost: sortBy(
      ranked.flatMap((p) => (p.usdPerSolvedRawTask === null ? [] : [{ id: p.provider, label: name(p), sub: "", value: p.usdPerSolvedRawTask, text: cents(p.usdPerSolvedRawTask), extra: "", detail: `${name(p)}: ${cents(p.usdPerSolvedRawTask)} of provider spend per solved raw task` }])),
      "lower",
    ),
    noCost: ranked.filter((p) => p.usdPerSolvedRawTask === null).map(name),
    notRanked: t.providers.filter((p) => !isRanked(p)).map((p) => `${name(p)}, ${p.note ?? "not ranked"}, after ${p.tasks} of ${t.sharedTasks} tasks`),
    leftOut: t.leftOut.map((l) => `${providerName(l.provider)} (${l.reason})`),
  };
}

/** The track in two sentences for the short answer: raw scores on the shared tasks, then the agent's, then who wasn't ranked. */
export function trackVerdict(t: V3Track): string {
  const ranked = rankedProviders(t);
  const byAgent = [...ranked].sort((a, b) => b.agentShared - a.agentShared);
  const raw = listText(ranked.map((p) => `${trackName(t, p.provider)} ${pct(p.rawShared.rate)}`));
  const agent = listText(byAgent.map((p) => `${trackName(t, p.provider)} ${pct(p.agentShared)}`));
  const stopped = t.providers.filter((p) => !isRanked(p)).map((p) => providerName(p.provider));
  return `Raw on the ${t.sharedTasks} shared tasks: ${raw}. With the agent: ${agent}.${stopped.length ? ` Not ranked: ${listText(stopped)}.` : ""}`;
}
