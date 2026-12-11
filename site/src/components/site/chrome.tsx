import { ArrowUpRight } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { ALTERNATIVES_PATH } from "@/lib/alternatives";
import { comparisons, providers } from "@/lib/catalog";
import { COST_PATH } from "@/lib/cost";
import { colorOf } from "@/lib/colors";
import { results } from "@/lib/results";
import { AUTHOR, NOISE_PATH, REPO, SITE_URL, V2_DIFFERS, V2_WHEN, V3_DAY, V3_JSON, V3_NAME, notTestedText } from "@/lib/site";
import { V3_PATH, v3 } from "@/lib/v3";
import { trackLabel, v3Tracks } from "@/lib/v3-tracks";
import { NavLinks, NavMenu } from "@/components/site/nav";
import type { NavEntry } from "@/components/site/nav";
import { SectionTitle } from "@/components/site/section-title";

export { SectionTitle };

/**
 * Header, footer, breadcrumbs and JSON-LD shared by every page, laid out as on AI Sandbox Bench (opencoredev/sandbox-bench):
 * a sticky row of raised pills (wordmark on the left, navigation and one control on the right), titled sections with a
 * square marker, and a footer of plain link rows.
 */

/**
 * The bench family's mark: AI Sandbox Bench's bracket frame, here around two lines of text pulled off a page. The same
 * paths draw icon.svg, the favicon and the avatar (scripts/brand-icons.mjs).
 */
export const MARK_PATH = "M2 2h10v4H6v6H2zM30 2v10h-4V6h-6V2zM2 30V20h4v6h6v4zM30 30H20v-4h6v-6h4zM11 11h10v3.5H11zM11 17.5h6.5V21H11z";

export function Mark({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 32 32" aria-hidden="true">
      <path fill="currentColor" d={MARK_PATH} />
    </svg>
  );
}

/** As AI Sandbox Bench's lockup: the mark in the accent, the name in 16px medium with "bench" quieter. */
export function Wordmark() {
  return (
    <span className="flex items-center gap-2.5 text-base leading-6 font-medium whitespace-nowrap">
      <Mark className="size-[18px] text-brand" />
      <span>
        Scraping <span className="font-normal text-neutral-7">bench</span>
      </span>
    </span>
  );
}

/** Every page's own links. */
const SITE_NAV: readonly NavEntry[] = [
  { href: "/providers", label: "Providers" },
  { href: "/compare", label: "Compare" },
  { href: "/methodology", label: "Methodology" },
  { href: "/faq", label: "FAQ" },
  { href: REPO, label: "GitHub" },
];

const GitHubLink = () => (
  <a href={REPO} className="surface surface-link focus-ring flex h-12 shrink-0 items-center gap-1.5 px-4 text-base text-neutral-7 hover:text-foreground">
    GitHub
    <ArrowUpRight aria-hidden className="size-4" />
  </a>
);

/**
 * As on AI Sandbox Bench: the wordmark on the left; on the right, the page's sections (or the site's pages) in one pill
 * and one control after it, `run` where a page has a run switch and the GitHub link otherwise. Narrow screens get one
 * menu with every entry.
 */
export function SiteHeader({ sections, run }: { sections?: readonly NavEntry[]; run?: ReactNode }) {
  const entries = sections ?? SITE_NAV.filter((e) => e.href !== REPO);
  return (
    <header className="sticky top-0 z-40 -mx-4 flex items-center justify-between gap-3 bg-linear-to-b from-background from-55% to-transparent px-4 pt-3 pb-4 sm:-mx-6 sm:px-6">
      <Link href="/" aria-label="Scraping bench, home" className="surface surface-link focus-ring flex h-12 shrink-0 items-center px-4">
        <Wordmark />
      </Link>
      <div className="hidden min-w-0 items-center gap-3 xl:flex">
        <NavLinks entries={entries} label={sections ? "Sections" : "Site"} />
        {run ?? <GitHubLink />}
      </div>
      <div className="min-w-0 xl:hidden">
        <NavMenu entries={sections ? [...sections, ...SITE_NAV] : SITE_NAV} label={sections ? "Sections" : "Menu"} top={run} />
      </div>
    </header>
  );
}

