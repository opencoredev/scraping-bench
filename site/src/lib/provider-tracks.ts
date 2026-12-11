import { z } from "zod";
import extraction from "@/data/provider-tracks/extraction.json";
import extractionHard from "@/data/provider-tracks/extraction-hard.json";
import fidelity from "@/data/provider-tracks/fidelity.json";
import freshness from "@/data/provider-tracks/freshness.json";
import rendering from "@/data/provider-tracks/rendering.json";
import speed from "@/data/provider-tracks/speed.json";
import { providerName } from "@/lib/v3";

/**
 * The provider tracks: probes of the API itself, one call per fixture page, each response checked by script.
 * Copied unchanged from handoffs/new-tracks/<probe>/summary.json (HOME-1246; campaigns 20261130a, 20261202a and
 * 20261202b, v3-tracks 52e27fc and 4c162d2). Every figure the site prints is formatted from these files at the reports' own precision.
 */

const passCount = z.object({ pass: z.number().int(), total: z.number().int() });
const cacheCount = z.object({ fresh: z.number().int(), stale: z.number().int(), other: z.number().int(), pairs: z.number().int() });
const probeSchema = z.object({
  probe: z.enum(["speed", "rendering", "fidelity", "freshness", "extraction-hard", "extraction"]),
  campaign: z.string().regex(/^\d{8}[a-z]?$/),
  tasks: z.number().int(),
  eligible: z.number().int(),
  excludedWindows: z.number().int(),
  providers: z.array(
    z.object({
      provider: z.string(),
      status: z.literal("ranked"),
      calls: z.number().int(),
      ok: z.number().int(),
      pass: z.number().int(),
      passRate: z.number(),
      errors: z.record(z.string(), z.number().int()),
      p50Ms: z.number(),
      p95Ms: z.number(),
      usdPer1k: z.number(),
      costBasis: z.enum(["reported", "list-price", "reported+list-price"]),
      families: z.record(z.string(), passCount),
      freshness: z.object({ "provider-default": cacheCount, matrix: cacheCount }).optional(),
    }),
  ),
  leftOut: z.array(z.object({ provider: z.string(), reason: z.string() })),
});

export type Probe = z.infer<typeof probeSchema>;
type ProbeProvider = Probe["providers"][number];
export type ProbeRow = { id: string; label: string; sub: string; value: number; text: string; extra: string; detail: string };

/** In tab order. */
export const probes: readonly Probe[] = [speed, rendering, fidelity, freshness, extractionHard, extraction].map((p) => probeSchema.parse(p));

export const PROBE_LABELS: Record<Probe["probe"], string> = {
  speed: "Speed",
  rendering: "JS rendering",
  fidelity: "Output fidelity",
  freshness: "Freshness",
  "extraction-hard": "Extraction, hard pages",
  extraction: "Extraction, clean pages",
};

export const PROVIDER_TRACKS_ID = "provider-tracks";

const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)} s`;
const perThousand = (usd: number): string => `$${usd.toFixed(2)}`;
const percent = (rate: number): string => `${Math.round(rate * 100)}%`;
const basis = (p: ProbeProvider): string => ({ reported: "reported", "list-price": "list price", "reported+list-price": "reported + list price" })[p.costBasis];

/** The campaign's day: 20261130a ran on Nov 30. */
export const probeDay = (p: Probe): string =>
  new Date(`${p.campaign.slice(0, 4)}-${p.campaign.slice(4, 6)}-${p.campaign.slice(6, 8)}T00:00:00Z`).toLocaleDateString("en-US", { day: "numeric", month: "short", timeZone: "UTC" });

const families = (p: ProbeProvider, keep: (f: { pass: number; total: number }) => boolean): string =>
  Object.entries(p.families)
    .filter(([, f]) => keep(f))
    .map(([name, f]) => `${name} ${f.pass}/${f.total}`)
    .join(" · ");
const allFamilies = (p: ProbeProvider): string => families(p, () => true);

/** The shorter of the page types it got and the ones it missed. */
const pageTypes = (p: ProbeProvider): string => {
  const got = families(p, (f) => f.pass > 0);
  const missed = families(p, (f) => f.pass < f.total);
  if (!missed) return "every page type";
  if (!got) return "none";
  return missed.split(" · ").length < got.split(" · ").length ? `missed ${missed}` : got;
};

const sortBy = (rows: ProbeRow[], better: "higher" | "lower"): ProbeRow[] => rows.sort((a, b) => (better === "higher" ? b.value - a.value : a.value - b.value));
const row = (p: ProbeProvider, value: number, text: string, extra: string, detail: string): ProbeRow => ({ id: p.provider, label: providerName(p.provider), sub: "", value, text, extra, detail: `${providerName(p.provider)}: ${detail}` });

/** A probe's charts, each figure from its summary. */
export function probeCharts(probe: Probe) {
  const ps = probe.providers;
  return {
    pass: sortBy(
      ps.map((p) => row(p, p.passRate, percent(p.passRate), pageTypes(p), `${p.pass} of ${p.calls} pages right. ${allFamilies(p)}`)),
      "higher",
    ),
    p50: sortBy(ps.map((p) => row(p, p.p50Ms, seconds(p.p50Ms), `p95 ${seconds(p.p95Ms)}`, `median call ${seconds(p.p50Ms)}, p95 ${seconds(p.p95Ms)}`)), "lower"),
    p95: sortBy(ps.map((p) => row(p, p.p95Ms, seconds(p.p95Ms), `p50 ${seconds(p.p50Ms)}`, `p95 call ${seconds(p.p95Ms)}, median ${seconds(p.p50Ms)}`)), "lower"),
    price: sortBy(ps.map((p) => row(p, p.usdPer1k, perThousand(p.usdPer1k), basis(p), `${perThousand(p.usdPer1k)} per 1,000 pages, ${basis(p)}`)), "lower"),
    defaultCache: sortBy(
      ps.flatMap((p) =>
        p.freshness
          ? [row(p, p.freshness["provider-default"].fresh / p.freshness["provider-default"].pairs, `${p.freshness["provider-default"].fresh}/${p.freshness["provider-default"].pairs}`, `cache off ${p.freshness.matrix.fresh}/${p.freshness.matrix.pairs}`, `default cache returned the new revision ${p.freshness["provider-default"].fresh} of ${p.freshness["provider-default"].pairs} times, cache off ${p.freshness.matrix.fresh} of ${p.freshness.matrix.pairs}`)]
          : [],
      ),
      "higher",
    ),
    errors: ps.flatMap((p) => Object.entries(p.errors).map(([kind, n]) => `${providerName(p.provider)}: ${n} of ${p.calls} calls failed (${kind}), counted as ${n === 1 ? "a miss" : "misses"}`)),
    leftOut: probe.leftOut.map((l) => `${providerName(l.provider)}, because ${l.reason}`),
  };
}

/** Every ranked provider scored the same: a ceiling, not a ranking. */
export const isCeiling = (probe: Probe): boolean => probe.providers.every((p) => p.passRate === probe.providers[0]?.passRate);
