import type { Metadata } from "next";
import { Breadcrumbs, JsonLd, PageIntro, PageShell, Section, TextLink, V2Notice } from "@/components/site/chrome";
import { Byline, FaqJsonLd, FaqList, KindKey, KindLabel, OtherPosts, Prose, ScrollHint, SourceList } from "@/components/site/post";
import { BENCHMARKS_POST as POST, BENCHMARKS_CHECKED, BLOG_PATH, blogPostingJsonLd, dateText, numberWord } from "@/lib/blog";
import { listText, providers, tracks } from "@/lib/catalog";
import type { Faq } from "@/lib/faq";
import type { Source } from "@/lib/guides";
import { clearedCount, gapCount } from "@/lib/noise";
import { RUN_PUBLISHED } from "@/lib/routes";
import { results } from "@/lib/results";
import { MODEL, NOISE_PATH, NOT_TESTED, REPO, V3_DAY, V3_NAME, pageMetadata } from "@/lib/site";

const IMAGE = "/og/overview.png";

export function generateMetadata(): Metadata {
  const base = pageMetadata({ title: POST.metaTitle, description: POST.description, path: POST.path, image: "overview" });
  return { ...base, openGraph: { ...base.openGraph, type: "article", publishedTime: POST.published, modifiedTime: POST.modified } };
}

const checked = dateText(BENCHMARKS_CHECKED);
const published = RUN_PUBLISHED[results.runId];
const firstTrack = tracks[0];
const taskText = listText(tracks.map((t) => `${t.tasks} ${t.label.toLowerCase()}`));

type Benchmark = {
  name: string;
  /** How prose names it, where that differs from the table name. */
  short?: string;
  url: string;
  /** Who runs it, and whether they sell an API the benchmark tests, as the benchmark's own page says. */
  runBy: string;
  apis: string;
  pass: string;
  sample: string;
  uncertainty: string;
  open: string;
  latest: string;
};

