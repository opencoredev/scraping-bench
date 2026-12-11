import type { Metadata } from "next";
import Link from "next/link";
import { Breadcrumbs, JsonLd, PageIntro, PageShell, Section, TextLink, V2Notice } from "@/components/site/chrome";
import { alternativesFaqs, cheaperText, gapText, jobsText, notTestedAlternatives, pairGapText, pairText, pairVerdictText, pairWhoText, textKeptText, trailingText } from "@/lib/alternatives";
import type { Alternatives, Jobs, JobsRow, TextKept, TextKeptRow, TrackAlternatives, TrackPair } from "@/lib/alternatives";
import { costText, doneText, intervalText, listText, providerById } from "@/lib/catalog";
import type { Run } from "@/lib/catalog";
import { colorOf } from "@/lib/colors";
import { formatPct } from "@/lib/results";
import { MODEL, SITE_URL, V2_TAG, V2_WHEN, V3_DAY, V3_NAME, V3_SUMMARY, pageMetadata, v3BoardTop, v3ScrapeShort } from "@/lib/site";
import { V3_PATH } from "@/lib/v3";

/** Title and description for an alternatives page, from the same numbers the page shows. */
export function alternativesMetadata(data: Alternatives): Metadata {
  const name = data.reference.label;
  const trackList = listText(data.byTrack.map((t) => t.track.label.toLowerCase()));
  return pageMetadata({
    title: `${name} alternatives: ${data.tested.length} APIs benchmarked for AI agents`,
    description: `${V3_NAME} scrape (${V3_DAY}): ${v3BoardTop(3)}; ${name} ${v3ScrapeShort(data.reference.id)}. In ${V2_WHEN}, ${data.tested.length} ${name} alternatives on the same ${trackList} tasks, same model and limits: ${data.byTrack
      .map((t) => `${t.track.label.toLowerCase()} ${name} ${formatPct(t.reference.agent.rate)}, best ${formatPct(Math.max(t.reference.agent.rate, ...t.rows.map((r) => r.run.agent.rate)))}`)
      .join("; ")}. ${
      data.textKept
        ? `Page text kept: ${name} ${formatPct(data.textKept.reference.mean)}, alternatives up to ${formatPct(data.textKept.rows[0].mean)}. Intervals and cost per finished task.`
        : "Intervals, cost per finished task, and which gaps are real."
    }`,
    path: data.path,
  });
}

function ProviderCell({ run }: { run: Run }) {
  const p = providerById(run.entry.id);
  if (!p) return <>{run.entry.label}</>;
  return (
    <Link href={`/providers/${p.slug}`} className="hover:underline" style={{ color: colorOf(p.id) }}>
      {run.entry.label}
    </Link>
  );
}

