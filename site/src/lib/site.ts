import type { Metadata } from "next";
import { listText } from "@/lib/catalog";
import { results, type Results } from "@/lib/results";
import { boardRows, dayText, pct, providerName, v3 } from "@/lib/v3";

/** Where the site lives and what it links out to. One place, so canonicals, sitemap and JSON-LD agree. */

export const SITE_URL = "https://www.scrapingbench.com";
export const SITE_NAME = "scrapingbench";
export const REPO = "https://github.com/opencoredev/scraping-bench";
export const RESULTS_JSON = `${REPO}/blob/main/site/src/data/results.json`;
export const V3_JSON = `${REPO}/blob/main/site/src/data/v3.json`;
export const RESULTS_JSON_RAW = "https://raw.githubusercontent.com/opencoredev/scraping-bench/main/site/src/data/results.json";
export const V3_JSON_RAW = "https://raw.githubusercontent.com/opencoredev/scraping-bench/main/site/src/data/v3.json";
export const AUTHOR = {
  name: "Leo",
  url: "https://leodev.cv",
  handle: "@leodev",
  sameAs: ["https://x.com/leodev", "https://github.com/leoisadev1"],
} as const;
/** The author as a schema.org Person, for JSON-LD. */
export const AUTHOR_PERSON = {
  "@type": "Person",
  name: AUTHOR.name,
  alternateName: AUTHOR.handle,
  url: AUTHOR.url,
  sameAs: [...AUTHOR.sameAs],
};
export const MODEL = "Claude Haiku 5.5";

export const NOT_TESTED = "Exa, Tavily, Bright Data and Perplexity";

/** Who wasn't tested, which differs between editions. Withheld providers are never named. */
export const notTestedText = (r: Results): string =>
  r.campaignVersion === 2 ? `Not tested in v2: ${NOT_TESTED}. Jina search left out: it has no hard cap on tokens per call.` : `Not tested: ${NOT_TESTED}.`;

/** The explainer for the cost metric. Here, not in lib/cost, so lib/faq can link to it without an import cycle. */
export const COST_PATH = "/cost-per-finished-task";

/** The explainer for which gaps clear chance. Here for the same reason as COST_PATH. */
export const NOISE_PATH = "/why-most-gaps-are-noise";

/**
 * Every page beyond the home page and /v3 is built from the v2 run (results.json), which used different tasks from v3.1.
 * Its figures carry one of these labels so none reads as current: the tag beside a figure or heading, the phrase in prose.
 */
const V2_MONTH = new Date(results.generatedAt).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
/** "v2, October 2026" */
export const V2_TAG = `v2, ${V2_MONTH}`;
/** "v2 (October 2026)", for "in v2 (October 2026)" in prose. */
export const V2_WHEN = `v2 (${V2_MONTH})`;

/** The latest scrape run, which leads the home page. */
export const V3_NAME = "v3.1";
export const V3_DAY = dayText(v3.run.firstWindowAt);
/** "v3.1 (November 25, 2026)", for prose. */
export const V3_WHEN = `${V3_NAME} (${V3_DAY})`;
/** Why a v2 figure can't sit beside a v3.1 one as if comparable. SCOPE-v2.md: docs content and registry facts. */
export const V2_DIFFERS = `Its tasks, mostly docs pages and registry facts, differ from ${V3_NAME}'s, so the two can't be compared.`;

const V3_ROWS = boardRows(v3);

/** A provider's v3.1 scrape result: its raw score at its best documented config, as on the home page's board. */
export type V3Scrape =
  | { kind: "ranked"; successes: number; tasks: number; rate: number | null; config: string }
  | { kind: "not-ranked"; reason: string }
  | { kind: "not-tested" }
  | { kind: "withheld" };

/** Providers whose terms forbid publishing results: never "not tested", never a number. Matches lib/results.ts. */
const V3_WITHHELD: readonly string[] = ["parallel"];

export function v3ScrapeOf(providerId: string): V3Scrape {
  if (V3_WITHHELD.includes(providerId)) return { kind: "withheld" };
  const row = V3_ROWS.find((r) => r.id === providerId);
  if (!row) return v3.providers.some((p) => p.id === providerId && p.status === "not-ranked") ? { kind: "not-ranked", reason: "its run hit a billing refusal" } : { kind: "not-tested" };
  if (!row.best) return { kind: "not-ranked", reason: "no complete run" };
  const { successes, tasks, rate } = row.best.raw;
  return { kind: "ranked", successes, tasks, rate, config: row.config };
}

const rankedText = (s: Extract<V3Scrape, { kind: "ranked" }>): string => `${pct(s.rate)} (${s.successes} of ${s.tasks} real pages), ${s.config}`;