export const ranOn = new Date(results.generatedAt).toLocaleDateString("en-US", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

const FOOT_LINK = "underline decoration-neutral-6 decoration-dotted underline-offset-4 hover:text-foreground hover:decoration-foreground";

/** One footer row, as on AI Sandbox Bench: the column's title on the left, its links in a wrapping line beside it. */
function FooterRow({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="grid gap-x-6 gap-y-1.5 md:grid-cols-[10rem_1fr]">
      <h2 className="text-xs leading-6 font-medium text-foreground">{title}</h2>
      <ul className="flex flex-wrap gap-x-4 gap-y-0.5 leading-6">{children}</ul>
    </div>
  );
}

const FootLink = ({ href, children }: { href: string; children: ReactNode }) => (
  <li>
    {href.startsWith("/") ? (
      <Link href={href} className={FOOT_LINK}>
        {children}
      </Link>
    ) : (
      <a href={href} className={FOOT_LINK}>
        {children}
      </a>
    )}
  </li>
);

/** `runLine` is off on pages whose BenchPage already names its own run. */
export function SiteFooter({ runLine = true }: { runLine?: boolean }) {
  return (
    <footer className="mt-16 space-y-3 pt-8 pb-10 text-xs text-neutral-7">
      <FooterRow title="Tracks">
        <FootLink href="/#answers">
          Scrape <span className="text-neutral-6">· {v3.summary.fairness.rawTasks} pages</span>
        </FootLink>
        {v3Tracks.map((t) => (
          <FootLink key={t.track} href={`/#${t.track}-raw`}>
            {trackLabel(t)} <span className="text-neutral-6">· {t.sharedTasks} tasks</span>
          </FootLink>
        ))}
      </FooterRow>
      <FooterRow title="Providers">
        {providers.map((p) => (
          <li key={p.id}>
            <Link href={`/providers/${p.slug}`} className={`inline-flex items-center gap-1.5 ${FOOT_LINK}`}>
              <span aria-hidden="true" className="size-1.5 rounded-full" style={{ background: colorOf(p.id) }} />
              {p.label}
            </Link>
          </li>
        ))}
      </FooterRow>
      <FooterRow title="Compare">
        {comparisons.slice(0, 7).map((c) => (
          <FootLink key={c.slug} href={`/compare/${c.slug}`}>
            {c.a.label} vs {c.b.label}
          </FootLink>
        ))}
        <FootLink href="/compare">All {comparisons.length} comparisons</FootLink>
        <FootLink href={ALTERNATIVES_PATH}>Firecrawl alternatives</FootLink>
      </FooterRow>
      <FooterRow title="About">
        <FootLink href={V3_PATH}>Full scrape results</FootLink>
        <FootLink href="/methodology">How it was graded</FootLink>
        <FootLink href={COST_PATH}>Cost per finished task</FootLink>
        <FootLink href={NOISE_PATH}>Why most gaps are noise</FootLink>
        <FootLink href="/faq">FAQ</FootLink>
        <FootLink href={V3_JSON}>Scrape data (JSON)</FootLink>
        <FootLink href={REPO}>Source on GitHub</FootLink>
        <FootLink href={AUTHOR.url}>By Leo ({AUTHOR.handle})</FootLink>
      </FooterRow>
      {runLine ? (
        <div className="flex flex-wrap justify-between gap-2 pt-5 leading-6">
          <span>
            {V3_NAME} scrape run {v3.runId}, {V3_DAY}. v2 run {results.runId}, {ranOn}, all from one server
          </span>
          <span>{notTestedText(results)}</span>
        </div>
      ) : null}
    </footer>
  );
}

export function PageShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-[90rem] px-4 sm:px-6">
      <SiteHeader />
      <main className="pb-8">{children}</main>
      <SiteFooter />
    </div>
  );
}

export function JsonLd({ data }: { data: Record<string, unknown> }) {
  // `<` is escaped so no string in the data can close the script tag.
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, "\\u003c") }} />;
}

export type Crumb = { name: string; path: string };

/** Visible breadcrumb plus its BreadcrumbList. The last crumb is the current page. */
export function Breadcrumbs({ trail }: { trail: readonly Crumb[] }) {
  const all: Crumb[] = [{ name: "Home", path: "/" }, ...trail];
  return (
    <>
      <nav aria-label="Breadcrumb" className="pt-4 text-xs text-neutral-7">
        <ol className="flex flex-wrap items-center gap-1.5">
          {all.map((c, i) => (
            <li key={c.path} className="flex items-center gap-1.5">
              {i > 0 ? <span aria-hidden="true">/</span> : null}
              {i === all.length - 1 ? (
                <span aria-current="page" className="text-foreground">
                  {c.name}
                </span>
              ) : (
                <Link href={c.path} className="hover:text-foreground">
                  {c.name}
                </Link>
              )}
            </li>
          ))}
        </ol>
      </nav>
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "BreadcrumbList",
          itemListElement: all.map((c, i) => ({ "@type": "ListItem", position: i + 1, name: c.name, item: c.path === "/" ? SITE_URL : `${SITE_URL}${c.path}` })),
        }}
      />
    </>
  );
}

/** Heading and lead paragraph at the top of a subpage. */
export function PageIntro({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <>
      <h1 className="max-w-4xl pt-6 pb-4 text-4xl font-medium text-balance md:text-5xl">{title}</h1>
      <div className="max-w-3xl space-y-3 pb-6 text-base text-pretty text-neutral-8">{children}</div>
    </>
  );
}

/** The line every page built from results.json carries, so no v2 figure reads as current. */
export function V2Notice() {
  return (
    <p>
      Unless marked {V3_NAME}, the numbers on this page are from {V2_WHEN}. {V2_DIFFERS} The latest scrape results are{" "}
      <TextLink href={V3_PATH}>
        {V3_NAME}, run {V3_DAY}
      </TextLink>
      .
    </p>
  );
}

/** A titled block: AI Sandbox Bench's square-marked heading, an optional line on what it shows, then its content. */
export function Section({ title, note, id, children }: { title: string; note?: string; id?: string; children: React.ReactNode }) {
  return (
    <section id={id} className="scroll-mt-4 pt-12 md:pt-16">
      <SectionTitle>{title}</SectionTitle>
      {note ? <p className="mt-2 max-w-3xl text-base text-pretty text-neutral-7">{note}</p> : null}
      <div className="mt-6">{children}</div>
    </section>
  );
}

/** A raised card, AI Sandbox Bench's surface: charts, tables and lists sit in one. */
export const Card = ({ children, className = "" }: { children: ReactNode; className?: string }) => <div className={`surface p-4 sm:p-6 ${className}`}>{children}</div>;

export const TextLink = ({ href, children }: { href: string; children: React.ReactNode }) => (
  <Link href={href} className="text-foreground underline decoration-neutral-6 decoration-dotted underline-offset-4 hover:decoration-foreground">
    {children}
  </Link>
);
