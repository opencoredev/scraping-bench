import type { Metadata } from "next";
import { HomeResults } from "@/components/bench/bench-page";
import { V3ScrapeView } from "@/components/bench/v3-scrape";
import { ProviderTracks } from "@/components/bench/provider-tracks";
import { V3TrackView } from "@/components/bench/v3-tracks";
import { PLANNED_TRACKS, campaignDay, campaignShortDay, rankedProviders, trackLabel, trackVerdict, v3Tracks } from "@/lib/v3-tracks";
import { ArrowUpRight } from "lucide-react";
import type { BarRow } from "@/components/bench/charts";
import { boardRows, dayText, pct, providerName, scrapeCharts, v3, V3_PATH } from "@/lib/v3";
import type { BoardRow } from "@/lib/v3";
import { JsonLd, Section, SectionTitle, SiteFooter, SiteHeader, TextLink } from "@/components/site/chrome";
import { colorOf } from "@/lib/colors";
import { listText, providerById } from "@/lib/catalog";
import type { HomeLink } from "@/lib/home";
import { UPDATES, UPDATES_PATH, updateDay } from "@/lib/updates";
import type { Update } from "@/lib/updates";
import { AUTHOR, AUTHOR_PERSON, HOME_TITLE, MODEL, REPO, SITE_NAME, SITE_URL, pageMetadata } from "@/lib/site";

const v3Scored = boardRows(v3).filter((r) => r.best).length;
const tracksDay = v3Tracks[0] ? campaignDay(v3Tracks[0]) : "";
const description = `Scrape (${dayText(v3.run.firstWindowAt)}): ${v3Scored} scraping APIs on ${v3.summary.fairness.rawTasks} real pages, each at its best documented config, checked against each site's live API. Search, documents, map and crawl (${tracksDay}): ${new Set(v3Tracks.flatMap((t) => rankedProviders(t).map((p) => p.provider))).size} web data APIs, raw and with an AI agent, on the tasks every provider ran, with cost and time.`;

export const metadata: Metadata = pageMetadata({ title: HOME_TITLE, description, path: "/", image: "scrape", absoluteTitle: true });

const organization = { "@type": "Organization", "@id": `${SITE_URL}/#organization`, name: SITE_NAME, url: SITE_URL, sameAs: [REPO], founder: AUTHOR_PERSON };

const structuredData = {
  "@context": "https://schema.org",
  "@graph": [
    organization,
    { "@type": "WebSite", "@id": `${SITE_URL}/#website`, name: SITE_NAME, url: SITE_URL, description, inLanguage: "en", publisher: { "@id": organization["@id"] } },
    {
      "@type": "Dataset",
      "@id": `${SITE_URL}/#dataset`,
      name: "scraping bench: scraping APIs for AI agents",
      description: `Scrape (${dayText(v3.run.firstWindowAt)}): ${v3Scored} scraping APIs on ${v3.summary.fairness.rawTasks} real pages, each answer checked by script against the site's live API, with default and recommended settings, agent mode, latency, errors and cost.`,
      url: `${SITE_URL}${V3_PATH}`,
      version: v3.runId,
      dateModified: v3.run.lastWindowAt,
      license: "https://opensource.org/licenses/MIT",
      isAccessibleForFree: true,
      creator: AUTHOR_PERSON,
      publisher: { "@id": organization["@id"] },
    },
  ],
};

/* Written sections around the charts, so people and answer engines can read the results without the charts. */

const Prose = ({ children }: { children: React.ReactNode }) => <div className="max-w-3xl space-y-4 text-base text-pretty text-neutral-8">{children}</div>;

function Links({ links }: { links: readonly HomeLink[] }) {
  return (
    <p className="flex flex-wrap gap-x-4 gap-y-1.5 text-sm">
      {links.map((l) =>
        l.href.startsWith("/") ? (
          <TextLink key={l.href} href={l.href}>
            {l.label}
          </TextLink>
        ) : (
          <a key={l.href} href={l.href} className="text-foreground underline decoration-neutral-6 decoration-dotted underline-offset-4 hover:decoration-foreground">
            {l.label}
          </a>
        ),
      )}
    </p>
  );
}

