"use client";

/*
 * Reference: the existing scrape track plate (bench-page.tsx, charts.tsx): dark neutral surface, hairline rules, tabular numbers.
 * Palette: the site's tokens only; each provider keeps its colour from lib/colors for the article part of its bar.
 * Type: IBM Plex Sans and Mono as set by the site; tabular numerals for every figure.
 * Layout: one plain sentence, then a provider table whose middle column splits each response into article and extra text.
 * Signature: the split bar: solid provider colour for the estimated article text, a grey hatch for everything else sent.
 * Avoiding: cards, badges, a "winner" crown on the smallest response, and estimates shown without a mark.
 */

import Link from "next/link";
import { useState } from "react";
import { colorOf } from "@/lib/colors";
import {
  approxCents,
  approxTokens,
  articleShare,
  closeGroup,
  contentCompleteness,
  efficiency,
  failedFirstCalls,
  failureNote,
  formatCoverage,
  formatMs,
  formatRatio,
  leanVerdict,
  RUN_DATES,
} from "@/lib/efficiency";
import type { EfficiencyProvider } from "@/lib/efficiency";
import { listText } from "@/lib/catalog";
import { MODEL } from "@/lib/site";
import { cn } from "@/lib/utils";

const SORTS = {
  noise: { label: "Least extra text", better: "lower", of: (p: EfficiencyProvider) => p.quality.medianNoiseRatio },
  tokens: { label: "Fewest tokens", better: "lower", of: (p: EfficiencyProvider) => p.volume.medianTokensEstimate },
  coverage: { label: "Most of the page found", better: "higher", of: (p: EfficiencyProvider) => p.quality.coverageMean },
  cost: { label: "Lowest token cost", better: "lower", of: (p: EfficiencyProvider) => p.volume.medianInputUsdPerPage },
  agent: { label: "Most tasks done", better: "higher", of: (p: EfficiencyProvider) => p.accuracy.agentSuccesses },
} as const;
type SortKey = keyof typeof SORTS;
const isSortKey = (v: string): v is SortKey => Object.hasOwn(SORTS, v);

const sorted = (key: SortKey) => {
  const { better, of } = SORTS[key];
  return [...efficiency.providers].sort((a, b) => (better === "lower" ? of(a) - of(b) : of(b) - of(a)) || a.label.localeCompare(b.label));
};

/** The mark beside every estimated heading. */
const Est = () => <span className="text-xs font-normal text-muted-foreground"> est.</span>;

const HATCH = "repeating-linear-gradient(135deg, color-mix(in oklch, var(--muted-foreground) 55%, transparent) 0 1.5px, transparent 1.5px 5px)";

/**
 * One response as a bar on a shared scale: its length is the median tokens sent, the article part in the provider's colour
 * is the median page's share of article text, and the rest is hatched.
 */
function SplitBar({ p, max }: { p: EfficiencyProvider; max: number }) {
  const returned = p.quality.medianReturnedTokensEstimate;
  const width = max > 0 ? (returned / max) * 100 : 0;
  const share = articleShare(p) * 100;
  return (
    <span aria-hidden="true" className="relative block h-3 w-full">
      <span className="absolute inset-y-0 left-0 flex overflow-hidden rounded-[2px]" style={{ width: `${Math.max(width, 1)}%` }}>
        <span className="h-full shrink-0" style={{ width: `${share}%`, background: colorOf(p.id) }} />
        <span className="h-full flex-1" style={{ backgroundImage: HATCH }} />
      </span>
    </span>
  );
}

/** The bar's share in words, then the two medians under it, which come from different pages and don't divide to the share. */
const usefulText = (p: EfficiencyProvider) => {
  const pages = p.quality.usefulSharePages < p.quality.pages ? ` (${p.quality.usefulSharePages} pages)` : "";
  return `Median page ${Math.round(articleShare(p) * 100)}% article${pages}. Medians: ${approxTokens(p.quality.medianUsefulTokensEstimate)} of ${approxTokens(p.quality.medianReturnedTokensEstimate)} tokens.`;
};

