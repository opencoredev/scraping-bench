/**
 * What changed on the bench, newest first. To add one, put it at the top: the hero shows the newest, the home page's
 * "Latest updates" the newest three, and /updates every one. Every figure comes from the result file in the comment
 * beside it and must match the chart `href` opens.
 */

type Day = `${number}-${number}-${number}`;

export type Update = {
  day: Day;
  title: string;
  /** One or two sentences under the title. */
  text: string;
  /** The results it's about: a chart id on the home page. */
  href: `#${string}`;
};

export const UPDATES: readonly [Update, ...Update[]] = [
  // data/provider-tracks/{speed,rendering,fidelity,freshness,extraction,extraction-hard}.json, campaigns 20261130a, 20261202a and 20261202b; reports/HOME-1246.md
  {
    day: "2026-12-02",
    title: "Five provider tracks added",
    text: "Speed, JS rendering, output fidelity, freshness and structured extraction, one call per page we host, checked by script. On hard extraction pages String got 89%, Linkup 83%, Context.dev 78% and Firecrawl 56%; on clean pages all four got 100%.",
    href: "#provider-tracks",
  },
  // data/v3-tracks/map.json (Context.dev not ranked: 429 concurrency limit at 6 tasks, Map and Crawl ran at once) and map-contextdev-rerun.json (20261128e); reports/HOME-913.md
  {
    day: "2026-11-28",
    title: "Context.dev rerun on map",
    text: "Context.dev's first map run hit its 1-request-at-a-time limit because we ran two tracks at once. The rerun, alone on the same 15 frozen tasks: 4 of 15 raw, 80% with an agent.",
    href: "#map-raw",
  },
  // data/v3-tracks/{search,documents,map,crawl}.json, campaign 20261128d
  {
    day: "2026-11-28",
    title: "Search, documents, map and crawl added",
    text: "Four tracks next to scrape: 39 search tasks, 27 document tasks, 15 map tasks and 10 crawl tasks. Each runs raw and with an agent, graded by script.",
    href: "#search-raw",
  },
  // data/v3.json rerun: campaign 20261125c, Browserbase Fetch with allowRedirects on; reports/HOME-224.md (unfollowed redirects 6 to 0, raw 18/59 to 21/59)
  {
    day: "2026-11-25",
    title: "Browserbase rerun with redirects on",
    text: "Browserbase's Fetch doesn't follow redirects unless asked, so 6 pages came back as a redirect instead of the page. We reran the same 59 tasks with redirects on: 21 of 59 raw, up from 18.",
    href: "#answers",
  },
  // data/v3.json run: 59 core pages, 3 answers each, keys from each site's live API
  {
    day: "2026-11-25",
    title: "Scrape on 59 real pages",
    text: "Each page has 3 answers to pull out, and each answer key comes from the site's own live API at run time, so a release from yesterday is graded against today's value.",
    href: "#answers",
  },
];

/** "Nov 28". */
export const updateDay = (u: Update): string =>
  new Date(`${u.day}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

export const UPDATES_PATH = "/updates";
