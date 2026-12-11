"use client";

/*
 * Reference: existing web-bench statistical plate, keeping its compact charts.
 * Palette: existing dark neutral surfaces and provider OKLCH colors; no new surfaces.
 * Type: Geist and Geist Mono, as on AI Sandbox Bench.
 * Layout: retained track tabs and interval bars, with full/core scope directly above results.
 * Signature: site-clustered interval whiskers and dithered provider colors.
 * Avoiding: decorative cards, invented data, and hidden population differences.
 * Direction: AI Sandbox Bench's layout (opencoredev/sandbox-bench): black page, raised cards, Geist, ranked columns.
 * New here: each track is one tab, success bars carry a 95% interval whisker, and the two controls (model alone,
 * correct page handed over) sit in grey among the providers so the floor and ceiling are read in place.
 */

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Bars } from "@/components/bench/charts";
import { TaskDiagram } from "@/components/bench/diagram";
import { EfficiencySection } from "@/components/bench/efficiency";
import { UseCases } from "@/components/bench/use-cases";
import { trackRows } from "@/lib/rows";
import { editionOf } from "@/lib/results";
import type { Edition, Results, Track } from "@/lib/results";
import { notTestedText } from "@/lib/site";
import { SectionTitle } from "@/components/site/section-title";
import { cn } from "@/lib/utils";


/** Caveats that belong next to one track's charts. */
const NOTES: Partial<Record<Track["id"], string>> = {
  search:
    "5 of the 60 tasks have two defensible answers: three founding years where Wikidata differs from the year most sources give, and two releases just after midnight UTC that providers dated in US time. Dropping them, or accepting both answers, moves Firecrawl to 92% at most and changes no provider's place.",
  scrape:
    "Spider refused our test site because its filter flags the workers.dev domain; it scraped all 10 PyPI pages correctly. Firecrawl's tuned run hit its free plan's 10 requests a minute, which is why it scores lower than its default.",
  crawl: "Only 10 tasks. Firecrawl's time includes waiting out its free-plan rate limit.",
};

/** Where each track's tasks come from, printed under the diagram. */
const SOURCES: Record<Track["id"], string> = {
  search: "Answer keys come from npm, PyPI, crates.io, GitHub releases, Wikidata and SEC filings.",
  scrape: "50 pages on our own test site, including JavaScript, PDFs, tabs and missing answers, plus 10 project pages on PyPI.",
  map: "8 sections of our test site, built fresh for this run so nobody could have indexed it, plus 7 sections of real docs for Typer, Ruff, MkDocs and HTTPX.",
  crawl: "7 sections of our test site plus 3 real docs sites.",
};

/** v2's tasks. Counts are from results/campaign-v2/test-*.json and core-*.json. */
const V2_SOURCES: Record<Track["id"], string> = {
  scrape:
    "The core is 38 real pages from 36 sites plus 2 pages on our own JavaScript test site. The full set froze 296 real pages from 39 real sites, mostly docs (Astral, Astro, Docker, Polars, Scrapy, FastAPI, Vite and more) plus PyPI project pages, and 4 pages on our JavaScript test site.",
  search: "All real web. Answer keys come from official package registries, GitHub releases, Wikidata, SEC filings and live docs pages, across 52 sites.",
  map: "All real web. The core is one docs section on each of 15 sites; the full set has 60 sections on those 15 sites. Each section's sitemap matches a breadth-first crawl exactly.",
  crawl: "All real web. The core is 12 docs sections on 12 sites; the full set has 40 sections on 15 sites. Each section's sitemap matches a breadth-first crawl exactly.",
};

/** The pill segmented control AI Sandbox Bench uses for its machine switch; the selected option sits on a lighter fill. */
const SEGMENT =
  "focus-ring flex h-10 shrink-0 items-center rounded-[0.4rem] px-3 text-base whitespace-nowrap text-neutral-7 hover:text-foreground aria-checked:bg-neutral-3 aria-checked:text-foreground aria-[current=page]:bg-neutral-3 aria-[current=page]:text-foreground";