const COMPLETENESS = { complete: null, partial: "misses part of the page", "no-ok-pages": "no successful first call" } as const;

function Name({ p }: { p: EfficiencyProvider }) {
  const missing = COMPLETENESS[contentCompleteness(p).kind];
  const failed = failureNote(p);
  return (
    <>
      <span className="font-medium" style={{ color: colorOf(p.id) }}>
        {p.label}
      </span>
      {missing ? <span className="mt-0.5 block text-xs font-normal text-muted-foreground">{missing}</span> : null}
      {failed ? <span className="mt-0.5 block text-xs font-normal text-muted-foreground">{failed}</span> : null}
    </>
  );
}

/** The denominator under a column heading. */
const Pages = ({ n }: { n: number }) => <span className="block text-xs text-muted-foreground">{n} pages</span>;

function HeaderCell({ id, sort, onSort, children, className }: { id: SortKey; sort: SortKey; onSort: (k: SortKey) => void; children: React.ReactNode; className?: string }) {
  const active = id === sort;
  return (
    <th scope="col" aria-sort={active ? (SORTS[id].better === "lower" ? "ascending" : "descending") : "none"} className={cn("py-2 pr-4 align-bottom font-normal", className)}>
      <button
        type="button"
        onClick={() => onSort(id)}
        className={cn(
          "-mx-1 rounded-sm px-1 py-0.5 text-left outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-foreground/40",
          active ? "text-foreground" : "text-muted-foreground hover:text-foreground",
        )}
      >
        {children}
        <span aria-hidden="true" className={cn("ml-1 inline-block w-2", active ? "opacity-100" : "opacity-0")}>
          {SORTS[id].better === "lower" ? "↑" : "↓"}
        </span>
      </button>
    </th>
  );
}

