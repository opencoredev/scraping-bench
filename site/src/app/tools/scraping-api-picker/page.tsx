import type { Metadata } from "next";
import { Breadcrumbs, JsonLd, PageIntro, PageShell, Section, TextLink, V2Notice } from "@/components/site/chrome";
import { ScrapingApiPicker } from "@/components/site/scraping-api-picker";
import { CALCULATOR_PATH } from "@/lib/calculator";
import { PICKER_JOBS, PICKER_PATH, pickerFaqs, pickerTracks } from "@/lib/picker";
import { COPY_CHANGED } from "@/lib/routes";
import { MODEL, NOISE_PATH, NOT_TESTED, SITE_NAME, SITE_URL, pageMetadata } from "@/lib/site";

const TITLE = "Best web scraping API for your AI agent: a picker by job, from measured results";
const PUBLISHED = "2026-12-08";
const MODIFIED = COPY_CHANGED[PICKER_PATH] ?? PUBLISHED;
const providerCount = new Set(pickerTracks.flatMap((t) => t.rows.map((r) => r.id))).size;

export function generateMetadata(): Metadata {
  return pageMetadata({
    title: TITLE,
    description: `Pick the job (${PICKER_JOBS}) and what matters most, and see the ${providerCount} tested web data APIs in order, from task-graded results with 95% intervals. Providers the data can't separate are marked too close to call. Free, no signup.`,
    path: PICKER_PATH,
  });
}

export default function ScrapingApiPickerPage() {
  return (
    <PageShell>
      <Breadcrumbs trail={[{ name: "Providers", path: "/providers" }, { name: "Scraping API picker", path: PICKER_PATH }]} />
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "WebApplication",
          name: "Scraping API picker",
          url: `${SITE_URL}${PICKER_PATH}`,
          applicationCategory: "DeveloperApplication",
          operatingSystem: "Any",
          isAccessibleForFree: true,
          offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
          datePublished: PUBLISHED,
          dateModified: MODIFIED,
          publisher: { "@type": "Organization", name: SITE_NAME, url: SITE_URL },
        }}
      />
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "FAQPage",
          url: `${SITE_URL}${PICKER_PATH}`,
          mainEntity: pickerFaqs.map((f) => ({ "@type": "Question", name: f.question, acceptedAnswer: { "@type": "Answer", text: f.answer } })),
        }}
      />
      <PageIntro title="Which scraping API should your AI agent use?">
        <p className="text-foreground">
          Pick the job and what matters most to see the {providerCount} tested web data APIs in order. Every row is a measured result: the same agent ({MODEL}, same prompt and limits) used each API as its
          only source of web data and was graded on whether it finished the task.
        </p>
        <p>
          Most lists name one winner. On most jobs this run can&apos;t separate the top few, so the picker says when a gap is{" "}
          <TextLink href={NOISE_PATH}>too small to rule out chance</TextLink>. For what each would cost at your volume, use the{" "}
          <TextLink href={CALCULATOR_PATH}>scraping API cost calculator</TextLink>.
        </p>
        <V2Notice />
      </PageIntro>

      <ScrapingApiPicker tracks={pickerTracks} />

      <p className="max-w-prose pb-6 text-sm text-pretty text-muted-foreground">Not tested: {NOT_TESTED}.</p>

      <Section title="Short answers">
        <div className="surface divide-y divide-border">
          {pickerFaqs.map((f) => (
            <section key={f.question} className="px-4 py-5 sm:px-6">
              <h3 className="max-w-prose text-base font-medium text-pretty">{f.question}</h3>
              <p className="mt-2 max-w-prose text-sm text-pretty text-muted-foreground">{f.answer}</p>
              {f.links.length > 0 ? (
                <p className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm">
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
          Head-to-head results are on the <TextLink href="/compare">comparison</TextLink> pages, and the methodology explains{" "}
          <TextLink href="/methodology">how each task is graded</TextLink>.
        </p>
      </Section>
    </PageShell>
  );
}