/** What each benchmark's own page said on BENCHMARKS_CHECKED. Only the scrapingbench row is built from results.json. */
const BENCHMARKS: readonly Benchmark[] = [
  {
    name: "scrapingbench (this site)",
    short: "scrapingbench",
    url: "/methodology",
    runBy: "Leo, who sells no web data API",
    apis: `${providers.length} web data APIs`,
    pass: `${MODEL} uses one API to do a task; a script checks its final answer against a key from an official source`,
    sample: `${taskText} tasks`,
    uncertainty: "Yes: a 95% interval for every score and for every gap to a track's leader, from a bootstrap that resamples whole sites",
    open: "Tasks, grader, harness and graded rows are public (MIT); the stored provider responses stay private",
    latest: `${V3_NAME} (scrape only), run ${V3_DAY}; v2${published ? `, published ${dateText(published)}` : ""}`,
  },
  {
    name: "TRACE",
    url: "https://github.com/context-dot-dev/trace-benchmark",
    runBy: "Context.dev, which is one of the four providers it tests; the page says so",
    apis: "4 (Context.dev, Exa, Firecrawl, Keenable)",
    pass: "Real page data loaded instead of a block, error, login screen or empty shell (protocol v6, page access), graded by a provider-blind automated judge",
    sample: "Fresh pages every Friday: 2,494 pages in the November 27, 2026 sample",
    uncertainty: "Yes: 95% confidence intervals on scores, and exact McNemar tests for paired comparisons",
    open: "Code is MIT licensed; page-level outcomes can be downloaded, raw scraped text can't",
    latest: "Weekly; latest completed sample November 27, 2026",
  },
  {
    name: "Web Data Frontier Benchmark",
    url: "https://usestring.ai/benchmark",
    runBy: "String, which sells a web data API and is one of the 17 providers tested",
    apis: "17",
    pass: "The response body contains a marker that appears only on the real page; a captcha page or an empty JavaScript shell fails",
    sample: "100 bot-protected sites, 5 attempts each: 8,500 live requests",
    uncertainty: "No: success rates, latency and rankings, without intervals",
    open: "Harness, target list, pass criteria and every provider's adapter are public",
    latest: "Run completed November 20, 2026",
  },
  {
    name: "WebCrawlerAPI scrape quality benchmark",
    url: "https://webcrawlerapi.com/benchmarks/scrape-quality",
    runBy: "WebCrawlerAPI, which builds one of the seven tools tested; the page says so",
    apis: "7",
    pass: "Markdown with at least 10% of the expected content came back; it also scores content recall and an extraction F1 approximation",
    sample: "806 URLs from Firecrawl's public dataset",
    uncertainty: "No: point estimates only",
    open: "Uses Firecrawl's published dataset on Hugging Face; every setting is listed on the page",
    latest: "Published October 12, 2026",
  },
  {
    name: "ScrapingTest",
    url: "https://scrapingtest.com/",
    runBy: "Not named on the page, which calls itself an independent benchmark",
    apis: "16",
    pass: "The trial came back with the real page that was asked for",
    sample: "20 hard sites",
    uncertainty: "No: average success rates only",
    open: "Every result is published, raw rows included",
    latest: "Trials May 14 to 21, 2026",
  },
  {
    name: "Scrapeway",
    url: "https://scrapeway.com/",
    runBy: "Not named on the page, which says \"No affiliate links. No sponsors.\"",
    apis: "6 in the November 2026 report",
    pass: "The response contains the content expected for that page type; it also reports speed and cost per 1,000 successful requests",
    sample: "15 targets, 110,529 requests",
    uncertainty: "No",
    open: "Methodology is public; the exact target URLs aren't published",
    latest: "Monthly; latest report November 1 to December 1, 2026",
  },
  {
    name: "AIMultiple web unblocking benchmark",
    short: "AIMultiple's web unblocking benchmark",
    url: "https://aimultiple.com/web-unblockers",
    runBy: "AIMultiple, a research firm that lists Bright Data, Oxylabs, Decodo, Apify, SerpApi and Zyte as subscribers to its scraping benchmarking services",
    apis: "4 (Bright Data, Firecrawl, Nimble, Zyte)",
    pass: "Correct text is present on the extracted page",
    sample: "260,000 requests across the top 10,000 domains",
    uncertainty: "Yes, on its anti-bot chart: 95% confidence intervals for each provider against five anti-bot vendors",
    open: "Summary data can be downloaded from its web scraping APIs page; granular data is paid",
    latest: "Updated October 27, 2026",
  },
  {
    name: "Openbenchmarks web search",
    url: "https://openbenchmarks.com/web-search",
    runBy: "Openbenchmarks, which describes itself as an independent benchmarking company",
    apis: "15 web search API vendors, including Exa and Tavily",
    pass: "Extracted-answer accuracy on factual lookups; grounded task completion on documentation tickets; F1 on multi-hop questions",
    sample: "300 factual questions, 100 documentation tickets, 45 multi-hop questions",
    uncertainty: "No intervals: it reports mean ± standard deviation over three runs on two of its three tasks, and none on factual lookup",
    open: "Harness, scoring and vendor runners are open source; a public dataset sample",
    latest: "Last measured December 2, 2026",
  },
];

const shortName = (b: Benchmark): string => b.short ?? b.name;

const FIELDS: readonly { key: Exclude<keyof Benchmark, "name" | "url" | "short">; label: string }[] = [
  { key: "runBy", label: "Run by" },
  { key: "apis", label: "APIs tested" },
  { key: "pass", label: "What counts as a pass" },
  { key: "sample", label: "Sample" },
  { key: "uncertainty", label: "Confidence intervals" },
  { key: "open", label: "Code and data" },
  { key: "latest", label: "Latest run" },
];

/** The side-by-side table leaves the run date to the blocks below, so it fits a laptop screen without scrolling. */
const TABLE_FIELDS = FIELDS.filter((f) => f.key !== "latest");

const withIntervals = BENCHMARKS.filter((b) => b.uncertainty.startsWith("Yes"));

