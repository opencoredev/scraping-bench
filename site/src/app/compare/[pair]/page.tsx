import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Bars } from "@/components/bench/charts";
import { ALTERNATIVES_PAGES } from "@/lib/alternatives";
import { Breadcrumbs, JsonLd, PageIntro, PageShell, Section, TextLink, V2Notice } from "@/components/site/chrome";
import { ScoreTable } from "@/components/site/score-table";
import { comparisonBySlug, comparisons, comparisonsWith, costText, listText, pairVerdict, runOn, tracks } from "@/lib/catalog";
import type { Comparison, Provider, Run } from "@/lib/catalog";
import { pairAnswer, pairTracks } from "@/lib/answers";
import { colorOf } from "@/lib/colors";
import { CALL_LIMIT_SHORT, PROVIDER_NOTES, TESTED_AS, callLimits, searchedName } from "@/lib/notes";
import { formatPct } from "@/lib/results";
import type { Track } from "@/lib/results";
import { trackRows } from "@/lib/rows";
import { pairDepth } from "@/lib/pairs";
import type { PairDepth } from "@/lib/pairs";
import { MODEL, SITE_URL, V2_TAG, V2_WHEN, V3_DAY, V3_NAME, pageMetadata, v3ScrapeShort } from "@/lib/site";
import { V3_PATH } from "@/lib/v3";

export const dynamicParams = false;

export function generateStaticParams(): { pair: string }[] {
  return comparisons.map((c) => ({ pair: c.slug }));
}

const comparisonOf = async (params: Promise<{ pair: string }>): Promise<Comparison> => {
  const c = comparisonBySlug((await params).pair);
  if (!c) notFound();
  return c;
};

const sharedNames = (c: Comparison) => listText(c.shared.map((t) => t.label.toLowerCase()));

/** Both providers' v3.1 scrape scores: "v3.1 scrape (November 25, 2026): Firecrawl 63% (default settings), Context.dev 100% (default settings)." */
const v3PairText = (c: Comparison): string => `${V3_NAME} scrape (${V3_DAY}): ${searchedName(c.a)} ${v3ScrapeShort(c.a.id)}, ${searchedName(c.b)} ${v3ScrapeShort(c.b.id)}.`;

/** Both runs on a shared track. `shared` only holds tracks where both ran, so a miss means the data changed under us. */
function bothOn(c: Comparison, track: Track): [Run, Run] | null {
  const a = runOn(c.a, track.id);
  const b = runOn(c.b, track.id);
  return a && b ? [a, b] : null;
}

export async function generateMetadata({ params }: PageProps<"/compare/[pair]">): Promise<Metadata> {
  const c = await comparisonOf(params);
  const figures = pairTracks(c).flatMap((t) => {
    const runs = bothOn(c, t);
    if (!runs) return [];
    const pct = (r: Run) => {
      const limit = CALL_LIMIT_SHORT[r.entry.id];
      return limit ? `${formatPct(r.agent.rate)} (${limit})` : formatPct(r.agent.rate);
    };
    return [`${t.label.toLowerCase()} ${pct(runs[0])} vs ${pct(runs[1])}`];
  });
  return pageMetadata({
    title: pairAnswer(c) ? `${searchedName(c.a)} vs ${searchedName(c.b)}: which is better for AI agents?` : `${searchedName(c.a)} vs ${searchedName(c.b)} for AI agents`,
    description:
      callLimits([c.a, c.b]).length > 0
        ? `${v3PairText(c)} In ${V2_WHEN}, ${searchedName(c.a)} and ${searchedName(c.b)} on the same ${sharedNames(c)} tasks and model: ${figures.join(", ")}. Cost per task, time and intervals.`
        : `${v3PairText(c)} In ${V2_WHEN}, ${searchedName(c.a)} and ${searchedName(c.b)} on the same ${sharedNames(c)} tasks, same model and limits: ${figures.join(", ")}. Cost per task, time, intervals, and whether the gap is real.`,
    path: `/compare/${c.slug}`,
    image: c.shared.length === 1 ? c.shared[0].id : "overview",
  });
}