/** The scrape result in words, from the board: the top score, who shares it, and everyone else at their best config. */
const ranked = boardRows(v3).flatMap((r) => (r.best ? [{ ...r, best: r.best }] : []));
const figure = (r: BoardRow & { best: NonNullable<BoardRow["best"]> }): string => `${providerName(r.id)} ${pct(r.best.raw.rate)} (${r.config})`;
function scrapeVerdict(): string {
  const [first] = ranked;
  if (!first) return "";
  const top = ranked.filter((r) => r.best.raw.rate === first.best.raw.rate);
  const rest = ranked.slice(top.length);
  const pages = first.best.raw.successes === first.best.raw.tasks ? `all ${first.best.raw.tasks}` : `${first.best.raw.successes} of ${first.best.raw.tasks}`;
  const lead = `${listText(top.map((r) => `${providerName(r.id)} (${r.config})`))} had every answer in the response on ${pages} real pages.`;
  return rest.length ? `${lead} Then ${listText(rest.map(figure))}, each at its best documented config.` : lead;
}

/** One row of the short answer: the track on the left, its verdict on the right, as AI Sandbox Bench lays out its method list. */
function AnswerRow({ href, label, meta, children }: { href: string; label: string; meta: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1 px-4 py-4 sm:px-6 md:grid-cols-[12rem_1fr] md:gap-8">
      <dt className="text-base font-medium">
        {href.startsWith("#") ? (
          <a href={href} className="text-foreground underline decoration-neutral-6 decoration-dotted underline-offset-4 hover:decoration-foreground">
            {label}
          </a>
        ) : (
          <TextLink href={href}>{label}</TextLink>
        )}
        <span className="mt-0.5 block text-xs font-normal text-neutral-7">{meta}</span>
      </dt>
      <dd className="max-w-3xl text-base text-pretty text-neutral-8">{children}</dd>
    </div>
  );
}

function ShortAnswer() {
  return (
    <section id="short-answer" aria-labelledby="short-answer-title" className="scroll-mt-4 pt-12 md:pt-16">
      <SectionTitle id="short-answer-title">The short answer</SectionTitle>
      <dl className="surface mt-6 py-2">
        <AnswerRow href={V3_PATH} label="Scrape" meta={`${shortDay(v3.run.firstWindowAt)}, ${ranked.length} providers, ${v3.summary.fairness.rawTasks} pages`}>
          {scrapeVerdict()}
        </AnswerRow>
        {v3Tracks.map((t) => (
          <AnswerRow key={t.track} href={`#${t.track}-raw`} label={trackLabel(t)} meta={`${campaignShortDay(t)}, ${rankedProviders(t).length} ranked, ${t.sharedTasks} tasks`}>
            {trackVerdict(t)}
          </AnswerRow>
        ))}
      </dl>
    </section>
  );
}

/** "Nov 25", for the scrape run's labels beside the tracks' campaign days. */
const shortDay = (iso: string): string => new Date(iso).toLocaleDateString("en-US", { day: "numeric", month: "short", timeZone: "UTC" });

/* The hero, as on AI Sandbox Bench: the title and what the site is on the left, the newest update on the right. */

/** Every provider with a ranked row on any track, scrape included. */
const providerCount = new Set([...ranked.map((r) => r.id), ...v3Tracks.flatMap((t) => rankedProviders(t).map((p) => p.provider))]).size;
const trackNames = ["scrape", ...v3Tracks.map((t) => trackLabel(t).toLowerCase())];
const lastDay = v3Tracks.map(campaignShortDay).at(-1) ?? shortDay(v3.run.firstWindowAt);

const QUIET_LINK = "underline decoration-neutral-6 decoration-dotted underline-offset-4 hover:text-foreground hover:decoration-foreground";

function Hero() {
  return (
    <div className="grid gap-6 pt-3 pb-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] lg:gap-12 lg:pt-12 lg:pb-8">
      <div className="flex flex-col">
        <h1 className="text-4xl font-medium text-balance sm:text-5xl">Scraping APIs, measured</h1>
        <p className="mt-3 max-w-[40ch] text-2xl text-pretty">
          Independent benchmarks of web data APIs for AI agents: {listText(trackNames)}, checked by script.
        </p>
        <p className={`mt-3 flex flex-wrap gap-x-4 gap-y-1 text-neutral-7 text-sm`}>
          <span>
            {providerCount} APIs, {trackNames.length} tracks
          </span>
          <span>
            {shortDay(v3.run.firstWindowAt)} – {lastDay}, 2026
          </span>
          <span>No model does the grading</span>
        </p>
        <p className={`mt-2 text-neutral-7 text-sm`}>
          <a href={AUTHOR.url} className={QUIET_LINK}>
            By Leo ({AUTHOR.handle})
          </a>
          <span aria-hidden="true"> · </span>
          <a href={REPO} className={QUIET_LINK}>
            Source on GitHub
          </a>
        </p>
      </div>
      <LatestUpdate />
    </div>
  );
}