function TrackTable({ t }: { t: TrackAlternatives }) {
  const name = t.reference.entry.label;
  return (
    <div className="surface relative overflow-x-auto px-4 py-2 sm:px-6">
      <table className="w-full min-w-[640px] table-fixed text-left text-sm tabular-nums">
        <caption className="sr-only">{`${t.track.label}: ${name} and every alternative on the same tasks`}</caption>
        <thead className="text-xs text-muted-foreground">
          <tr className="border-b border-border">
            <th scope="col" className="w-[17%] py-2 pr-4 font-normal">Provider</th>
            <th scope="col" className="w-[15%] py-2 pr-4 font-normal">Tasks done</th>
            <th scope="col" className="w-[15%] py-2 pr-4 font-normal">95% interval</th>
            <th scope="col" className="w-[17%] py-2 pr-4 font-normal">Cost per finished task</th>
            <th scope="col" className="py-2 font-normal">Against {name}</th>
          </tr>
        </thead>
        <tbody>
          <tr className="border-b border-border/60 bg-muted/40">
            <th scope="row" className="py-2.5 pr-4 font-medium">
              <ProviderCell run={t.reference} />
            </th>
            <td className="py-2.5 pr-4">{doneText(t.reference.agent)}</td>
            <td className="py-2.5 pr-4">{intervalText(t.reference.agent)}</td>
            <td className="py-2.5 pr-4">{costText(t.reference.agent)}</td>
            <td className="py-2.5 text-muted-foreground">Reference</td>
          </tr>
          {t.rows.map((row) => (
            <tr key={row.run.entry.id} className="border-b border-border/60">
              <th scope="row" className="py-2.5 pr-4 font-medium">
                <ProviderCell run={row.run} />
              </th>
              <td className="py-2.5 pr-4">{doneText(row.run.agent)}</td>
              <td className="py-2.5 pr-4">{intervalText(row.run.agent)}</td>
              <td className="py-2.5 pr-4">{costText(row.run.agent)}</td>
              <td className="py-2.5">
                {gapText(row, t.reference)}
                {row.comparison ? (
                  <>
                    {" · "}
                    <Link href={`/compare/${row.comparison.slug}#${t.track.id}`} className="text-muted-foreground underline decoration-foreground/30 underline-offset-[3px] hover:decoration-foreground">
                      compare
                    </Link>
                  </>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const rangeText = (r: TextKeptRow): string => (r.low !== null && r.high !== null ? `${formatPct(r.low)}–${formatPct(r.high)}` : "not measured");

const sizeText = (r: TextKeptRow): string => (r.run.entry.medianBytes != null ? `${(r.run.entry.medianBytes / 1000).toFixed(1)} KB` : "not measured");

/** Page coverage, answer in the response and response size on scrape, the reference's row marked. */
function TextKeptTable({ k }: { k: TextKept }) {
  const name = k.reference.run.entry.label;
  return (
    <div className="surface relative overflow-x-auto px-4 py-2 sm:px-6">
      <table className="w-full min-w-[640px] table-fixed text-left text-sm tabular-nums">
        <caption className="sr-only">{`Scrape: how much of each page's text reached the agent, for ${name} and every alternative`}</caption>
        <thead className="text-xs text-muted-foreground">
          <tr className="border-b border-border">
            <th scope="col" className="w-[20%] py-2 pr-4 font-normal">Provider</th>
            <th scope="col" className="w-[18%] py-2 pr-4 font-normal">Page text kept</th>
            <th scope="col" className="w-[18%] py-2 pr-4 font-normal">95% interval</th>
            <th scope="col" className="w-[24%] py-2 pr-4 font-normal">Answer in the response</th>
            <th scope="col" className="py-2 font-normal">Median response</th>
          </tr>
        </thead>
        <tbody>
          {k.rows.map((row) => {
            const own = row.run.entry.id === k.reference.run.entry.id;
            return (
              <tr key={row.run.entry.id} className={own ? "border-b border-border/60 bg-muted/40" : "border-b border-border/60"}>
                <th scope="row" className="py-2.5 pr-4 font-medium">
                  <ProviderCell run={row.run} />
                </th>
                <td className="py-2.5 pr-4">{formatPct(row.mean)}</td>
                <td className="py-2.5 pr-4">{rangeText(row)}</td>
                <td className="py-2.5 pr-4">{row.run.entry.raw ? doneText(row.run.entry.raw) : "not measured"}</td>
                <td className="py-2.5">{sizeText(row)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function JobsCells({ row }: { row: JobsRow }) {
  return (
    <>
      {row.cells.map((c) => (
        <td key={c.track.id} className={c.run ? "py-2.5 pr-4" : "py-2.5 pr-4 text-muted-foreground"}>
          {c.run ? doneText(c.run.agent) : "Not in this track"}
        </td>
      ))}
    </>
  );
}

/** Which of the reference's tracks each provider ran, with tasks done where it ran, the reference's row marked. */
function JobsTable({ j }: { j: Jobs }) {
  const name = j.reference.provider.label;
  return (
    <div className="surface relative overflow-x-auto px-4 py-2 sm:px-6">
      <table className="w-full min-w-[720px] table-fixed text-left text-sm tabular-nums">
        <caption className="sr-only">{`Which tracks ${name} and every alternative ran, with tasks done on each`}</caption>
        <thead className="text-xs text-muted-foreground">
          <tr className="border-b border-border">
            <th scope="col" className="w-[16%] py-2 pr-4 font-normal">Provider</th>
            {j.reference.cells.map((c) => (
              <th key={c.track.id} scope="col" className="py-2 pr-4 font-normal">
                <Link href={`#${c.track.id}`} className="hover:underline">
                  {c.track.label}
                </Link>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {[j.reference, ...j.rows].map((row) => (
            <tr key={row.provider.id} className={row === j.reference ? "border-b border-border/60 bg-muted/40" : "border-b border-border/60"}>
              <th scope="row" className="py-2.5 pr-4 font-medium">
                <Link href={`/providers/${row.provider.slug}`} className="hover:underline" style={{ color: colorOf(row.provider.id) }}>
                  {row.provider.label}
                </Link>
              </th>
              <JobsCells row={row} />
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Each alternative that ran both tracks: tasks done on each and its gap to the reference there, the reference's row marked. */
function PairTable({ p }: { p: TrackPair }) {
  const [a, b] = p.tracks;
  const name = a.reference.entry.label;
  return (
    <div className="surface relative overflow-x-auto px-4 py-2 sm:px-6">
      <table className="w-full min-w-[640px] table-fixed text-left text-sm tabular-nums">
        <caption className="sr-only">{`${a.track.label} and ${b.track.label.toLowerCase()}: ${name} and every alternative that ran both`}</caption>
        <thead className="text-xs text-muted-foreground">
          <tr className="border-b border-border">
            <th scope="col" className="w-[20%] py-2 pr-4 font-normal">Provider</th>
            {p.tracks.map((t) => (
              <th key={t.track.id} scope="col" className="py-2 pr-4 font-normal">
                <Link href={`#${t.track.id}`} className="hover:underline">
                  {t.track.label}
                </Link>
                {` · against ${name}`}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr className="border-b border-border/60 bg-muted/40">
            <th scope="row" className="py-2.5 pr-4 font-medium">
              <ProviderCell run={a.reference} />
            </th>
            {p.tracks.map((t) => (
              <td key={t.track.id} className="py-2.5 pr-4">
                {doneText(t.reference.agent)} <span className="text-muted-foreground">· reference</span>
              </td>
            ))}
          </tr>
          {p.rows.map((r) => (
            <tr key={r.provider.id} className="border-b border-border/60">
              <th scope="row" className="py-2.5 pr-4 font-medium">
                <ProviderCell run={r.cells[0].row.run} />
              </th>
              {r.cells.map((c) => (
                <td key={c.t.track.id} className="py-2.5 pr-4">
                  {doneText(c.row.run.agent)} <span className="text-muted-foreground">· {pairGapText(c)}</span>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The whole page for one provider's alternatives: answer first, one table per shared track, then short answers. */
export function AlternativesPage({ data }: { data: Alternatives }) {
  const name = data.reference.label;
  const faqs = alternativesFaqs(data);

  return (
    <PageShell>
      <Breadcrumbs trail={[{ name: "Compare", path: "/compare" }, { name: `${name} alternatives`, path: data.path }]} />
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "FAQPage",
          url: `${SITE_URL}${data.path}`,
          mainEntity: faqs.map((f) => ({ "@type": "Question", name: f.question, acceptedAnswer: { "@type": "Answer", text: f.answer } })),
        }}
      />
      <PageIntro title={`${name} alternatives for AI agents, tested on the same tasks`}>
        <p className="text-foreground">
          {V3_SUMMARY} <TextLink href={V3_PATH}>All {V3_NAME} results</TextLink>
        </p>
        <V2Notice />
        <p className="text-foreground">
          {data.byTrack.map((t) => `${t.track.label} in ${V2_WHEN}: ${t.standing}`).join(" ")}
        </p>
        {data.byTrack.flatMap((t) => trailingText(t) ?? []).map((s) => (
          <p key={s} className="text-foreground">
            {s}
          </p>
        ))}
        <p>
          {listText(data.tested.map((p) => p.label))} ran at least one track alongside {name} in {V2_WHEN}, with the same tasks, the same model ({MODEL}), the same prompt and the same limits. A task counts
          only when a script confirms every field of the answer. The benchmark tests each provider&apos;s gap to its track&apos;s leader, so this page says when a gap to {name} is real, when it&apos;s too
          small, and when the two weren&apos;t tested head to head.
        </p>
        {data.pair ? (
          <p className="text-foreground">
            If you need one API for {data.pair.tracks[0].track.label.toLowerCase()} and {data.pair.tracks[1].track.label.toLowerCase()}, the{" "}
            <TextLink href="#both">{`${data.pair.tracks[0].track.label.toLowerCase()} and ${data.pair.tracks[1].track.label.toLowerCase()} table`}</TextLink> shows every alternative that
            ran both. {pairWhoText(data.pair)} {pairVerdictText(data.pair)}
          </p>
        ) : null}
        {data.jobs ? (
          <p>
            If you want one API for every job you use {name} for, the <TextLink href="#jobs">jobs table</TextLink> shows which tracks each alternative ran. {jobsText(data.jobs)}
          </p>
        ) : null}
        {data.textKept ? (
          <p>
            If you use {name} to turn a URL into text for a model, the <TextLink href="#page-text">page text table</TextLink> shows how much of each page reached the agent:{" "}
            {`${name} ${formatPct(data.textKept.reference.mean)}, the alternatives up to ${formatPct(data.textKept.rows[0].mean)}.`}
          </p>
        ) : null}
        {data.caveats.length > 0 ? <p>{data.caveats.join(" ")}</p> : null}
        <p>{notTestedAlternatives}</p>
      </PageIntro>

      {data.jobs ? (
        <Section id="jobs" title="Which jobs each alternative ran" note={`${V2_TAG} · which tracks each provider ran, and tasks done on each`}>
          <JobsTable j={data.jobs} />
          <p className="mt-5 max-w-prose text-sm text-pretty text-muted-foreground">
            Each cell is tasks done on that track, with the same tasks, model and limits for every provider. Which gaps to {name} rule out chance is in each track&apos;s table below.
          </p>
        </Section>
      ) : null}

      {data.pair ? (
        <Section
          id="both"
          title={`${data.pair.tracks[0].track.label} and ${data.pair.tracks[1].track.label.toLowerCase()}`}
          note={`the alternatives that ran both alongside ${name}, and their gap on each`}
        >
          <PairTable p={data.pair} />
          <div className="mt-5 max-w-prose space-y-3 text-sm text-pretty text-muted-foreground">
            <p>{pairText(data.pair)}</p>
            <p>
              Each cell is tasks done on that track, with the same tasks and model for every provider. The benchmark tests each provider&apos;s gap to its track&apos;s leader, so a gap to {name}{" "}
              that wasn&apos;t part of those tests reads &quot;not tested head to head&quot;.
            </p>
          </div>
        </Section>
      ) : null}

      {data.byTrack.map((t) => (
        <Section key={t.track.id} id={t.track.id} title={`${t.track.label}`} note={`${V2_TAG} · ${t.track.tasks} tasks · ${t.track.what}`}>
          <TrackTable t={t} />
          <div className="mt-5 max-w-prose space-y-3 text-sm text-pretty text-muted-foreground">
            <p>{t.standing}</p>
            {t.track.population?.notes ? <p>{t.track.population.notes}</p> : null}
            {cheaperText(t) ? <p>{cheaperText(t)}</p> : null}
            <p>
              <TextLink href={`/${t.track.id}`}>All {t.track.label.toLowerCase()} results and charts</TextLink>
            </p>
          </div>
        </Section>
      ))}

      {data.textKept ? (
        <Section id="page-text" title="Page text kept" note={`${V2_TAG} · ${data.textKept.reference.pages} scrape pages · what reached the agent, before any model read it`}>
          <TextKeptTable k={data.textKept} />
          <div className="mt-5 max-w-prose space-y-3 text-sm text-pretty text-muted-foreground">
            <p>{textKeptText(data.textKept)}</p>
            <p>
              Page text kept is the share of 8 sentences sampled from each page&apos;s own text, fetched once from the public page, that appear in the provider&apos;s response. Answer in the response is
              checked by script on everything the provider returned, with no model. The median response is how much text the provider returned; bigger is not better on its own.
            </p>
            <p>
              <TextLink href="/methodology">How these are measured</TextLink>
            </p>
          </div>
        </Section>
      ) : null}

      <Section title="Short answers">
        <div className="border-t border-border/60">
          {faqs.map((f) => (
            <section key={f.question} className="border-b border-border/60 py-6">
              <h3 className="max-w-prose text-sm font-medium text-pretty">{f.question}</h3>
              <p className="mt-2 max-w-prose text-sm text-pretty text-muted-foreground">{f.answer}</p>
              {f.links.length > 0 ? (
                <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm">
                  {f.links.map((l) => (
                    <TextLink key={l.href} href={l.href}>
                      {l.label}
                    </TextLink>
                  ))}
                </p>
              ) : null}
            </section>
          ))}
        </div>
        <p className="mt-6 max-w-prose text-sm text-pretty text-muted-foreground">
          Every {name} head-to-head is on the <TextLink href="/compare">compare</TextLink> page, {name}&apos;s own results are on its <TextLink href={`/providers/${data.reference.slug}`}>provider page</TextLink>,
          and how a gap is tested is on the <TextLink href="/methodology">methodology</TextLink> page.
        </p>
      </Section>
    </PageShell>
  );
}