function PairTrack({ c, track }: { c: Comparison; track: Track }) {
  const runs = bothOn(c, track);
  if (!runs) return null;
  const [a, b] = runs;
  const rows = trackRows(track).success.filter((r) => r.id === c.a.id || r.id === c.b.id);
  const cheaper = [a, b].filter((r) => r.agent.costPerSuccessUsd !== null).sort((x, y) => (x.agent.costPerSuccessUsd ?? 0) - (y.agent.costPerSuccessUsd ?? 0));
  const [lo, hi] = cheaper;

  return (
    <Section id={track.id} title={track.label} note={`${V2_TAG} · ${track.tasks} tasks · ${track.what}`}>
      <Bars rows={rows} empty="No results." scaleMax={1} />
      <div className="max-w-prose space-y-3 text-sm text-pretty text-muted-foreground">
        <p>{pairVerdict(track, a, b)}</p>
        {lo && hi && lo.agent.costPerSuccessUsd !== hi.agent.costPerSuccessUsd ? (
          <p>
            {lo.entry.label} cost {costText(lo.agent)} per finished task and {hi.entry.label} {costText(hi.agent)}, counting all API and model spend, failures included.
          </p>
        ) : null}
      </div>
      <div className="mt-6">
        <ScoreTable runs={[a, b].sort((x, y) => y.agent.rate - x.agent.rate)} caption={`${c.a.label} and ${c.b.label} on ${track.label.toLowerCase()}`} />
      </div>
    </Section>
  );
}

