import type { Metadata } from "next";
import Link from "next/link";
import { Breadcrumbs, PageIntro, PageShell, Section, TextLink, V2Notice } from "@/components/site/chrome";
import { cohortLabel, costText, leaders, providers, runOn, tracks } from "@/lib/catalog";
import { colorOf } from "@/lib/colors";
import { fillStyle } from "@/lib/dither";
import { formatPct, results } from "@/lib/results";
import { NOT_TESTED, V2_WHEN, V3_DAY, V3_NAME, pageMetadata, v3ScrapeOf } from "@/lib/site";
import type { V3Scrape } from "@/lib/site";
import { V3_PATH, pct } from "@/lib/v3";
import { SCRAPING_APIS_POST, WEB_DATA_APIS_POST } from "@/lib/blog";

export const metadata: Metadata = pageMetadata({
  title: `${providers.length} AI scraping and web data APIs, compared`,
  description: `${providers.length} AI scraping and web data APIs, each tested by an AI agent on scrape, search, map or crawl, with tasks done and cost per finished task for each in ${V2_WHEN}.`,
  path: "/providers",
});

/** The v3.1 cell: the raw score and its config, or why there is none. */
function V3Cell({ s }: { s: V3Scrape }) {
  switch (s.kind) {
    case "ranked":
      return (
        <>
          {pct(s.rate)}
          <span className="block text-xs text-muted-foreground">{s.config}</span>
        </>
      );
    case "not-ranked":
      return <span className="text-muted-foreground">not ranked</span>;
    case "not-tested":
      return <span className="text-muted-foreground">not tested</span>;
    case "withheld":
      return <span className="text-muted-foreground">withheld</span>;
    default: {
      const _exhaustive: never = s;
      return _exhaustive;
    }
  }
}

export default function ProvidersPage() {
  return (
    <PageShell>
      <Breadcrumbs trail={[{ name: "Providers", path: "/providers" }]} />
      <PageIntro title={`${providers.length} AI scraping and web data APIs, every track they ran`}>
        <p>
          Each track cell ({V2_WHEN}) is tasks done with the provider as the agent&apos;s only tool, and the cost of each finished task. Bold marks the most tasks done on a track; each track&apos;s page says which gaps are big
          enough to rule out chance. A dash means the provider didn&apos;t run that track.
        </p>
        <p>
          The first column is the <TextLink href={V3_PATH}>{V3_NAME} scrape</TextLink> score from {V3_DAY}: the share of real pages whose API response held every answer, at the provider&apos;s best
          documented config. The track columns are from {V2_WHEN}.
        </p>
        <V2Notice />
      </PageIntro>

      <div className="surface relative overflow-x-auto px-4 py-2 sm:px-6">
        <table className="w-full min-w-[840px] text-left text-sm tabular-nums">
          <caption className="sr-only">{`${V3_NAME} scrape score, then ${V2_WHEN} tasks done and cost per finished task, by provider and track`}</caption>
          <thead className="text-xs text-muted-foreground">
            <tr className="border-b border-border">
              <th scope="col" className="py-2 pr-4 font-normal">
                Provider
              </th>
              <th scope="col" className="py-2 pr-4 font-normal">
                <Link href={V3_PATH} className="text-foreground hover:underline">
                  {V3_NAME} scrape
                </Link>
              </th>
              {tracks.map((t) => (
                <th key={t.id} scope="col" className="py-2 pr-4 font-normal">
                  <Link href={`/${t.id}`} className="text-foreground hover:underline">
                    {t.label}
                  </Link>{" "}
                  · v2 · {t.tasks} tasks
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {providers.map((p) => (
              <tr key={p.id} className="border-b border-border/60">
                <th scope="row" className="py-3 pr-4 font-medium">
                  <Link href={`/providers/${p.slug}`} className="hover:underline" style={{ color: colorOf(p.id) }}>
                    {p.label}
                  </Link>
                  <span className="block text-xs font-normal text-muted-foreground">{cohortLabel(p.cohort)}</span>
                </th>
                <td className="py-3 pr-4">
                  <V3Cell s={v3ScrapeOf(p.id)} />
                </td>
                {tracks.map((t) => {
                  const run = runOn(p, t.id);
                  if (!run) {
                    return (
                      <td key={t.id} className="py-3 pr-4 text-muted-foreground/50">
                        <span aria-hidden="true">—</span>
                        <span className="sr-only">not run</span>
                      </td>
                    );
                  }
                  const lead = leaders(t).some((l) => l.entry.id === p.id);
                  return (
                    <td key={t.id} className="py-3 pr-4">
                      <span className="flex items-center gap-2.5">
                        <span aria-hidden="true" className="relative h-3 w-16 shrink-0 bg-foreground/[0.06]">
                          <span className="absolute inset-y-0 left-0" style={{ width: `${Math.max(run.agent.rate * 100, 1)}%`, ...fillStyle("gradient", { color: colorOf(p.id), edge: "right", length: 10, to: 0.25 }) }} />
                        </span>
                        <span className={lead ? "font-semibold" : ""}>{formatPct(run.agent.rate)}</span>
                        <span className="text-xs text-muted-foreground">{costText(run.agent)}</span>
                      </span>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Section title="Not in this table">
        <p className="max-w-prose text-sm text-pretty text-muted-foreground">
          {NOT_TESTED} were not tested, so there are no numbers for them here. Want a head-to-head? See the <TextLink href="/compare">comparisons</TextLink>. Choosing one for a
          specific job? See the <TextLink href={WEB_DATA_APIS_POST.path}>top 10 web data APIs by job</TextLink> and{" "}
          <TextLink href={SCRAPING_APIS_POST.path}>the 7 best web scraping APIs</TextLink>.
        </p>
      </Section>
    </PageShell>
  );
}