/** The runs as one segmented control of plain links, on the old v1 page only; the home page is one benchmark. */
export function RunSwitch({ current }: { current?: "v3" | "v2" | "v1" }) {
  const runs = [
    { id: "v3", href: "/", label: "v3", sub: "latest" },
    { id: "v1", href: "/v1", label: "v1", sub: "earlier" },
  ] as const;
  return (
    <nav aria-label="Benchmark run" className="surface flex gap-1 p-1">
      {runs.map((r) => (
        <a key={r.id} href={r.href} aria-current={r.id === current ? "page" : undefined} className={cn(SEGMENT, "flex-1 justify-center")}>
          {r.label}
          <span className="ml-1.5 text-xs text-neutral-7">{r.sub}</span>
        </a>
      ))}
    </nav>
  );
}

type Heading = "h2" | "h3";

function HowItRuns({ track, heading: H }: { track: Track; heading: Heading }) {
  return (
    <section className="surface p-4 sm:p-6">
      <H className="text-base font-medium">How a {track.label.toLowerCase()} task runs</H>
      <figure className="mt-6">
        <TaskDiagram track={track} layout="wide" className="hidden w-full md:block" />
        <TaskDiagram track={track} layout="tall" className="mx-auto w-full max-w-sm md:hidden" />
        <figcaption className="mt-6 max-w-3xl text-sm text-pretty text-neutral-7">
          {track.population ? `${track.tasks} core tasks from ${track.population.coreClusters} sites; the full set has ${track.population.fullTasks} tasks from ${track.population.fullClusters} sites. ` : `${track.tasks} tasks. `}{track.population ? V2_SOURCES[track.id] : SOURCES[track.id]}{track.population ? " The diagram is an example task, not a real one." : ""}
        </figcaption>
      </figure>
    </section>
  );
}


const ARROW_STEPS: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

/**
 * The track tabs as a radio group: one tab stop, arrow keys move the choice. Two to a row on phones, with each sub-label
 * under its name, so every option stays on screen. `wide` (the home page's tracks) wraps onto more rows as tracks are
 * added, so a new track never needs a layout change.
 */
export function Chips({ label, options, value, onChange, wide = false }: { label: string; options: readonly { id: string; label: string; sub?: string }[]; value: string; onChange: (id: string) => void; /** Many options: three to a row, stacked, until the widest screens. */ wide?: boolean }) {
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const at = options.findIndex((o) => o.id === value);
    const step = ARROW_STEPS[e.key];
    const next = e.key === "Home" ? 0 : e.key === "End" ? options.length - 1 : step === undefined ? -1 : (at + step + options.length) % options.length;
    const option = options[next];
    if (!option) return;
    e.preventDefault();
    onChange(option.id);
    e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]')[next]?.focus({ preventScroll: true });
  };
  return (
    <div role="radiogroup" aria-label={label} onKeyDown={onKeyDown} className={cn("surface grid gap-1 p-1", wide ? "grid-cols-3 xl:inline-flex xl:max-w-full xl:flex-wrap" : "grid-cols-2 sm:inline-flex")}>
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          role="radio"
          aria-checked={o.id === value}
          tabIndex={o.id === value ? 0 : -1}
          onClick={() => onChange(o.id)}
          className={cn(SEGMENT, wide ? "max-xl:h-auto max-xl:flex-col max-xl:items-start max-xl:py-1.5 max-xl:whitespace-normal" : "max-sm:h-auto max-sm:flex-col max-sm:items-start max-sm:py-1.5 max-sm:whitespace-normal")}
        >
          {o.label}
          {o.sub ? <span className={cn("text-xs text-neutral-7", wide ? "xl:ml-1.5" : "sm:ml-1.5")}>{o.sub}</span> : null}
        </button>
      ))}
    </div>
  );
}

/**
 * Sets `--tabs-h` on the tabs' region to the sticky tabs' rendered height, so anchors and focused controls in the region
 * scroll clear of them (globals.css, `.under-tabs`) however the tabs wrap.
 */
function useStickyHeight() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    const region = el?.parentElement;
    if (!el || !region) return;
    const observer = new ResizeObserver(() => region.style.setProperty("--tabs-h", `${el.offsetHeight}px`));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return ref;
}