/** Every shared track in one table, so the whole comparison reads at a glance before the per-track detail. */
function Glance({ c, depth }: { c: Comparison; depth: PairDepth }) {
  const a = searchedName(c.a);
  const b = searchedName(c.b);
  const pair = (v: readonly [string, string]) => `${v[0]} vs ${v[1]}`;
  return (
    <Section title="At a glance" note={`${a} first, then ${b}`}>
      <div className="surface relative overflow-x-auto px-4 py-2 sm:px-6">
        <table className="w-full min-w-[600px] table-fixed text-left text-sm tabular-nums">
          <caption className="sr-only">{`${a} vs ${b} on ${listText(depth.rows.map((r) => r.track.label.toLowerCase()))}: tasks done, cost per finished task, median time and whether the gap is real`}</caption>
          <thead className="text-xs text-muted-foreground">
            <tr className="border-b border-border">
              <th scope="col" className="w-[14%] py-2 pr-4 font-normal">Track</th>
              <th scope="col" className="w-[30%] py-2 pr-4 font-normal">Tasks done</th>
              <th scope="col" className="w-[18%] py-2 pr-4 font-normal">Cost per finished task</th>
              <th scope="col" className="w-[16%] py-2 pr-4 font-normal">Median time</th>
              <th scope="col" className="py-2 font-normal">The gap</th>
            </tr>
          </thead>
          <tbody>
            {depth.rows.map((r) => (
              <tr key={r.track.id} className="border-b border-border/60">
                <th scope="row" className="py-2.5 pr-4 font-medium">
                  <a href={`#${r.track.id}`} className="hover:underline">
                    {r.track.label}
                  </a>
                </th>
                <td className="py-2.5 pr-4">{pair(r.done)}</td>
                <td className="py-2.5 pr-4">{pair(r.cost)}</td>
                <td className="py-2.5 pr-4">{pair(r.time)}</td>
                <td className="py-2.5">{r.gap}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {depth.notes.map((n) => (
        <p key={n.text} className="mt-4 max-w-prose text-sm text-pretty text-muted-foreground">
          {n.text} <TextLink href={n.link.href}>{n.link.label}</TextLink>
        </p>
      ))}
    </Section>
  );
}

const ProviderName = ({ p }: { p: Provider }) => (
  <Link href={`/providers/${p.slug}`} className="font-medium hover:underline" style={{ color: colorOf(p.id) }}>
    {searchedName(p)}
  </Link>
);

export default async function ComparePage({ params }: PageProps<"/compare/[pair]">) {
  const c = await comparisonOf(params);
  const onlyOne = tracks.flatMap((t) => {
    const a = runOn(c.a, t.id);
    const b = runOn(c.b, t.id);
    if (a && !b) return [`only ${c.a.label} ran ${t.label.toLowerCase()}`];
    if (b && !a) return [`only ${c.b.label} ran ${t.label.toLowerCase()}`];
    return [];
  });
  const scope = [c.a, c.b].flatMap((p) => TESTED_AS[p.id] ?? []);
  const scopeUpFront = scope.length === 2;
  // Only caveats about a track both ran, or about the provider as a whole.
  const notes = [c.a, c.b].flatMap((p) => {
    const tested = scopeUpFront ? undefined : TESTED_AS[p.id];
    const relevant = (PROVIDER_NOTES[p.id] ?? []).filter((n) => n.track === undefined || c.shared.some((t) => t.id === n.track)).map((n) => n.text);
    return tested ? [tested, ...relevant] : relevant;
  });
  const answer = pairAnswer(c);
  const limits = callLimits([c.a, c.b]);
  const depth = pairDepth(c);
  const alternatives = [c.a, c.b].flatMap((p) => {
    const path = ALTERNATIVES_PAGES[p.id];
    return path ? [{ p, path }] : [];
  });
  const related = [...new Map([...comparisonsWith(c.a), ...comparisonsWith(c.b)].filter((o) => o.slug !== c.slug).map((o) => [o.slug, o])).values()];

  return (
    <PageShell>
      <Breadcrumbs trail={[{ name: "Compare", path: "/compare" }, { name: `${searchedName(c.a)} vs ${searchedName(c.b)}`, path: `/compare/${c.slug}` }]} />
      {depth ? (
        <JsonLd
          data={{
            "@context": "https://schema.org",
            "@type": "FAQPage",
            url: `${SITE_URL}/compare/${c.slug}`,
            mainEntity: depth.faqs.map((f) => ({ "@type": "Question", name: f.question, acceptedAnswer: { "@type": "Answer", text: f.answer } })),
          }}
        />
      ) : null}
      <PageIntro title={`${searchedName(c.a)} vs ${searchedName(c.b)} for AI agents`}>
        <p className="text-foreground">
          {v3PairText(c)} <TextLink href={V3_PATH}>All {V3_NAME} results</TextLink>
        </p>
        <V2Notice />
        {scopeUpFront ? <p className="text-foreground">{scope.join(" ")}</p> : null}
        {answer ? (
          <>
            <p className="text-foreground">{[answer.lead, ...limits].join(" ")}</p>
            {answer.rest ? <p>{answer.rest}</p> : null}
          </>
        ) : null}
        <p>
          <ProviderName p={c.a} /> and <ProviderName p={c.b} /> both ran {sharedNames(c)} in {V2_WHEN}, with the same tasks, the same model ({MODEL})
          {limits.length > 0 ? ` and the same prompt.${answer ? "" : ` ${limits.join(" ")}`}` : ", the same prompt and the same limits."} A task counts only when a script confirms every
          answer.{onlyOne.length > 0 ? ` Beyond that, ${listText(onlyOne)}.` : ""}
        </p>
        <p>
          The benchmark tests each provider&apos;s gap to its track&apos;s leader, with 95% intervals from resampling whole sites. It doesn&apos;t test every pair directly, so this page says when a gap is
          real and when it isn&apos;t one anybody can claim.
        </p>
      </PageIntro>

      {depth ? <Glance c={c} depth={depth} /> : null}

      {pairTracks(c).map((t) => (
        <PairTrack key={t.id} c={c} track={t} />
      ))}

      {notes.length > 0 ? (
        <Section title="Read these numbers with">
          <ul className="max-w-prose list-disc space-y-2 pl-5 text-sm text-pretty text-muted-foreground marker:text-muted-foreground/50">
            {notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </Section>
      ) : null}

      {depth ? (
        <Section title="Questions">
          <div className="border-t border-border/60">
            {depth.faqs.map((f) => (
              <section key={f.question} className="border-b border-border/60 py-6">
                <h3 className="max-w-prose text-sm font-medium text-pretty">{f.question}</h3>
                <p className="mt-2 max-w-prose text-sm text-pretty text-muted-foreground">{f.answer}</p>
                <p className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm">
                  {f.links.map((l) => (
                    <TextLink key={l.href} href={l.href}>
                      {l.label}
                    </TextLink>
                  ))}
                </p>
              </section>
            ))}
          </div>
          <p className="mt-6 text-sm">
            <TextLink href="/faq">More questions, answered from the data</TextLink>
          </p>
        </Section>
      ) : null}

      <Section title="More">
        <p className="max-w-prose text-sm text-pretty text-muted-foreground">
          Every provider on each track: {c.shared.map((t, i) => (
            <span key={t.id}>
              {i > 0 ? ", " : ""}
              <TextLink href={`/${t.id}`}>{t.label.toLowerCase()}</TextLink>
            </span>
          ))}
          . How a gap is tested: <TextLink href="/methodology">methodology</TextLink>.
          {alternatives.length > 0 ? (
            <>
              {" "}
              {alternatives.length === 1 ? `Every tested provider against ${searchedName(alternatives[0].p)} on one page:` : "Every tested provider against each of them:"}{" "}
              {alternatives.map(({ p, path }, i) => (
                <span key={path}>
                  {i > 0 ? " and " : ""}
                  <TextLink href={path}>{searchedName(p)} alternatives</TextLink>
                </span>
              ))}
              .
            </>
          ) : null}
        </p>
        {related.length > 0 ? (
          <ul className="mt-5 grid gap-x-8 gap-y-2 text-sm sm:grid-cols-2">
            {related.map((o) => (
              <li key={o.slug}>
                <Link href={`/compare/${o.slug}`} className="hover:underline">
                  {o.a.label} vs {o.b.label}
                </Link>
              </li>
            ))}
          </ul>
        ) : null}
      </Section>
    </PageShell>
  );
}