const faqs: Faq[] = [
  {
    question: "Are there independent benchmarks of web scraping APIs?",
    answer: `Yes, several. Of the ${BENCHMARKS.length} benchmarks here, three are run by a company whose own API is in the test, and each says so: TRACE (Context.dev), the Web Data Frontier Benchmark (String) and WebCrawlerAPI's scrape quality benchmark. scrapingbench is run by Leo, who sells no web data API; AIMultiple and Openbenchmarks are research and benchmarking companies; ScrapingTest and Scrapeway call themselves independent but don't name who runs them.`,
    links: [{ href: "/methodology", label: "How scrapingbench is run" }],
  },
  {
    question: "Which web scraping API benchmarks report confidence intervals?",
    answer: `On ${checked}, ${withIntervals.length} of the ${BENCHMARKS.length} did: ${listText(withIntervals.map((b) => shortName(b)))}. scrapingbench gives a 95% interval for every score and every gap to a track's leader; TRACE gives 95% intervals and exact McNemar tests; AIMultiple shows 95% intervals on its anti-bot chart. Openbenchmarks reports a standard deviation over three runs on two of its search tasks. The rest publish results without intervals.`,
    links: [{ href: NOISE_PATH, label: "Every scrapingbench gap with its interval" }],
  },
  {
    question: "Does scrapingbench report confidence intervals?",
    answer: `Yes. Every score has a 95% interval, and each provider is compared with its track's leader on the same tasks, with a 95% interval from a bootstrap that resamples whole sites 10,000 times. Of the ${gapCount} gaps in the v2 run, ${clearedCount} have intervals that exclude zero.`,
    links: [{ href: NOISE_PATH, label: "Why most gaps are noise" }],
  },
  {
    question: "Why do web scraping API benchmarks disagree?",
    answer:
      "They test different sites and count different things as a pass. Benchmarks built on bot-protected shops reward unblocking; one built on documentation pages rewards clean text; one that grades an agent's answer rewards whatever gets the task done. Sample sizes also differ, and a ranking without intervals can't tell a real gap from noise.",
    links: [{ href: "/blog/how-to-benchmark-web-scraping-apis", label: "How to benchmark scraping APIs yourself" }],
  },
];

const sources: Source[] = [
  ...BENCHMARKS.filter((b) => b.url.startsWith("https://")).map((b) => ({ label: `${b.name} (checked ${checked})`, url: b.url })),
  { label: `TRACE latest results (checked ${checked})`, url: "https://trace.context.dev/results.md" },
  { label: `Scrapeway methodology (checked ${checked})`, url: "https://scrapeway.com/methodology" },
  { label: `AIMultiple web scraping APIs (checked ${checked})`, url: "https://aimultiple.com/web-scraping-apis" },
  { label: "scrapingbench methodology and v2 corrections (METHODOLOGY.md)", url: `${REPO}/blob/main/docs/METHODOLOGY.md` },
];

const cell = "py-2.5 pr-4 text-muted-foreground";

