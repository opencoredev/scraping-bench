import type { Metadata } from "next";
import { Breadcrumbs, JsonLd, PageIntro, PageShell, Section, TextLink, V2Notice } from "@/components/site/chrome";
import { CostCalculator } from "@/components/site/cost-calculator";
import { CALCULATOR_PATH, calculatorFaqs, calculatorTracks, leftOutNotes } from "@/lib/calculator";
import { listText } from "@/lib/catalog";
import { COST_PATH } from "@/lib/cost";
import { PICKER_PATH } from "@/lib/picker";
import { COPY_CHANGED } from "@/lib/routes";
import { MODEL, SITE_NAME, SITE_URL, pageMetadata } from "@/lib/site";

const TITLE = "Scraping API cost calculator: monthly cost per finished task for AI agents";
const PUBLISHED = "2026-12-02";
const MODIFIED = COPY_CHANGED[CALCULATOR_PATH] ?? PUBLISHED;
const trackNames = listText(calculatorTracks.map((t) => t.label.toLowerCase()));
const providerCount = new Set(calculatorTracks.flatMap((t) => t.rows.map((r) => r.id))).size;

export function generateMetadata(): Metadata {
  return pageMetadata({
    title: TITLE,
    description: `Enter how many tasks your AI agent finishes a month and see what ${providerCount} tested web data APIs would cost on ${trackNames}, from measured cost per finished task with failures included. Free, no signup.`,
    path: CALCULATOR_PATH,
  });
}

export default function ScrapingCostCalculatorPage() {
  return (
    <PageShell>
      <Breadcrumbs trail={[{ name: "Cost per finished task", path: COST_PATH }, { name: "Cost calculator", path: CALCULATOR_PATH }]} />
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "WebApplication",
          name: "Scraping API cost calculator",
          url: `${SITE_URL}${CALCULATOR_PATH}`,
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
          url: `${SITE_URL}${CALCULATOR_PATH}`,
          mainEntity: calculatorFaqs.map((f) => ({ "@type": "Question", name: f.question, acceptedAnswer: { "@type": "Answer", text: f.answer } })),
        }}
      />
      <PageIntro title="Scraping API cost calculator for AI agents">
        <p className="text-foreground">
          Enter how many tasks your agent finishes a month to see what each tested web data API would cost on {trackNames}. Each figure is the provider&apos;s measured{" "}
          <TextLink href={COST_PATH}>cost per finished task</TextLink> times your volume, so it already counts failed tasks and the model&apos;s spend ({MODEL}, at list price).
        </p>
        <p>
          A price list tells you what one call costs. This tells you what a correct answer cost in the benchmark, which is what an agent pays for. It scales one run at test volume and doesn&apos;t model
          plan tiers or volume discounts.
        </p>
        <V2Notice />
      </PageIntro>

      <CostCalculator tracks={calculatorTracks} />

      {leftOutNotes.length > 0 ? <p className="max-w-prose pb-6 text-sm text-pretty text-muted-foreground">{leftOutNotes.join(" ")}</p> : null}

      <Section title="Short answers">
        <div className="surface divide-y divide-border">
          {calculatorFaqs.map((f) => (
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
          Every provider&apos;s cost on every track is on the <TextLink href="/providers">providers</TextLink> page, and how tasks are graded is on the{" "}
          <TextLink href="/methodology">methodology</TextLink> page. When tasks done or speed matters more than cost, the{" "}
          <TextLink href={PICKER_PATH}>scraping API picker</TextLink> orders the same providers by either.
        </p>
      </Section>
    </PageShell>
  );
}
