import { cheapest, comparisons, costText, detectedGap, doneText, listText, pairVerdict, providerById, rankedRuns, runOn, timeText, trackById } from "@/lib/catalog";
import type { Run, TrackId } from "@/lib/catalog";
import { formatPct, results } from "@/lib/results";
import { DRIFT, MISSES, RAW_VS_AGENT, RENDERING, SCOPE, STRUCTURE, TUNED_V21 } from "@/lib/scope";
import { ZERO_API_CHARGE } from "@/lib/notes";
import { COST_PATH, MODEL, NOISE_PATH, NOT_TESTED, REPO, RESULTS_JSON_RAW, V2_WHEN, V3_DAY, V3_NAME, V3_SUMMARY } from "@/lib/site";
import { V3_PATH, v3 } from "@/lib/v3";

/** Some answers describe the v1 run only (Spider and workers.dev, free plans, cold test sites). See lib/notes.ts. */
const V1 = results.campaignVersion === 1;

const ROWS_JSONL = "https://raw.githubusercontent.com/opencoredev/scraping-bench/main/results/measure-v2-string/rows.jsonl";

/**
 * Questions people ask, answered from results.json. Answers are plain text so the page and its FAQPage
 * JSON-LD say exactly the same thing; `links` are shown on the page only.
 */

export type Faq = { question: string; answer: string; links: readonly { href: string; label: string }[] };

/** "Context.dev 92%; Firecrawl, Linkup and TinyFish 90%; …", grouping providers with the same score. */
function scoresText(runs: readonly Run[]): string {
  const groups: Run[][] = [];
  for (const r of runs) {
    const last = groups[groups.length - 1];
    if (last && last[0]?.agent.successes === r.agent.successes) last.push(r);
    else groups.push([r]);
  }
  return groups.map((g) => `${listText(g.map((r) => r.entry.label))} ${formatPct(g[0]?.agent.rate ?? 0)}`).join("; ");
}

/**
 * The caveat every lowest-cost claim needs when no API charge was recorded for a run (TinyFish's $0 contract in v2),
 * one sentence per provider: ZERO_API_CHARGE for v2, raw.costPerSuccessUsd === 0 for v1. Empty when no run qualifies.
 */
export function zeroApiCaveat(runs: readonly Run[]): string {
  const byProvider = new Map<string, Run[]>();
  for (const r of runs) {
    if (r.entry.raw?.costPerSuccessUsd !== 0 && !ZERO_API_CHARGE.has(r.entry.id)) continue;
    byProvider.set(r.entry.label, [...(byProvider.get(r.entry.label) ?? []), r]);
  }
  return [...byProvider]
    .map(([label, rs]) => {
      const trackNames = [...new Set(rs.map((r) => r.track.label.toLowerCase()))];
      const figures = trackNames.length === 1 ? "its figure is" : "its figures are";
      return `No API charge was recorded for ${label}'s ${listText(trackNames)} calls on the test account, so ${figures} the model's spend alone; another account may be charged for those calls.`;
    })
    .join(" ");
}

function gapsText(trackId: TrackId): string {
  const track = trackById(trackId);
  if (!track) return "";
  if (track.detected.length === 0) return "None of these gaps is big enough to rule out chance, so the data doesn't name one best provider.";
  const gaps = track.detected.map((d) => `${d.provider} finished ${Math.round(-d.difference * 100)} points fewer tasks than ${d.reference}`).join("; ");
  const compared = rankedRuns(track).length - 1;
  const lead = track.detected.length === 1 ? "The only gap big enough to rule out chance" : "Gaps big enough to rule out chance";
  return `${lead}: ${gaps}.${track.detected.length < compared ? " The rest can't be told apart yet." : ""}`;
}

function bestOn(trackId: TrackId, question: string, extra: (runs: Run[]) => string[] = () => []): Faq[] {
  const track = trackById(trackId);
  if (!track) return [];
  const runs = rankedRuns(track);
  const cheap = cheapest(track);
  const answer = [
    `In ${V2_WHEN}, on ${track.tasks} ${track.label.toLowerCase()} tasks with the same model and limits, tasks done were: ${scoresText(runs)}.`,
    gapsText(trackId),
    ...extra(runs),
    cheap ? `${cheap.entry.label} cost the least per finished task, ${costText(cheap.agent)}.` : "",
    cheap ? zeroApiCaveat([cheap]) : "",
  ]
    .filter(Boolean)
    .join(" ");
  return [{ question, answer, links: [{ href: `/${track.id}`, label: `${track.label} results` }] }];
}