function UpdateHead({ update }: { update: Update }) {
  return (
    <>
      <span className="text-xs font-medium text-brand">Update · {updateDay(update)}</span>
      <span className="flex items-start justify-between gap-3 text-base leading-6 font-medium">
        <span className="group-hover:underline group-hover:decoration-neutral-6 group-hover:underline-offset-4">{update.title}</span>
        <ArrowUpRight aria-hidden className="mt-0.5 size-4 shrink-0 text-neutral-7 group-hover:text-foreground" />
      </span>
    </>
  );
}

/** The newest update beside the title, title only, so the tiles stay above the fold. The full list sits under the results. */
function LatestUpdate() {
  const [u] = UPDATES;
  return (
    <section aria-labelledby="latest-update-title" className="flex flex-col gap-1 lg:pt-2">
      <h2 id="latest-update-title" className="sr-only">
        Latest update
      </h2>
      <a href={u.href} className="group focus-ring flex flex-col gap-1 rounded-sm">
        <UpdateHead update={u} />
      </a>
      <a href={UPDATES_PATH} className={`self-start py-1 text-neutral-7 text-sm ${QUIET_LINK}`}>
        All updates
      </a>
    </section>
  );
}

/** The newest three updates, each with its summary, after the results. */
function LatestUpdates() {
  return (
    <section id="updates" aria-labelledby="updates-title" className="scroll-mt-4 pt-12 md:pt-16">
      <SectionTitle id="updates-title">Latest updates</SectionTitle>
      <div className="mt-4 grid gap-6 md:grid-cols-3">
        {UPDATES.slice(0, 3).map((u) => (
          <a key={u.title} href={u.href} className="group focus-ring flex flex-col gap-1 rounded-sm">
            <UpdateHead update={u} />
            <span className={`text-pretty text-neutral-7 text-sm`}>{u.text}</span>
          </a>
        ))}
      </div>
      <a href={UPDATES_PATH} className={`mt-3 inline-block py-1 text-neutral-7 text-sm ${QUIET_LINK}`}>
        All updates
      </a>
    </section>
  );
}

/** One headline tile: a chart's best figure and every provider with exactly that value, from that chart's own rows. */
type Tile = { href: string; label: string; best: [BarRow, ...BarRow[]] };

/**
 * The top row of a chart (already ranked best first), plus any row with exactly the same value. Rows that only round to
 * the same printed figure are not a tie, so they stay off the tile. Controls never count.
 */
function tile(href: string, label: string, rows: readonly BarRow[]): Tile[] {
  const [lead, ...rest] = rows.filter((r) => r.sub !== "control");
  return lead ? [{ href, label, best: [lead, ...rest.filter((r) => r.value === lead.value)] }] : [];
}

/**
 * The headline row under the hero, one tile per scrape chart, as on AI Sandbox Bench. Each figure is the top row of the
 * chart the tile opens; every provider that prints that same figure is listed with its config.
 */