export function EfficiencySection({ heading: H = "h2" }: { heading?: "h2" | "h3" }) {
  const [sort, setSort] = useState<SortKey>("noise");
  const rows = sorted(sort);
  const max = Math.max(...efficiency.providers.map((p) => p.quality.medianReturnedTokensEstimate));
  const { lean, leaner, padded } = leanVerdict();
  const d = efficiency.denominators;
  const excluded = d.volumePages - d.qualityPages;
  const usage = efficiency.providers.map((p) => p.modelUsage.medianInputTokens);
  const failed = failedFirstCalls();
  const okOnlyTokens = efficiency.providers
    .filter((p) => p.volume.errorPages > 0 && p.volume.medianTokensEstimateOkOnly !== null)
    .map((p) => `${p.label} ${approxTokens(p.volume.medianTokensEstimateOkOnly ?? 0)}`);
  const fewerSharePages = efficiency.providers
    .filter((p) => p.quality.usefulSharePages < p.quality.pages)
    .sort((a, b) => b.quality.usefulSharePages - a.quality.usefulSharePages || a.label.localeCompare(b.label))
    .map((p) => `${p.quality.usefulSharePages} for ${p.label}`);
  const jina = efficiency.providers.find((p) => p.id === "jina");
  const byTime = [...efficiency.providers].sort((a, b) => (a.latency.ok.p50Ms ?? Infinity) - (b.latency.ok.p50Ms ?? Infinity) || a.label.localeCompare(b.label));
  const speed = closeGroup(efficiency.uncertainty.speed);
  const speedLeader = speed?.leaders[0];

  return (
    <section id="efficiency" aria-labelledby="efficiency-title" className="scroll-mt-20 border-t border-border py-10">
      <H id="efficiency-title" className="text-base font-medium">
        Article text vs extra text <span className="ml-1 text-sm font-normal text-muted-foreground">what the agent pays to read on the median page</span>
      </H>
      <div className="mt-4 max-w-prose space-y-3 text-base text-pretty">
        <p>An agent pays for every token a scrape sends back: the article it asked for, plus any menus, sidebars and footers that came with it.</p>
        {lean ? (
          <p className="text-sm text-muted-foreground">
            {lean.label} sent about {formatRatio(lean.quality.medianNoiseRatio)} the article&apos;s size and still found {formatCoverage(lean.quality.coverageMean)} of it.{" "}
            {padded?.leaders[0]
              ? `${listText(padded.leaders.map((p) => p.label))} sent the most, ${formatRatio(padded.leaders[0].quality.medianNoiseRatio)}${
                  padded.unresolved.length ? `, but the gap to ${listText(padded.unresolved.map((p) => p.label))} is unresolved` : ""
                }. `
              : ""}
            {leaner.length ? `${listText(leaner.map((p) => p.label))} sent less than ${lean.label}, but missed more of the page, so a small response isn't always a lean one.` : ""}
          </p>
        ) : null}
      </div>

      <p className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden="true" className="inline-block h-2.5 w-4 rounded-[2px] bg-foreground/80" />
          Article text (est.)
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden="true" className="inline-block h-2.5 w-4 rounded-[2px]" style={{ backgroundImage: HATCH }} />
          Extra: menus, footers, links and Markdown
        </span>
        <span>≈ marks an estimate</span>
      </p>

      {/* Wide screens: one row per provider, sortable by any figure. */}
      <div className="mt-5 hidden lg:block">
        <table className="w-full text-left text-sm tabular-nums">
          <caption className="sr-only">Article text and extra text per scrape response, by provider. Column headers sort the table.</caption>
          <thead className="text-xs">
            <tr className="border-b border-border">
              <th scope="col" className="py-2 pr-4 align-bottom font-normal text-muted-foreground">
                Provider
              </th>
              <HeaderCell id="tokens" sort={sort} onSort={setSort}>
                Tokens per page
                <Est />
                <Pages n={d.volumePages} />
              </HeaderCell>
              <th scope="col" className="w-[28%] py-2 pr-6 align-bottom font-normal text-muted-foreground">
                Article text of all text sent
                <Est />
                <Pages n={d.qualityPages} />
              </th>
              <HeaderCell id="coverage" sort={sort} onSort={setSort}>
                Coverage
                <Pages n={d.qualityPages} />
              </HeaderCell>
              <HeaderCell id="noise" sort={sort} onSort={setSort}>
                Noise ratio
                <Pages n={d.qualityPages} />
              </HeaderCell>
              <HeaderCell id="cost" sort={sort} onSort={setSort}>
                LLM cost per page
                <Est />
                <Pages n={d.volumePages} />
              </HeaderCell>
              <HeaderCell id="agent" sort={sort} onSort={setSort} className="pr-0">
                Tasks done
                <Pages n={d.volumePages} />
              </HeaderCell>
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => (
              <tr key={p.id} className="border-b border-border/60 align-top">
                <th scope="row" className="py-3 pr-4 text-left font-normal">
                  <Name p={p} />
                </th>
                <td className="py-3 pr-4">{approxTokens(p.volume.medianTokensEstimate)}</td>
                <td className="py-3 pr-6">
                  <SplitBar p={p} max={max} />
                  <span className="mt-1.5 block text-xs text-muted-foreground">{usefulText(p)}</span>
                </td>
                <td className="py-3 pr-4">{formatCoverage(p.quality.coverageMean)}</td>
                <td className="py-3 pr-4">{formatRatio(p.quality.medianNoiseRatio)}</td>
                <td className="py-3 pr-4">{approxCents(p.volume.medianInputUsdPerPage)}</td>
                <td className="py-3">
                  {p.accuracy.agentSuccesses} of {p.accuracy.tasks}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Narrow screens: the same figures, one block per provider. */}
      <div className="mt-5 lg:hidden">
        <label className="flex items-center gap-2 text-sm text-muted-foreground">
          Sort by
          <select
            value={sort}
            onChange={(e) => {
              if (isSortKey(e.target.value)) setSort(e.target.value);
            }}
            className="h-9 rounded-md border border-border bg-background px-2 text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-foreground/40"
          >
            {Object.entries(SORTS).map(([key, s]) => (
              <option key={key} value={key}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        <p className="mt-3 text-xs text-pretty text-muted-foreground">
          Tokens, cost and tasks: {d.volumePages} pages. Article text, coverage and noise: {d.qualityPages} pages.
        </p>
        <ul className="mt-4 border-t border-border">
          {rows.map((p) => (
            <li key={p.id} className="border-b border-border/60 py-4">
              <div className="flex items-baseline justify-between gap-3 text-base">
                <span className="min-w-0">
                  <Name p={p} />
                </span>
                <span className="shrink-0 text-sm tabular-nums">
                  {p.accuracy.agentSuccesses} of {p.accuracy.tasks} <span className="text-xs text-muted-foreground">tasks done</span>
                </span>
              </div>
              <div className="mt-3">
                <SplitBar p={p} max={max} />
              </div>
              <p className="mt-1.5 text-xs text-muted-foreground tabular-nums">Article text (est.): {usefulText(p)}</p>
              <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-sm tabular-nums min-[420px]:grid-cols-4">
                <div>
                  <dt className="text-xs text-muted-foreground">
                    Tokens per page <span className="text-xs">est.</span>
                  </dt>
                  <dd>{approxTokens(p.volume.medianTokensEstimate)}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Coverage</dt>
                  <dd>{formatCoverage(p.quality.coverageMean)}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Noise ratio</dt>
                  <dd>{formatRatio(p.quality.medianNoiseRatio)}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">
                    Cost per page <span className="text-xs">est.</span>
                  </dt>
                  <dd>{approxCents(p.volume.medianInputUsdPerPage)}</dd>
                </div>
              </dl>
            </li>
          ))}
        </ul>
      </div>

      <details className="group mt-6 text-sm">
        <summary className="cursor-pointer rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-foreground/40">
          How these are worked out, and what they leave out
        </summary>
        <ul className="mt-4 max-w-prose list-disc space-y-2.5 pl-5 text-pretty text-muted-foreground marker:text-border">
          <li>
            <span className="text-foreground">Tokens are estimates.</span> There&apos;s no exact {MODEL} tokenizer here, so tokens are characters divided by 4. Each figure is the median over
            the same {d.volumePages} core pages for every provider, counting the Markdown the first call returned. A failed first call counts as zero:{" "}
            {failed.length ? `${listText(failed)}.` : "none failed."}
            {okOnlyTokens.length ? ` Over successful calls only, the median is ${listText(okOnlyTokens)}.` : ""}
          </li>
          <li>
            <span className="text-foreground">Article text is an estimate too.</span> It&apos;s the page&apos;s own text, fetched separately with menus, header, footer and sidebars removed, times the
            share of it found in the response, capped at what was sent. Medians are over the {d.qualityPages} pages that have that reference text; {excluded} pages are left out, not counted as zero. The bar&apos;s
            split is the median page&apos;s share of article text, over the pages that returned text: {d.qualityPages} for most providers
            {fewerSharePages.length ? `, ${listText(fewerSharePages)}` : ""}. The two token figures under it are separate medians, usually from different pages.
          </li>
          <li>
            <span className="text-foreground">Coverage</span> is the share of up to 8 sentences, sampled across each page&apos;s own text, found in the response. It samples the page; it isn&apos;t an
            exact word count.
          </li>
          <li>
            <span className="text-foreground">Noise ratio</span> is the response&apos;s bytes divided by the page text&apos;s bytes. The extra isn&apos;t only navigation: Markdown syntax and link URLs
            count too, so a link-heavy page reads above 1x with no menus at all. Below 1x means text is missing.
          </li>
          <li>
            <span className="text-foreground">LLM cost per page</span> is the median page&apos;s estimated tokens at {MODEL}&apos;s list input price, $
            {efficiency.price.inputUsdPerMillionTokens} per million tokens. It leaves out {listText(efficiency.price.excludes)}. In the replay, the median task used{" "}
            {Math.round(Math.min(...usage)).toLocaleString("en-US")} to {Math.round(Math.max(...usage)).toLocaleString("en-US")} input tokens depending on the provider, because each turn resends what was read.
          </li>
          <li>
            <span className="text-foreground">Misses part of the page</span> is judged on the calls that succeeded: mean coverage below {formatCoverage(efficiency.completeCoverage)} on those
            pages. Failed calls are shown on their own, such as &ldquo;1 of {d.qualityPages} rate-limited&rdquo;, and still count as zero in the Coverage column.
          </li>
          <li>
            {jina
              ? `Jina Reader ran under a 5,000-token budget. ${jina.volume.errorPages} of its ${jina.volume.pages} first calls failed with HTTP 409, plausibly that budget, though the stored responses can't confirm it. Counting those as zero makes its median small. `
              : ""}
            Every provider ran on default settings; some strip navigation by default and some don&apos;t.{" "}
            <Link href="/methodology#rendering" className="text-foreground underline decoration-foreground/30 underline-offset-[3px] hover:decoration-foreground">
              Default settings
            </Link>
          </li>
        </ul>
      </details>

      <details className="mt-4 text-sm">
        <summary className="cursor-pointer rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-foreground/40">First-call time by provider</summary>
        <p className="mt-4 max-w-prose text-pretty text-muted-foreground">
          API time of each provider&apos;s successful first calls on the {d.volumePages} core pages, measured from one server in one run. {RUN_DATES} It isn&apos;t the agent&apos;s total time.
          p95 is the time 95% of successful calls finished within.
          {speed && speedLeader
            ? ` Each gap to ${speedLeader.label} has a 95% interval from a paired bootstrap that resamples whole sites (seed ${efficiency.uncertainty.seed}, ${efficiency.uncertainty.draws.toLocaleString("en-US")} draws). ${
                speed.unresolved.length
                  ? `${listText(speed.unresolved.map((g) => g.p.label))}'s interval includes zero, so that gap is unresolved. Every other gap's interval excludes zero. The intervals aren't adjusted for picking the leader from the same data.`
                  : "Every gap's interval excludes zero. The intervals aren't adjusted for picking the leader from the same data."
              }`
            : ""}
        </p>
        <div className="surface mt-4 overflow-x-auto px-4 py-2 sm:px-6">
          <table className="w-full text-left tabular-nums">
            <thead className="text-xs text-muted-foreground">
              <tr className="border-b border-border">
                <th scope="col" className="py-2 pr-3 font-normal sm:pr-4">Provider</th>
                <th scope="col" className="py-2 pr-3 font-normal sm:pr-4">Median, OK</th>
                <th scope="col" className="py-2 pr-3 font-normal sm:pr-4">p95, OK</th>
                <th scope="col" className="py-2 font-normal">Calls OK</th>
              </tr>
            </thead>
            <tbody>
              {byTime.map((p) => (
                <tr key={p.id} className="border-b border-border/60">
                  <th scope="row" className="py-2 pr-3 text-left font-normal sm:pr-4">
                    {p.label}
                  </th>
                  <td className="py-2 pr-3 whitespace-nowrap sm:pr-4">{p.latency.ok.p50Ms === null ? "n/a" : formatMs(p.latency.ok.p50Ms)}</td>
                  <td className="py-2 pr-3 whitespace-nowrap sm:pr-4">{p.latency.ok.p95Ms === null ? "n/a" : formatMs(p.latency.ok.p95Ms)}</td>
                  <td className="py-2 align-top whitespace-nowrap">
                    {p.volume.okPages} of {p.volume.pages}
                    {p.latency.errors.length ? <span className="block text-xs text-muted-foreground sm:ml-1.5 sm:inline">{p.latency.errors.map((e) => `${e.calls} ${e.errorClass}`).join(", ")}</span> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}