/** After a tab change from the pinned tabs, the region's top comes back into view, so the new tab starts at its beginning. */
function revealRegion(tabs: React.RefObject<HTMLDivElement | null>) {
  const region = tabs.current?.parentElement;
  if (region && region.getBoundingClientRect().top < 0) region.scrollIntoView();
}

/** Keeps the track tabs in reach under the sticky header while the charts scroll; on short screens they scroll away. */
const STICKY_TABS = "sticky top-[3.75rem] z-30 -mx-4 mt-4 bg-background px-4 py-2 sm:-mx-6 sm:px-6 [@media(max-height:32rem)]:static";

/** One chart in a raised card, titled the way AI Sandbox Bench titles its charts: a name, then a quiet line on what it measures. */
export function Chart({ id, title, note, heading: H = "h2", children, className = "" }: { id?: string; title: string; note: string; heading?: Heading; children: React.ReactNode; className?: string }) {
  return (
    <section id={id} tabIndex={id ? -1 : undefined} className={cn("surface min-w-0 scroll-mt-32 p-4 outline-none sm:scroll-mt-16 sm:p-6", className)}>
      <H className="text-base font-medium">{title}</H>
      <p className="mt-1 max-w-3xl text-xs text-pretty text-neutral-7">{note}</p>
      <div className="mt-4">{children}</div>
    </section>
  );
}


/**
 * One track's diagram, charts and notes. `withLink` adds a link to the track's own page, for the home page tabs.
 * `heading` is h3 under the home page's Results heading and h2 on a track's own page.
 */