function StatStrip() {
  const charts = scrapeCharts(v3);
  const tiles = [
    ...tile("#answers", "Answers in response", charts.answers),
    ...tile("#done", "Tasks done", charts.done),
    ...tile("#cost", "Cheapest task", charts.cost),
    ...tile("#time", "Fastest call", charts.time),
    ...tile("#errors", "Fewest errors", charts.errors),
  ];
  return (
    <section aria-labelledby="leaders">
      <h2 id="leaders" className="pb-3 text-sm text-neutral-7">
        Scrape leaders, {v3.summary.fairness.rawTasks} real pages
      </h2>
      <ul className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        {tiles.map((t) => (
          <li key={t.href} className="last:odd:col-span-2 lg:last:odd:col-span-1">
            <a href={t.href} className="surface surface-link group focus-ring flex h-full flex-col px-4 py-3">
              <span className="flex items-start justify-between gap-2 text-sm text-neutral-7">
                {t.label}
                <ArrowUpRight aria-hidden className="mt-0.5 size-4 shrink-0 group-hover:text-foreground" />
              </span>
              <span className="mt-2 font-mono text-2xl tabular-nums sm:text-4xl">{t.best[0].text}</span>
              <span className="mt-auto space-y-1.5 pt-2">
                {t.best.map((r) => (
                  <span key={r.id} className="block min-w-0">
                    <span className="flex min-w-0 items-start gap-2 text-sm font-medium" style={{ color: colorOf(r.id) }}>
                      <span aria-hidden="true" className="mt-1.5 size-2 shrink-0 rounded-[2px]" style={{ background: colorOf(r.id) }} />
                      <span className="min-w-0 break-words">{r.label}</span>
                    </span>
                    <span className="block text-xs text-pretty text-neutral-7">{r.extra}</span>
                  </span>
                ))}
              </span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

function About() {
  return (
    <>
      <Section title="How to pick a provider" id="pick">
        <Prose>
          <p>Each track is scored on its own and there is no overall ranking, so start from what your agent needs to do.</p>
        </Prose>
        <div className="mt-6 grid gap-3 md:grid-cols-2">
          <section aria-labelledby="pick-scrape" className="surface space-y-3 p-4 sm:p-6">
            <h3 id="pick-scrape" className="text-base font-medium text-balance">
              Reading one page you already have the URL for <span className="font-normal text-neutral-7">{shortDay(v3.run.firstWindowAt)}</span>
            </h3>
            <p className="text-sm text-pretty text-neutral-7">Your agent knows the page and needs facts from it.</p>
            <p className="text-base text-pretty">{scrapeVerdict()}</p>
            <Links
              links={[
                { href: V3_PATH, label: "Full scrape results" },
                ...ranked
                  .filter((r) => r.best.raw.rate === ranked[0]?.best.raw.rate)
                  .flatMap((r) => {
                    const p = providerById(r.id);
                    return p ? [{ href: `/providers/${p.slug}`, label: p.label }] : [];
                  }),
              ]}
            />
          </section>
          {v3Tracks.map((t) => (
            <section key={t.track} aria-labelledby={`pick-v3-${t.track}`} className="surface space-y-3 p-4 sm:p-6">
              <h3 id={`pick-v3-${t.track}`} className="text-base font-medium text-balance">
                {trackLabel(t)} <span className="font-normal text-neutral-7">{campaignShortDay(t)}</span>
              </h3>
              <p className="text-base text-pretty">{trackVerdict(t)}</p>
              <Links links={[{ href: `#${t.track}-raw`, label: `${trackLabel(t)} charts` }]} />
            </section>
          ))}
        </div>
      </Section>

      <LatestUpdates />

      <Section title="How it's measured" id="how">
        <Prose>
          <p>
            Each provider becomes the only tool of the same agent ({MODEL}, same prompt, same limits), which has to return specific facts: a package version, a page&apos;s
            heading, every URL in a docs section. A script compares each answer with a key taken from official sources, and a task passes only if every field matches within
            the limits. No model grades anything, and every task, the grader and every result row are on <a className="text-foreground underline decoration-neutral-6 decoration-dotted underline-offset-4 hover:decoration-foreground" href={REPO}>GitHub</a>.
          </p>
        </Prose>
        <div className="mt-4">
          <Links links={[{ href: "/methodology", label: "Full methodology" }, { href: "/faq", label: "FAQ" }]} />
        </div>
      </Section>

      <Section title="What wasn't tested" id="caveats">
        <Prose>
          <p>
            Scrape didn&apos;t test {listText(v3.providers.filter((p) => p.status === "not-run").map((p) => p.name))}, so it has no numbers for them. Each track&apos;s tab lists who
            didn&apos;t run there and why. Everything ran from one server.
          </p>
        </Prose>
      </Section>
    </>
  );
}

/** The home page's sections, for the header bar. */
const HOME_SECTIONS = [
  { href: "#results", label: "Results" },
  { href: "#provider-tracks", label: "Provider tracks" },
  { href: "#short-answer", label: "Short answer" },
  { href: "#pick", label: "How to pick" },
  { href: "#updates", label: "Updates" },
  { href: "#how", label: "Method" },
  { href: "#caveats", label: "Not tested" },
];

export default function Home() {
  return (
    <div className="mx-auto max-w-[90rem] px-4 sm:px-6">
      <JsonLd data={structuredData} />
      <SiteHeader sections={HOME_SECTIONS} />
      <main>
        <Hero />
        <StatStrip />
        <HomeResults
          tabs={[
            { id: "scrape", label: "Scrape", sub: `${v3.summary.fairness.rawTasks} pages`, view: <V3ScrapeView data={v3} /> },
            ...v3Tracks.map((t) => ({ id: t.track, label: trackLabel(t), sub: `${t.sharedTasks} tasks`, view: <V3TrackView track={t} /> })),
          ]}
          planned={PLANNED_TRACKS}
          summary={
            <>
              <ProviderTracks />
              <ShortAnswer />
            </>
          }
          about={<About />}
        />
      </main>
      <SiteFooter runLine={false} />
    </div>
  );
}
