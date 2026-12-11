import { AUTHOR, SITE_NAME, SITE_URL, V2_WHEN } from "@/lib/site";
import { trackById } from "@/lib/catalog";
import type { TrackId } from "@/lib/catalog";

/**
 * The blog: long-form guides that mix measured results (from results.json, through the catalog helpers), vendor
 * claims (dated, with a source link) and editorial judgment (labelled as such). Each post is its own route under /blog.
 */

export const BLOG_PATH = "/blog";

/** The blog's RSS feed. Linked from /blog and llms.txt; a machine file, so it stays out of sitemap.xml. */
export const BLOG_FEED_PATH = `${BLOG_PATH}/rss.xml`;

export type Post = {
  slug: string;
  path: string;
  /** The H1 and the Article headline. */
  title: string;
  /** The <title>, before the site's " · scrapingbench" suffix. */
  metaTitle: string;
  description: string;
  /** YYYY-MM-DD. */
  published: string;
  modified: string;
  /** Tracks the post is about, so track pages can link to it. */
  tracks: readonly TrackId[];
};

/** The scrape track's task count, from results.json, for the scraping post's title and description. */
const scrapeTasks = trackById("scrape")?.tasks;
if (scrapeTasks === undefined) throw new Error("blog: results.json has no scrape track");

export const SCRAPING_APIS_POST: Post = {
  slug: "best-web-scraping-apis",
  path: `${BLOG_PATH}/best-web-scraping-apis`,
  title: `The 7 best web scraping APIs in 2026, tested on ${scrapeTasks} agent tasks`,
  metaTitle: "The 7 best web scraping APIs in 2026, tested",
  description: `Seven scraping APIs picked from ${V2_WHEN} results on ${scrapeTasks} agent tasks, with 95% intervals, cost per finished task and list prices checked November 18, 2026.`,
  published: "2026-11-18",
  modified: "2026-11-25",
  tracks: ["scrape"],
};

export const WEB_DATA_APIS_POST: Post = {
  slug: "top-web-data-apis",
  path: `${BLOG_PATH}/top-web-data-apis`,
  title: "Top 10 web data APIs in 2026, and the job each one fits",
  metaTitle: "Top 10 web data APIs in 2026, sorted by job",
  description: "Ten web data APIs for AI agents, grouped by job: scrape, search, map, crawl, browser sessions, protected sites and ready-made scrapers. Untested ones marked.",
  published: "2026-11-18",
  modified: "2026-11-25",
  tracks: ["scrape", "search", "map", "crawl"],
};

export const BENCHMARK_GUIDE_POST: Post = {
  slug: "how-to-benchmark-web-scraping-apis",
  path: `${BLOG_PATH}/how-to-benchmark-web-scraping-apis`,
  title: "How to benchmark web scraping APIs for your AI agent",
  metaTitle: "How to benchmark web scraping APIs for an AI agent",
  description: "Seven steps for testing scraping, search, map and crawl APIs on your agent's own tasks: script grading, controls, fixed limits, cost per finished task and paired intervals.",
  published: "2026-11-25",
  modified: "2026-11-25",
  tracks: ["scrape", "search", "map", "crawl"],
};

/** The date the benchmarks post's facts about other benchmarks were read from their own pages. */
export const BENCHMARKS_CHECKED = "2026-12-07";

export const BENCHMARKS_POST: Post = {
  slug: "web-scraping-api-benchmarks",
  path: `${BLOG_PATH}/web-scraping-api-benchmarks`,
  title: "Web scraping API benchmarks in 2026: who runs them and which report confidence intervals",
  metaTitle: "Web scraping API benchmarks in 2026, compared",
  description: "Eight public benchmarks of web scraping and search APIs, checked December 7, 2026: who runs each, what counts as a pass, the sample, and which report confidence intervals.",
  published: BENCHMARKS_CHECKED,
  modified: BENCHMARKS_CHECKED,
  tracks: ["scrape", "search", "map", "crawl"],
};

/** Newest first. */
export const posts: readonly Post[] = [BENCHMARKS_POST, BENCHMARK_GUIDE_POST, WEB_DATA_APIS_POST, SCRAPING_APIS_POST];

export const postsFor = (track: TrackId): Post[] => posts.filter((p) => p.tracks.includes(track));

export const numberWord = (n: number): string => ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"][n] ?? `${n}`;

export const dateText = (ymd: string): string =>
  new Date(`${ymd}T00:00:00Z`).toLocaleDateString("en-US", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

/** Built from AUTHOR's base fields only, so the same file builds in the private repo, whose AUTHOR has no sameAs. */
export const postAuthor = { "@type": "Person", name: AUTHOR.name, url: AUTHOR.url, alternateName: AUTHOR.handle } as const;

export const postPublisher = { "@type": "Organization", name: SITE_NAME, url: SITE_URL } as const;

export function blogPostingJsonLd(post: Post, image: string): Record<string, unknown> {
  return {
    "@context": "https://schema.org",
    "@type": "BlogPosting",
    headline: post.title,
    description: post.description,
    url: `${SITE_URL}${post.path}`,
    mainEntityOfPage: `${SITE_URL}${post.path}`,
    datePublished: post.published,
    dateModified: post.modified,
    author: postAuthor,
    publisher: postPublisher,
    image: `${SITE_URL}${image}`,
    isPartOf: { "@type": "Blog", name: `${SITE_NAME} blog`, url: `${SITE_URL}${BLOG_PATH}` },
  };
}