/** A short cell or list form: "63% (default settings)", "not tested". */
export function v3ScrapeShort(providerId: string): string {
  const s = v3ScrapeOf(providerId);
  switch (s.kind) {
    case "ranked":
      return `${pct(s.rate)} (${s.config})`;
    case "not-ranked":
      return "not ranked";
    case "not-tested":
      return "not tested";
    case "withheld":
      return "withheld";
    default: {
      const _exhaustive: never = s;
      return _exhaustive;
    }
  }
}

/** One sentence: "v3.1 scrape (November 25, 2026): 63% (37 of 59 real pages), default settings." or "Not tested in v3.1." */
export function v3ScrapeText(providerId: string): string {
  const s = v3ScrapeOf(providerId);
  switch (s.kind) {
    case "ranked":
      return `${V3_NAME} scrape (${V3_DAY}): ${rankedText(s)}.`;
    case "not-ranked":
      return `${V3_NAME} scrape (${V3_DAY}): not ranked, because ${s.reason}.`;
    case "not-tested":
      return `Not tested in ${V3_NAME}.`;
    case "withheld":
      return `${V3_NAME} results withheld.`;
    default: {
      const _exhaustive: never = s;
      return _exhaustive;
    }
  }
}

/** Providers v3.1 ranked, best first: "Context.dev 100% (default settings), String 100% (with executeJS, waitUntil), …". */
export const V3_BOARD_TEXT = V3_ROWS.filter((r) => r.best !== null)
  .map((r) => `${providerName(r.id)} ${v3ScrapeShort(r.id)}`)
  .join(", ");
/** Providers v3.1 ranked, best first. */
export const V3_RANKED_IDS: readonly string[] = V3_ROWS.filter((r) => r.best !== null).map((r) => r.id);
/** The first `n` providers v3.1 ranked, for short copy such as meta descriptions: "Context.dev 100%, String 100%, Firecrawl 63%". */
export const v3BoardTop = (n: number): string =>
  V3_ROWS.flatMap((r) => (r.best ? [`${providerName(r.id)} ${pct(r.best.raw.rate)}`] : []))
    .slice(0, n)
    .join(", ");
/** "Spider, Scrapfly, … and Perplexity": the providers v3.1 did not run. */
export const V3_NOT_TESTED = listText(v3.providers.filter((p) => p.status === "not-run").map((p) => p.name));
/** The v3.1 scrape result in two sentences, for prose and meta copy that summarizes the latest results. */
export const V3_SUMMARY = `In ${V3_WHEN}, on ${v3.summary.fairness.rawTasks} real pages checked against each site's live API, the share of pages whose API response held every answer, at each provider's best documented config, was: ${V3_BOARD_TEXT}. Not tested in ${V3_NAME}: ${V3_NOT_TESTED}.`;

export const HOME_TITLE = "Scraping API benchmark for AI agents: scrape, search, map and crawl";

export type OgImage = "overview" | "scrape" | "search" | "map" | "crawl";

const trackAlt = (id: Exclude<OgImage, "overview">): string => {
  const track = results.tracks.find((t) => t.id === id);
  const label = id.charAt(0).toUpperCase() + id.slice(1);
  return `${label} results in ${V2_WHEN}: tasks done${track ? ` out of ${track.tasks}` : ""} per provider, with cost per finished task`;
};

const OG_ALT: Record<OgImage, string> = {
  overview: `Every provider's tasks done and cost per finished task on scrape, search, map and crawl in ${V2_WHEN}`,
  scrape: `Scrape results in ${V3_WHEN}: share of ${v3.summary.fairness.rawTasks} real pages whose API response held every answer, per provider at its best documented config`,
  search: trackAlt("search"),
  map: trackAlt("map"),
  crawl: trackAlt("crawl"),
};

/** Canonical, Open Graph and X card for one page. `path` starts with a slash; the home page passes "/". */
export function pageMetadata({ title, description, path, image = "overview", absoluteTitle = false }: { title: string; description: string; path: string; image?: OgImage; absoluteTitle?: boolean }): Metadata {
  const images = [{ url: `/og/${image}.png`, width: 2400, height: 1350, alt: OG_ALT[image] }];
  return {
    title: absoluteTitle ? { absolute: title } : title,
    description,
    alternates: { canonical: path },
    openGraph: { type: "website", siteName: SITE_NAME, locale: "en_US", url: path, title, description, images },
    twitter: { card: "summary_large_image", creator: AUTHOR.handle, title, description, images },
  };
}

export const absoluteUrl = (path: string): string => (path === "/" ? SITE_URL : `${SITE_URL}${path}`);