export default function BenchmarksPostPage() {
  return (
    <PageShell>
      <Breadcrumbs trail={[{ name: "Blog", path: BLOG_PATH }, { name: "Web scraping API benchmarks", path: POST.path }]} />
      <JsonLd data={blogPostingJsonLd(POST, IMAGE)} />
      <FaqJsonLd post={POST} faqs={faqs} />

      <PageIntro title={POST.title}>
        <Byline post={POST} prices={false} />
        <p className="text-foreground">
          There are several public web scraping API benchmarks, and three of the {numberWord(BENCHMARKS.length)} below are run by a company whose own API is in the test. {numberWord(withIntervals.length).replace(/^./, (c) => c.toUpperCase())} report
          95% confidence intervals: {listText(withIntervals.map((b) => shortName(b)))}.
        </p>
        <ul className="list-disc space-y-1 pl-5 marker:text-muted-foreground/50">
          <li>
            <strong className="font-medium text-foreground">Run by a tested vendor:</strong> TRACE (Context.dev), the Web Data Frontier Benchmark (String) and WebCrawlerAPI&apos;s scrape quality
            benchmark. Each page says so.
          </li>
          <li>
            <strong className="font-medium text-foreground">They grade different things:</strong> whether the real page came back, how much of its text came back, or whether an agent finished a task.
            A rank in one doesn&apos;t carry over to another.
          </li>
          <li>
            <strong className="font-medium text-foreground">Checked {checked}</strong> on each benchmark&apos;s own page. Results change, so follow the links for current numbers.
          </li>
        </ul>
        <V2Notice />
      </PageIntro>
      <div className="max-w-prose pb-8">
        <p className="pb-2 text-xs text-muted-foreground">Paragraphs below are marked by where their facts come from:</p>
        <KindKey kinds={["measured", "editorial"]} />
      </div>

      <Section title="The benchmarks side by side" id="table">
        <ScrollHint />
        <div className="surface relative overflow-x-auto px-4 py-2 sm:px-6">
          <table className="w-full min-w-[900px] text-left text-sm">
            <caption className="sr-only">Public web scraping and web search API benchmarks: who runs each, what counts as a pass, sample size, and whether it reports confidence intervals, checked {checked}</caption>
            <thead className="text-xs text-muted-foreground">
              <tr className="border-b border-border">
                <th scope="col" className="py-2 pr-4 font-normal">Benchmark</th>
                {TABLE_FIELDS.map((f) => (
                  <th key={f.key} scope="col" className="py-2 pr-4 font-normal">
                    {f.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {BENCHMARKS.map((b) => (
                <tr key={b.name} className="border-b border-border/60 align-top">
                  <th scope="row" className={`py-2.5 pr-4 font-medium ${isOwn(b) ? "text-brand" : ""}`}>
                    <a href={`#${slugOf(b.name)}`} className="hover:underline">
                      {b.name}
                    </a>
                  </th>
                  {TABLE_FIELDS.map((f) => (
                    <td key={f.key} className={cell}>
                      {b[f.key]}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 max-w-prose text-xs text-pretty text-muted-foreground">
          Every row except scrapingbench&apos;s is what that benchmark&apos;s own page said on {checked}. scrapingbench&apos;s row is built from its results data. Openbenchmarks tests search APIs, not scraping; it&apos;s here
          because agents use both.
        </p>
      </Section>

      <Section title="Which web scraping API benchmarks report confidence intervals?" id="intervals">
        <Prose>
          <p className="text-foreground">
            {listText(withIntervals.map((b) => shortName(b)))} do. The others publish success rates without an interval, so a reader can&apos;t tell whether a gap of a few points would hold on
            another sample of sites.
          </p>
          <p>
            <KindLabel kind="measured" />
            scrapingbench gives a 95% interval for every score and compares each provider with its track&apos;s leader on the same tasks, resampling whole sites 10,000 times. Of the {gapCount} gaps in the v2 run,{" "}
            {clearedCount} have intervals that exclude zero; the rest are too small to call. Some summaries of this benchmark say it reports no intervals. It does, and{" "}
            <TextLink href={NOISE_PATH}>every gap and its interval</TextLink> is public.
          </p>
          <p>
            <KindLabel kind="editorial" />
            An interval matters most when the sample is small. {firstTrack ? `With ${firstTrack.tasks} ${firstTrack.label.toLowerCase()} tasks, one task moves a score by ${(100 / firstTrack.tasks).toFixed(1)} points, ` : "On a small task set, one task moves a score by several points, "}
            so two APIs a few points apart are often indistinguishable. A weekly sample of thousands of pages, like TRACE&apos;s, narrows it: its November 27 sample shows intervals of 0.7 to 1.1 points either way.
          </p>
        </Prose>
      </Section>

      <Section title="Each benchmark in detail">
        <div className="grid gap-3 lg:grid-cols-2">
          {BENCHMARKS.map((b) => (
            <section key={b.name} id={slugOf(b.name)} className={`surface scroll-mt-6 p-4 sm:p-6 ${isOwn(b) ? "shadow-[inset_0_0_0_1px_var(--brand)]" : ""}`}>
              <h3 className="text-sm font-medium">
                {b.url.startsWith("/") ? (
                  <TextLink href={b.url}>{b.name}</TextLink>
                ) : (
                  <a href={b.url} className="underline decoration-foreground/30 underline-offset-[3px] hover:decoration-foreground">
                    {b.name}
                  </a>
                )}
              </h3>
              <dl className="mt-2 grid max-w-prose grid-cols-[9rem_1fr] gap-x-4 gap-y-1.5 text-sm">
                {FIELDS.map((f) => (
                  <div key={f.key} className="contents">
                    <dt className="text-xs leading-5 text-muted-foreground">{f.label}</dt>
                    <dd className="text-pretty text-muted-foreground">
                      <span className="sr-only">{b.name}: </span>
                      {b[f.key]}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </Section>

      <Section title="Where other benchmarks cover more than scrapingbench">
        <Prose>
          <p className="text-foreground">Each benchmark answers a different question, and several test things scrapingbench doesn&apos;t.</p>
          <ul className="list-disc space-y-1.5 pl-5 marker:text-muted-foreground/50">
            <li>
              <strong>Fresh pages, larger samples.</strong> TRACE draws a new sample of about 2,500 pages every week. scrapingbench v2 is one run of {taskText} tasks.
            </li>
            <li>
              <strong>Bot-protected sites.</strong> String&apos;s 100 bot-protected sites, ScrapingTest&apos;s 20 hard sites and Scrapeway&apos;s shop targets test unblocking. Most scrapingbench tasks come
              from documentation sites.
            </li>
            <li>
              <strong>A monthly series.</strong> Scrapeway reports every month, so you can watch a provider change over time.
            </li>
            <li>
              <strong>APIs scrapingbench didn&apos;t test.</strong> {NOT_TESTED} have no scrapingbench numbers. TRACE, Openbenchmarks and AIMultiple each test some of them.
            </li>
          </ul>
          <p>
            <KindLabel kind="editorial" />
            What scrapingbench adds is the agent&apos;s view: the same model ({MODEL}) does the same task with each API, a script grades the final answer, and the result comes with cost per finished task and an
            interval. Use it to choose an API for agent tasks like these, and one of the unblocking benchmarks if your agent mostly visits protected shops.
          </p>
        </Prose>
      </Section>

      <Section title="How do I read a benchmark run by a vendor?">
        <Prose>
          <p className="text-foreground">Check five things before you trust a ranking: who runs it, what counts as a pass, the sample, the interval, and whether you can rerun it.</p>
          <ol className="list-decimal space-y-1.5 pl-5 marker:text-muted-foreground/70">
            <li>Find who runs it, and whether their own API is in the table.</li>
            <li>Read what counts as a pass: an HTTP 200, the real page, the page&apos;s text, or a finished task.</li>
            <li>Count the sites, not just the requests: many requests to a few sites tell you about those sites.</li>
            <li>Look for an interval on each gap before you treat one API as better.</li>
            <li>Check whether the harness and settings are public, so you can run it on your own URLs.</li>
          </ol>
          <p>
            <KindLabel kind="editorial" />
            A vendor-run benchmark isn&apos;t wrong because a vendor runs it. String, Context.dev and WebCrawlerAPI all publish their harness or settings so others can check them. The question is whether the
            test matches your agent&apos;s pages and what it counts as done.
          </p>
        </Prose>
      </Section>

      <Section title="FAQ">
        <FaqList faqs={faqs} />
      </Section>

      <Section title="Sources">
        <SourceList sources={sources} />
      </Section>

      <Section title="More guides">
        <OtherPosts current={POST} />
      </Section>
    </PageShell>
  );
}

/** The benchmark this site runs, marked in the accent as "you are here". */
function isOwn(b: Benchmark): boolean {
  return b.url.startsWith("/");
}

function slugOf(name: string): string {
  return name
    .toLowerCase()
    .replace(/\(.*?\)/g, "")
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}