const spiderNote = (runs: Run[]) => {
  if (!V1) return [];
  const spider = runs.find((r) => r.entry.id === "spider");
  return [
    ...(spider ? [`Spider's ${formatPct(spider.agent.rate)} is because it refused our test site's workers.dev domain; it scraped all 10 PyPI pages correctly.`] : []),
    "Bright Data, which also sells scraping, was not tested.",
  ];
};

function headToHead(): Faq[] {
  const c = comparisons[0];
  if (!c) return [];
  const verdicts = c.shared.flatMap((t) => {
    const a = runOn(c.a, t.id);
    const b = runOn(c.b, t.id);
    return a && b ? [`On ${t.label.toLowerCase()} in ${V2_WHEN}, ${c.a.label} finished ${formatPct(a.agent.rate)} and ${c.b.label} ${formatPct(b.agent.rate)}. ${pairVerdict(t, a, b)}`] : [];
  });
  return [{ question: `Is ${c.a.label} or ${c.b.label} better for AI agents?`, answer: verdicts.join(" "), links: [{ href: `/compare/${c.slug}`, label: `${c.a.label} vs ${c.b.label}` }] }];
}

export function cheapestFaq(): Faq {
  const cheap = results.tracks.flatMap((t) => {
    const c = cheapest(t);
    return c ? [c] : [];
  });
  // Every provider shown at the lowest cost at this precision, so a rounded tie names everyone in it.
  const tiedOf = (c: Run): Run[] => rankedRuns(c.track).filter((r) => r.agent.costPerSuccessUsd !== null && costText(r.agent) === costText(c.agent));
  const parts = cheap.map((c) => {
    const tied = tiedOf(c);
    return `${c.track.label.toLowerCase()}: ${listText(tied.map((r) => r.entry.label))} at ${costText(c.agent)}${tied.length > 1 ? " each" : ""}`;
  });
  const caveat = zeroApiCaveat(cheap.flatMap(tiedOf));
  return {
    question: "Which web data API is cheapest per finished task?",
    answer: `Cost per finished task counts all API and model spend, failures included, divided by tasks done. The cheapest on each track in ${V2_WHEN}: ${parts.join("; ")}.${caveat ? ` ${caveat}` : ""}${V1 ? " Everything ran on free plans, so these are list-price equivalents, not invoices." : ""}`,
    links: [
      { href: "/providers", label: "Every provider's cost" },
      { href: COST_PATH, label: "What cost per finished task means" },
      // A literal: lib/calculator imports this file, so importing CALCULATOR_PATH here would be circular.
      { href: "/tools/scraping-cost-calculator", label: "Monthly cost at your volume" },
    ],
  };
}

/** Every task ran with one agent model, so "which API works best with that model" is the whole result, per track. */
function agentModelFaq(): Faq {
  const parts = results.tracks.flatMap((t) => {
    const top = rankedRuns(t).filter((r) => !detectedGap(t, r.entry.label));
    return top.length > 0 ? [`${t.label.toLowerCase()}: ${listText(top.map((r) => r.entry.label))}`] : [];
  });
  return {
    question: `Which web data API works best with ${MODEL} as the agent model?`,
    answer: `Every task in this benchmark ran with ${MODEL} as the agent, so all of these results are ${MODEL} results. In ${V2_WHEN}, each track's top tier with it (the leader, plus every provider whose gap to the leader was too small to rule out chance) was: ${parts.join("; ")}. No other agent model was tested, so the order may differ with another model.`,
    links: [{ href: "/", label: "Results by track" }],
  };
}

/** "Typer's first H1 is "Development - Contributing", but the model answered "…"", for the misses where raw passed. */
const titleMisses = MISSES.filter((m) => m.raw && m.got !== null)
  .map((m) => `${m.site}'s first H1 is "${m.expected}", but ${MODEL} answered "${m.got}"`)
  .join("; ");