export function TrackView({ track, withLink = false, heading: H = "h2" }: { track: Track; withLink?: boolean; heading?: Heading }) {
  const { success, cost, time, raw, coverage, tuned } = trackRows(track);
  const titled = track.providers.flatMap((p) => (p.titles ? [{ label: p.label, ...p.titles }] : []));

  return (
    <>
      <div className="pt-6" />
      <div className="space-y-4">
      <Chart heading={H} title="Tasks done" note={cost.length ? "every answer correct, checked by script, with the cost of each finished task" : "every answer correct, checked by script"}>
        <Bars rows={success} empty="No results." scaleMax={1} />
        <div className="max-w-3xl">
          {track.id === "scrape" && track.providers.some((p) => p.id === "jina") ? <p className="text-xs text-pretty text-neutral-7">Jina Reader&apos;s score is under a 5,000-token rejecting budget. This track mostly tests docs headings and structure, not general extraction.</p> : null}
        </div>
      </Chart>

      {cost.length > 0 ? <Chart heading={H} title="Cost per finished task" note="all API and model spend, failures included, divided by tasks done">
        <Bars rows={cost} empty="No costs." />
      </Chart> : null}

      {time.length > 0 ? <Chart heading={H} title="Time per finished task" note="median, lower is better">
        <Bars rows={time} empty="No timings." />
      </Chart> : null}

      {raw.length > 0 ? (
        <Chart heading={H} title="Answer in the provider's response" note="checked by script on everything the provider returned, no model. An upper bound: it can't tell a heading from a menu link or a page title with the same words">
          <Bars rows={raw} empty="No results." scaleMax={1} />
        </Chart>
      ) : null}

      {coverage.length > 0 ? (
        <Chart heading={H} title="How much of the page came through" note="share of 8 sentences, sampled from each page's own text, found in the provider's response. The size after each bar is the median response">
          <Bars rows={coverage} empty="No coverage results." scaleMax={1} />
        </Chart>
      ) : null}

      {/* Stored-response sizes exist only for v2's scrape runs; v1 tracks have no population. */}
      {track.id === "scrape" && track.population ? <EfficiencySection heading={H} /> : null}

      {titled.length > 0 ? (
        <div className="surface p-4 sm:p-6">
          <H className="text-base font-medium">Page titles</H>
          <p className="mt-1.5 max-w-prose text-sm text-pretty text-muted-foreground">
            Titles don&apos;t decide the crawl score. This compares the title each provider returned with the page&apos;s HTML title, for every expected page it found.
          </p>
          <div className="overflow-x-auto">
            <table className="mt-5 w-full text-left text-xs tabular-nums sm:text-sm">
              <thead>
                <tr>
                  <th className="py-3 pr-3 font-medium sm:pr-4">Provider</th>
                  <th className="pr-3 font-medium sm:pr-4">Exact title</th>
                  <th className="font-medium">Page name in the title</th>
                </tr>
              </thead>
              <tbody>
                {titled.map((t) => (
                  <tr key={t.label} className="border-t border-border">
                    <td className="py-3 pr-3 sm:pr-4">{t.label}</td>
                    <td className="pr-3 sm:pr-4">{t.exact} of {t.expected}</td>
                    <td>{t.loose} of {t.expected}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}


      {track.population?.comparisons.length ? (
        <details className="surface p-4 sm:p-6">
          <summary className="focus-ring cursor-pointer rounded-sm text-base font-medium">Every provider against the top scorer</summary>
          <p className="mt-4 max-w-prose text-sm text-pretty text-muted-foreground">Compared with {track.population.comparisons[0]?.reference}, the top scorer on these tasks. Gaps are in percentage points, negative when the provider finished fewer tasks. The 95% range counts tasks from the same site as one group.</p>
          <div className="overflow-x-auto">
            <table className="mt-5 w-full text-left text-xs tabular-nums sm:text-sm">
              <thead><tr><th className="py-3 pr-4">Provider</th><th className="pr-4">Gap</th><th className="pr-4">95% range</th><th className="pr-4">Tasks compared</th><th>Verdict</th></tr></thead>
              <tbody>{track.population.comparisons.map(d=><tr key={d.provider}><td className="py-3 pr-4">{d.provider}</td><td className="pr-4">{d.difference===null?"n/a":(d.difference*100).toFixed(1)}</td><td className="whitespace-nowrap pr-4">{d.ci.map(v=>v===null?"n/a":(v*100).toFixed(1)).join(" to ")}</td><td className="pr-4">{d.pairedTasks}</td><td>{d.resolved?"Confident gap":"Could be chance"}</td></tr>)}</tbody>
            </table>
          </div>
        </details>
      ) : null}
      {track.population?.fullScores.length ? (
        <details className="surface p-4 sm:p-6">
          <summary className="focus-ring cursor-pointer rounded-sm text-base font-medium">Results on the full task set</summary>
          <p className="mt-4 max-w-prose text-sm text-pretty text-muted-foreground">Only providers and controls that ran all {track.population.fullTasks} full-set tasks appear here. These numbers describe the larger set and don&apos;t change the charts above.</p>
          <table className="mt-5 w-full text-left text-sm tabular-nums">
            <thead><tr><th className="pb-3 font-medium">Provider</th><th className="pb-3 font-medium">Done</th><th className="pb-3 font-medium">95% range</th></tr></thead>
            <tbody>{track.population.fullScores.map(({label,score})=><tr key={label}><td className="py-2">{label}</td><td>{score.successes}/{score.tasks}</td><td>{score.ci.map(v=>v===null?"n/a":`${Math.round(v*100)}%`).join(" to ")}</td></tr>)}</tbody>
          </table>
        </details>
      ) : null}
      {tuned.length > 0 ? (
        <Chart heading={H} title="Tuned settings" note="each provider's best documented settings, frozen before the run">
          <Bars rows={tuned} empty="No tuned results." scaleMax={1} />
        </Chart>
      ) : null}

      <div>
        <HowItRuns track={track} heading={H} />
        {track.population?.exclusions.length ? <p className="pt-3 text-sm text-neutral-7">Left out of this track: {track.population.exclusions.join("; ")}</p> : null}
      </div>

      {(track.population?.notes ?? NOTES[track.id]) ? (
        <div className="surface p-4 sm:p-6">
          <p className="max-w-3xl text-xs text-pretty text-neutral-7">{track.population?.notes ?? NOTES[track.id]}</p>
        </div>
      ) : null}

      {withLink ? (
        <div className="pt-2 text-sm">
          <Link href={`/${track.id}`} className="text-foreground underline decoration-neutral-6 decoration-dotted underline-offset-4 hover:decoration-foreground">
            {track.label} results by provider, with caveats and head-to-head comparisons
          </Link>
        </div>
      ) : null}
      </div>
    </>
  );
}

/** The labels that change between v2 and v1. */
function editionCopy(edition: Edition) {
  const shared = "Same Claude Haiku 5.5 agent and limits for every provider; a script checks every answer.";
  switch (edition.kind) {
    case "v2":
      return {
        population: `${shared} Everything ran on the real web, mostly docs sites such as Astro, Docker, FastAPI and Vite, except a few scrape pages on our own JavaScript test site.`,
        intro: "",
      };
    case "v1":
      return {
        population:
          "Search was real web. Scrape was 50 tasks on our own test site plus 10 PyPI pages, and map and crawl mixed test-site sections with a few real docs sites.",
        intro: `Different tasks and providers from v2, so the two runs can't be compared to show change over time. ${shared}`,
      };
    default: {
      const _exhaustive: never = edition;
      return _exhaustive;
    }
  }
}

/** One tab of the home page's results, server-rendered by the home page. */
export type V3Tab = { id: string; label: string; sub: string; view: React.ReactNode };

/** The history-state key that remembers which home tab a history entry showed. */
const TRACK_STATE = "benchTrack";

/** Records the tab in the current history entry, keeping Next's own state and the URL. */
function saveTrack(id: string) {
  const state = window.history.state;
  if (state?.[TRACK_STATE] === id) return;
  window.history.replaceState({ ...state, [TRACK_STATE]: id }, "", window.location.href);
}

/**
 * The home page's results: one tab per track, Scrape first. `summary` and `about` follow the tabs, so the charts come
 * first. The home page supplies the main landmark, so its hero and headline tiles sit in it with the results.
 */
export function HomeResults({ tabs: options, planned, summary, about }: { tabs: readonly V3Tab[]; planned: readonly string[]; summary: React.ReactNode; about: React.ReactNode }) {
  const [tabId, setTabId] = useState<string>(options[0]?.id ?? "");
  /** The anchor a hash opened: scrolled to and focused once its tab renders. */
  const [anchor, setAnchor] = useState<{ id: string } | null>(null);
  const shownTab = useRef(tabId);
  const tabs = useStickyHeight();
  const tabKey = options.map((t) => t.id).join(" ");
  useEffect(() => {
    const ids = tabKey.split(" ");
    const [first] = ids;
    if (!first) return;
    const savedTab = (): string | undefined => {
      const saved: unknown = window.history.state?.[TRACK_STATE];
      return typeof saved === "string" && ids.includes(saved) ? saved : undefined;
    };
    /**
     * Every history entry remembers the tab it showed. An anchor missing from the page is a chart on another tab:
     * `<track>-<chart>` belongs to that track, any other to the first tab (Scrape's headline charts). Any other entry
     * gets its saved tab back, and an entry seen for the first time saves the tab on screen. A malformed fragment is
     * ignored.
     */
    const open = () => {
      let id = "";
      try {
        id = decodeURIComponent(window.location.hash.slice(1));
      } catch {
        return;
      }
      const saved = savedTab();
      if (id && !document.getElementById(id)) setTabId(ids.find((t) => id.startsWith(`${t}-`)) ?? first);
      else if (saved) setTabId(saved);
      else saveTrack(shownTab.current);
      // Scrolled to and focused after the tab renders, also when Back or Forward lands on an anchor already on the page.
      if (id) setAnchor({ id });
    };
    /** Back or Forward between two entries with the same fragment fires no hashchange, so the saved tab comes back here. */
    const restore = () => {
      const saved = savedTab();
      if (saved) setTabId(saved);
    };
    open();
    window.addEventListener("hashchange", open);
    window.addEventListener("popstate", restore);
    return () => {
      window.removeEventListener("hashchange", open);
      window.removeEventListener("popstate", restore);
    };
  }, [tabKey]);
  useEffect(() => {
    const el = anchor && document.getElementById(anchor.id);
    if (!el) return;
    el.scrollIntoView();
    el.focus({ preventScroll: true });
  }, [anchor]);
  useEffect(() => {
    shownTab.current = tabId;
    saveTrack(tabId);
  }, [tabId]);
  const tab = options.find((t) => t.id === tabId);
  return (
    <>
      <section id="results" aria-labelledby="results-title" className="under-tabs scroll-mt-4 pt-12 md:pt-16">
        <SectionTitle id="results-title" focusable>
          Results
        </SectionTitle>
        <div ref={tabs} className={STICKY_TABS}>
          <Chips
            label="Track"
            wide
            value={tabId}
            onChange={(id) => {
              setTabId(id);
              revealRegion(tabs);
              // A tab change drops the fragment, so a chart link clicked afterwards always changes the hash.
              window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
            }}
            options={options.map(({ id, label, sub }) => ({ id, label, sub }))}
          />
        </div>
        <p className="pt-2 text-sm text-pretty text-neutral-7">
          Next agent tracks: {planned.join(", ")}. Per-provider extraction and JS rendering probes are in{" "}
          <a href="#provider-tracks" className="text-foreground underline decoration-neutral-6 decoration-dotted underline-offset-4 hover:decoration-foreground">
            Provider tracks
          </a>{" "}
          below.
        </p>
        {tab?.view}
      </section>
      {summary}
      {about}
    </>
  );
}

/** `summary` and `about` follow the track tabs, so the charts come first. */
export function BenchPage({ results, summary, about }: { results: Results; summary?: React.ReactNode; about?: React.ReactNode }) {
  const { tracks } = results;
  const [trackId, setTrackId] = useState<string>(tracks[0]?.id ?? "scrape");
  const tabs = useStickyHeight();
  const track = tracks.find((t) => t.id === trackId) ?? tracks[0];
  if (!track) return null;
  const providerCount = new Set(tracks.flatMap((t) => t.providers.map((p) => p.id))).size;
  const edition = editionOf(results);
  const copy = editionCopy(edition);
  const ranOn = new Date(results.generatedAt).toLocaleDateString("en-US", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

  return (
    <>
      <div className="flex pt-6 xl:hidden">
        <RunSwitch current={edition.kind} />
      </div>
      <h1 className="max-w-4xl pt-6 pb-4 text-4xl font-medium text-balance md:text-5xl">
        {providerCount} scraping and web data APIs for AI agents, graded on whether the job got done
      </h1>
      <p className="max-w-3xl pb-3 text-base text-pretty text-neutral-7">{edition.kind === "v2" ? "Same agent, same limits for every provider. A script checks every answer." : copy.population}</p>
      {edition.kind === "v2" ? (
        <p className="max-w-3xl pb-3 text-base text-pretty text-neutral-7">
          v2 tests docs content and registry facts on the live web, at each provider&apos;s default settings. It doesn&apos;t test anti-bot protected sites or JavaScript-heavy apps.{" "}
          <Link href="/methodology#scope" className="text-foreground underline decoration-neutral-6 decoration-dotted underline-offset-4 hover:decoration-foreground">
            What v2 tests
          </Link>
        </p>
      ) : null}
      {copy.intro ? <p className="max-w-3xl pb-6 text-base text-pretty text-neutral-7">{copy.intro}</p> : <div className="pb-3" />}
      {edition.kind === "v2" ? <UseCases /> : null}

      <main>
        <div className="under-tabs">
          <div ref={tabs} className={STICKY_TABS}>
            <Chips
              label="Track"
              value={track.id}
              onChange={(id) => {
                setTrackId(id);
                revealRegion(tabs);
              }} options={tracks.map((t) => ({ id: t.id, label: t.label, sub: `${t.tasks} tasks` }))} />
          </div>
          <TrackView key={track.id} track={track} withLink={edition.kind === "v2"} />
        </div>
        {summary}
        {about}
      </main>

      {/* This edition's own run; the site footer below names the headline run. */}
      <p className="flex flex-wrap justify-between gap-2 pt-10 text-xs text-neutral-7">
        <span>
          Run {results.runId}, {ranOn}, all from one server
        </span>
        <span>{notTestedText(results)}</span>
      </p>
    </>
  );
}
