import { ALTERNATIVES_PATH, CONTEXT_DEV_ALTERNATIVES_PATH, JINA_ALTERNATIVES_PATH } from "@/lib/alternatives";
import { comparisons, providers, tracks } from "@/lib/catalog";
import { BLOG_PATH, posts } from "@/lib/blog";
import { CALCULATOR_PATH } from "@/lib/calculator";
import { PICKER_PATH } from "@/lib/picker";
import { COST_PATH } from "@/lib/cost";
import { NOISE_PATH } from "@/lib/site";
import { v3, V3_PATH } from "@/lib/v3";

/**
 * Every indexable path, for the sitemap, llms.txt and IndexNow. /export is left out on purpose, and /v3 while it
 * shows pilot data (its page is noindex until the core results replace them).
 */
export const indexablePaths: readonly string[] = [
  "/",
  "/v1",
  "/v21",
  ...(v3.phase === "core" ? [V3_PATH] : []),
  ...tracks.map((t) => `/${t.id}`),
  "/providers",
  ...providers.map((p) => `/providers/${p.slug}`),
  "/compare",
  ...comparisons.map((c) => `/compare/${c.slug}`),
  ALTERNATIVES_PATH,
  JINA_ALTERNATIVES_PATH,
  CONTEXT_DEV_ALTERNATIVES_PATH,
  "/methodology",
  COST_PATH,
  CALCULATOR_PATH,
  PICKER_PATH,
  NOISE_PATH,
  "/faq",
  "/updates",
  BLOG_PATH,
  ...posts.map((p) => p.path),
];

/**
 * The day each run's numbers went live on the site (YYYY-MM-DD), keyed by runId. A run is generated days before
 * it is published, and the pages only show its numbers from the publish date, so that is when their content changed.
 * wb-v2 was generated 2026-10-19 and published 2026-10-26 (commit 93367d3). A run missing here falls back to its generatedAt.
 */
export const RUN_PUBLISHED: Partial<Record<string, string>> = {
  "wb-v2": "2026-10-26",
};

/**
 * Pages whose copy changed after the run they show, with the date of that change (YYYY-MM-DD).
 * The sitemap uses the later of this and the run date, so lastmod tracks real content changes.
 */
const COPY_EDITS: Partial<Record<string, string>> = {
  "/": "2026-11-17",
  "/map": "2026-12-02",
  "/v1": "2026-10-29",
  "/methodology": "2026-12-09",
  "/search": "2026-12-11",
  "/scrape": "2026-12-02",
  [ALTERNATIVES_PATH]: "2026-11-21",
  "/crawl": "2026-12-11",
  "/providers/browserbase": "2026-11-16",
  "/providers/linkup": "2026-11-16",
  "/compare/tinyfish-vs-browserbase": "2026-12-01",
  "/faq": "2026-12-02",
  [COST_PATH]: "2026-11-17",
  [CALCULATOR_PATH]: "2026-12-02",
  [PICKER_PATH]: "2026-12-08",
  "/providers/spider": "2026-12-11",
  [NOISE_PATH]: "2026-11-01",
  "/providers/jina": "2026-12-06",
  "/providers/firecrawl": "2026-11-27",
  "/providers/string": "2026-12-10",
  "/providers/scrapfly": "2026-11-22",
  [JINA_ALTERNATIVES_PATH]: "2026-11-20",
  "/compare": "2026-11-11",
  "/providers/you-com": "2026-11-09",
  [CONTEXT_DEV_ALTERNATIVES_PATH]: "2026-12-05",
  "/providers/context-dev": "2026-11-17",
  "/compare/string-vs-spider": "2026-11-13",
  "/compare/linkup-vs-tinyfish": "2026-12-01",
  "/providers/tinyfish": "2026-12-01",
  "/compare/context-dev-vs-jina": "2026-12-04",
  "/compare/context-dev-vs-linkup": "2026-11-15",
  "/compare/context-dev-vs-scrapfly": "2026-11-15",
  "/compare/context-dev-vs-tinyfish": "2026-12-01",
  "/compare/firecrawl-vs-browserbase": "2026-12-06",
  "/compare/firecrawl-vs-context-dev": "2026-12-03",
  "/compare/firecrawl-vs-jina": "2026-12-04",
  "/compare/firecrawl-vs-linkup": "2026-12-04",
  "/compare/firecrawl-vs-scrapfly": "2026-12-09",
  "/compare/firecrawl-vs-spider": "2026-12-09",
  "/compare/firecrawl-vs-tinyfish": "2026-12-01",
  "/compare/jina-vs-scrapfly": "2026-12-04",
  "/compare/string-vs-context-dev": "2026-11-15",
  "/compare/string-vs-firecrawl": "2026-12-03",
  "/providers": "2026-11-23",
  [BLOG_PATH]: "2026-11-19",
  ...Object.fromEntries(posts.map((p) => [p.path, p.modified])),
};

// Every page built from v2 labelled its figures v2 and gained the v3.1 scrape line on this date; the home page, /v1, /v21 and /v3 keep their own.
const V2_LABELLED = "2026-11-25";

export const COPY_CHANGED: Partial<Record<string, string>> = {
  ...COPY_EDITS,
  // Each page keeps the later of its own copy date and the v2 relabel, so a later edit is never dated back.
  ...Object.fromEntries(
    indexablePaths
      .filter((p) => !["/", "/v1", "/v21", V3_PATH].includes(p))
      .map((p) => {
        const own = COPY_EDITS[p];
        return [p, own !== undefined && own > V2_LABELLED ? own : V2_LABELLED];
      }),
  ),
};