/** What v2 measures and where its numbers stop. See lib/scope.ts. */
const scopeFaqs: readonly Faq[] = [
  {
    question: "What does v2 test, and what doesn't it?",
    answer: `${SCOPE.tests} ${SCOPE.excludes} ${SCOPE.js}`,
    links: [{ href: "/methodology#scope", label: "What v2 tests" }],
  },
  {
    question: "Why can the answer be in a provider's response while the task still fails?",
    answer: `${RAW_VS_AGENT} In String's v2 scrape rows, ${titleMisses}. Both passed the raw check and failed the task. ${STRUCTURE}`,
    links: [{ href: "/methodology#raw-vs-agent", label: "Answer present, answer extracted" }],
  },
  {
    question: "Can a provider be right and still be marked wrong?",
    answer: `Yes, when the live page changed after the keys froze. ${DRIFT.text}`,
    links: [{ href: "/methodology#drift", label: "Answer keys and the live web" }],
  },
  {
    question: "Were providers tested with browser rendering or tuned settings?",
    answer: `Not in the v2 scores. ${RENDERING} ${TUNED_V21}`,
    links: [{ href: "/methodology#rendering", label: "Default settings" }, { href: "/v21", label: "v2.1 live campaign" }],
  },
];

const ranOn = new Date(results.generatedAt).toLocaleDateString("en-US", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
/**
 * "Is Firecrawl free" and "does its rate limit skew the results". The pacing and the zero rate-limit failures come from
 * docs/PREREGISTRATION-v2.md and results/wb-v2-final/summary.json (rateLimitFailures), which results.json doesn't carry,
 * so the answer states them without numbers and only for v2. Firecrawl's per-track figures come from results.json.
 */
function firecrawlFreePlanFaq(): Faq[] {
  const firecrawl = providerById("firecrawl");
  if (V1 || !firecrawl) return [];
  const done = firecrawl.runs.map((r) => `${r.track.label.toLowerCase()} ${doneText(r.agent)}`);
  return [
    {
      question: "Is Firecrawl free, and did its free plan's rate limit affect these results?",
      answer: [
        "Firecrawl has a free plan, and every v2 Firecrawl result here ran on it, as every other provider's did on its own free plan.",
        `On it, in ${V2_WHEN}, Firecrawl finished these tasks: ${listText(done)}.`,
        "Its requests went out one at a time with a fixed gap between them, set before the run, and time spent waiting counted against each task's deadline.",
        "The run counts rate-limit errors apart from retrieval errors, and its machine-readable report classifies none of Firecrawl's failures, on any track, as rate-limit errors. The pacing waits still counted against task deadlines, so an effect from the free plan can't be ruled out.",
        "In the earlier v1 run, Firecrawl's tuned scrape lane did hit the free plan's per-minute quota and got HTTP 429 errors; those rows measured free-plan throughput, not retrieval quality.",
        "Free plans, one server and one agent model limit how far any of these results generalize, including to Firecrawl's paid plans.",
      ].join(" "),
      links: [
        { href: "/providers/firecrawl", label: "Firecrawl's results" },
        { href: "/methodology", label: "Methodology" },
        { href: `${REPO}/blob/main/results/wb-v2-final/summary.json`, label: "Machine-readable report" },
      ],
    },
  ];
}

/**
 * "web search api free" (320/mo, DataForSEO 2026-11-17): every v2 provider ran on its free plan (docs/FINDINGS.md,
 * docs/METHODOLOGY.md), so the search results are free-plan results. Plan allowances weren't measured, so none are stated.
 */
function freeSearchFaq(): Faq[] {
  const track = trackById("search");
  if (V1 || !track) return [];
  const runs = rankedRuns(track);
  const most = Math.max(...runs.map((r) => r.agent.successes));
  const top = runs.filter((r) => r.agent.successes === most);
  const close = runs.filter((r) => r.agent.successes < most && !detectedGap(track, r.entry.label));
  const lead = top[0];
  if (!lead) return [];
  return [
    {
      question: "Is there a free web search API that works for an AI agent?",
      answer: [
        `Every search API in this benchmark ran on its free plan, so these are free-plan results. In ${V2_WHEN}, on ${track.tasks} search tasks with ${MODEL} as the agent, ${listText(top.map((r) => r.entry.label))} finished the most, ${doneText(lead.agent)}.`,
        close.length > 0
          ? `${listText(close.map((r) => r.entry.label))} finished fewer, but by too little to rule out chance.`
          : `Every other search API finished fewer, by a gap big enough to rule out chance.`,
        "Free allowances, rate limits and sign-up terms differ by provider and change often, and the benchmark didn't compare them, so check each provider's pricing page before relying on a free plan.",
        "Exa, Tavily and Perplexity, which also sell search APIs, were not tested.",
      ].join(" "),
      links: [
        { href: "/methodology", label: "How the benchmark works" },
        { href: COST_PATH, label: "What cost per finished task means" },
      ],
    },
  ];
}

/**
 * GEO prompt #7 ("crawl a whole docs site into JSON"): every crawl task is one documentation section returned as JSON
 * URLs and titles, so the crawl track answers it directly. Scores, title matches and the population note come from
 * results.json. No cost figures: the v2 crawl was replayed on stored responses, which doesn't measure end-to-end crawl
 * cost (docs/METHODOLOGY.md). "web crawling api" 90/mo, "crawl api" 30/mo (DataForSEO 2026-11-18).
 */
function crawlDocsFaq(): Faq[] {
  const track = trackById("crawl");
  if (V1 || !track) return [];
  const runs = rankedRuns(track);
  const titled = runs.flatMap((r) => (r.entry.titles ? [{ label: r.entry.label, ...r.entry.titles }] : []));
  const allExact = titled.filter((t) => t.exact === t.expected);
  const partial = titled.filter((t) => t.exact !== t.expected);
  const titleText =
    titled.length > 0
      ? [
          allExact.length > 0 ? `${listText(allExact.map((t) => t.label))} returned the exact HTML title for every expected page ${allExact.length === 1 ? "it" : "they"} found${allExact[0] ? ` (${allExact[0].exact} of ${allExact[0].expected})` : ""}.` : "",
          ...partial.map((t) => `${t.label} returned the exact title for ${t.exact} of ${t.expected}, and a title containing the page name for ${t.loose} of ${t.expected}.`),
        ]
      : [];
  return [
    {
      question: "Which crawl API is best for turning a whole docs site into JSON for an AI agent?",
      answer: [
        `Each of the ${track.tasks} crawl tasks asked ${MODEL} to use one crawl call and return, as JSON, every page URL in one documentation section with each page's HTML title. Each section's sitemap matches a breadth-first crawl of the site, so the answer key lists every page in it.`,
        `Tasks done in ${V2_WHEN}: ${scoresText(runs)}.`,
        gapsText("crawl"),
        ...titleText,
        `Only ${listText(runs.map((r) => r.entry.label))} ran crawl, on ${track.tasks} tasks, so the intervals are wide. Crawl4AI and Apify weren't tested.`,
        track.population?.notes ?? "",
      ]
        .filter(Boolean)
        .join(" "),
      links: [
        { href: "/compare/firecrawl-vs-scrapfly", label: "Firecrawl vs Scrapfly" },
        { href: "/compare/context-dev-vs-scrapfly", label: "Context.dev vs Scrapfly" },
        { href: "/compare/firecrawl-vs-context-dev", label: "Firecrawl vs Context.dev" },
        { href: "/methodology", label: "How crawl tasks are graded" },
      ],
    },
    ...crawlDifferenceFaq(track, runs),
  ];
}

/**
 * Crawler-API cluster ("website crawler api" 110/mo, "api crawler" 30/mo, GSC 151 impressions on /crawl):
 * explains how crawl differs from single-page scrape and URL-list map using the tracks tested in results.json.
 */
function crawlDifferenceFaq(crawl: NonNullable<ReturnType<typeof trackById>>, crawlRuns: readonly Run[]): Faq[] {
  const scrape = trackById("scrape");
  const map = trackById("map");
  if (!scrape || !map) return [];
  return [
    {
      question: "How does a website crawler API differ from a scrape or map API?",
      answer: [
        "A scrape API fetches one page URL, a map API returns the list of URLs under a site or section, and a website crawler API walks a whole section from a starting URL and returns every page it finds.",
        `In ${V2_WHEN}, scrape tested ${scrape.tasks} single-page tasks across ${rankedRuns(scrape).length} providers, map tested ${map.tasks} URL-discovery tasks across ${rankedRuns(map).length} providers, and crawl tested ${crawl.tasks} documentation-section tasks across ${crawlRuns.length} providers (${listText(crawlRuns.map((r) => r.entry.label))}).`,
        "Use scrape when the agent already has the page URL, map when it only needs the list of URLs under a section, and a website crawler API when it needs every page across an entire docs section from one crawl tool call (asynchronous APIs such as Firecrawl and Scrapfly submit a crawl job, then poll and paginate results behind the adapter).",
      ].join(" "),
      links: [
        { href: "/scrape", label: "Scrape results" },
        { href: "/map", label: "Map results" },
        { href: "/tools/scraping-api-picker", label: "Scraping API picker" },
      ],
    },
  ];
}

/**
 * AEO scrapingbench-004 ("Which search API should I give my AI agent: Linkup, Firecrawl or Tavily?"),
 * scrapingbench-012 (Linkup vs Firecrawl search accuracy), and corrections.md row 108 (v2 no-tool search
 * control 5 of 30 / 17% rounded). Rendered on /search only.
 */
function searchProviderChoiceFaq(): Faq[] {
  const track = trackById("search");
  const linkupProvider = providerById("linkup");
  const firecrawlProvider = providerById("firecrawl");
  if (V1 || !track || !linkupProvider || !firecrawlProvider) return [];
  const linkup = runOn(linkupProvider, "search");
  const firecrawl = runOn(firecrawlProvider, "search");
  if (!linkup || !firecrawl) return [];
  const noTool = track.controls.none;
  return [
    {
      question: "Which search API should I give my AI agent: Linkup, Firecrawl or Tavily?",
      answer: [
        `In ${V2_WHEN}, on ${track.tasks} search tasks with ${MODEL} as the agent, Linkup finished ${doneText(linkup.agent)} and Firecrawl finished ${doneText(firecrawl.agent)}. ${pairVerdict(track, linkup, firecrawl)}`,
        `Per finished task, Linkup cost ${costText(linkup.agent)} (${timeText(linkup.agent)} median time) and Firecrawl cost ${costText(firecrawl.agent)} (${timeText(firecrawl.agent)} median time). Cost counts API charges for the calls the agent's answers were replayed from plus the replay's model cost, over the core tasks, failed tasks included, divided by tasks done; a repeat of a call that had already succeeded in the same task isn't counted, and neither cost nor time has confidence intervals.`,
        noTool ? `With no search tool at all, ${MODEL} passed ${noTool.successes} of ${noTool.tasks} search tasks (${formatPct(noTool.rate)}).` : "",
        "Tavily, Exa and Perplexity were not tested in v2, so this benchmark has no numbers for them.",
      ]
        .filter(Boolean)
        .join(" "),
      links: [
        { href: "/compare/firecrawl-vs-linkup", label: "Firecrawl vs Linkup, track by track" },
        { href: "/providers/linkup", label: "Linkup results" },
        { href: "/providers/firecrawl", label: "Firecrawl results" },
        { href: "/tools/scraping-cost-calculator", label: "Monthly cost at your volume" },
      ],
    },
  ];
}

/** Answers shown only on one track's page (and its FAQPage), not on /faq. */
export const TRACK_ONLY_FAQS: Partial<Record<TrackId, readonly Faq[]>> = {
  search: [...searchProviderChoiceFaq(), ...freeSearchFaq()],
  crawl: crawlDocsFaq(),
};


export const notTestedFaq: Faq = {
  question: `Were ${NOT_TESTED} tested?`,
  answer: `No. This benchmark has no numbers for ${NOT_TESTED}.`,
  links: [],
};

/** The scrape answer leads with v3.1, the latest scrape run, before the v2 figures. */
const latestFirst = (f: Faq): Faq => ({ ...f, answer: `${V3_SUMMARY} ${f.answer}`, links: [{ href: V3_PATH, label: `${V3_NAME} scrape results` }, ...f.links] });

export const faqs: readonly Faq[] = [
  ...bestOn("scrape", "What is the best web scraping API for AI agents?", spiderNote).map(latestFirst),
  ...bestOn("search", "What is the best search API for AI agents?", () => [`Exa, Tavily and Perplexity, which also sell search APIs, were not tested.`]),
  ...bestOn("crawl", "Which API is best for crawling a website?", (runs) => [`Crawl has only ${runs[0]?.agent.tasks ?? 0} tasks, so its intervals are wide.`]),
  ...bestOn("map", "Which API is best for listing every URL on a site?", () => (V1 ? ["Map tasks ran mostly on a site built fresh for this run, so they test cold sites that no provider had indexed."] : [])),
  cheapestFaq(),
  agentModelFaq(),
  ...headToHead(),
  ...firecrawlFreePlanFaq(),
  ...(V1
    ? [
  {
        question: "Why did Spider score so low?",
        answer:
          "Spider's malicious-URL filter flags the workers.dev domain our test site runs on, so it refused those pages. It scraped all 10 PyPI pages correctly. The score is a domain compatibility finding, not a measure of how well it scrapes sites it accepts.",
        links: [{ href: "/providers/spider", label: "Spider's results" }],
      },
      ]
    : []),
  ...(V1 ? [] : scopeFaqs),
  notTestedFaq,
  {
    question: "How are the tasks graded?",
    answer: `Every task is pass or fail, and a script decides it. ${MODEL} uses the provider as its only tool and answers in JSON; the script compares every field with an answer key and passes the task only if every field matches, the run stayed inside its limits and nothing errored. No model grades anything.`,
    links: [{ href: "/methodology", label: "Methodology" }],
  },
  {
    question: "What do the 95% intervals mean?",
    answer:
      "Tasks from the same site aren't independent, so the intervals come from a bootstrap that resamples whole sites 10,000 times. Each provider is compared with its track's leader on the same tasks, and a gap counts only when its interval excludes zero.",
    links: [
      { href: "/methodology", label: "When a gap counts" },
      { href: NOISE_PATH, label: "Why most gaps are noise" },
    ],
  },
  {
    question: "Which model ran the tasks?",
    answer: `${MODEL} at temperature 0, with the same prompt and limits for every provider. The model and its settings are part of what's measured, so these are not pure vendor scores.`,
    links: [],
  },
  {
    question: "When was this run, and can I reuse the data?",
    answer: `The ${V3_NAME} scrape results are from run ${v3.runId} on ${V3_DAY}. The v2 results, on every track, are from run ${results.runId} on ${ranOn}, all from one server${V1 ? " on free plans" : ""}. Tasks, grader, harness and every result row are MIT licensed on GitHub at ${REPO}.${V1 ? "" : " results.json holds the published benchmark results, and rows.jsonl holds one graded row per provider and task."} This benchmark is unrelated to ScrapeBench, a legal-compliance dataset on Hugging Face.`,
    links: [
      { href: REPO, label: "GitHub" },
      { href: RESULTS_JSON_RAW, label: "results.json" },
      ...(V1 ? [] : [{ href: ROWS_JSONL, label: "rows.jsonl" }]),
    ],
  },
  ...(V1
    ? []
    : [
        {
          question: "Can I rerun the benchmark myself?",
          answer: `Yes, on fresh calls. Clone it with git clone ${REPO}.git; in the checkout, npm ci installs the harness and npm test runs its tests. A benchmark run needs keys for the providers you test, in a .env file copied from .env.example, and an OpenAI-compatible endpoint for the agent model. A fresh run calls each provider again, so it measures the APIs as they are that day. The published ${results.runId} numbers were measured from stored provider responses, which stay private because they hold full copies of third-party pages. Every graded row is public, but that exact measurement can't be replayed from the public repository.`,
          links: [
            { href: `${REPO}#run-it`, label: "Harness prerequisites" },
            { href: ROWS_JSONL, label: "rows.jsonl" },
          ],
        },
      ]),
];
