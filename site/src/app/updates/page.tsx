import type { Metadata } from "next";
import { ArrowUpRight } from "lucide-react";
import { Breadcrumbs, JsonLd, PageIntro, PageShell } from "@/components/site/chrome";
import { UPDATES, UPDATES_PATH, updateDay } from "@/lib/updates";
import { SITE_NAME, SITE_URL, pageMetadata } from "@/lib/site";

const title = "Updates: new tracks and changed results";
const description = "Every change to the benchmark, newest first: tracks added and providers rerun, each with the results it changed.";

export const metadata: Metadata = pageMetadata({ title, description, path: UPDATES_PATH });

/** Every update, newest first, as on AI Sandbox Bench's /updates. Each opens the chart it changed on the home page. */
export default function UpdatesPage() {
  const url = `${SITE_URL}${UPDATES_PATH}`;
  return (
    <PageShell>
      <Breadcrumbs trail={[{ name: "Updates", path: UPDATES_PATH }]} />
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "CollectionPage",
          "@id": url,
          url,
          name: title,
          description,
          isPartOf: { "@type": "WebSite", name: SITE_NAME, url: SITE_URL },
          hasPart: UPDATES.map((u) => ({ "@type": "Article", headline: u.title, datePublished: u.day, url: `${SITE_URL}/${u.href}` })),
        }}
      />
      <PageIntro title="Updates">
        <p>Tracks added, providers rerun and new charts, newest first. Each opens the results it changed.</p>
      </PageIntro>
      <ol className="flex max-w-3xl flex-col gap-4 pb-12">
        {UPDATES.map((u) => (
          <li key={u.title}>
            <a href={`/${u.href}`} className="surface surface-link group focus-ring flex flex-col gap-1 p-4 sm:p-6">
              <span className="text-xs font-medium text-brand">
                Update · <time dateTime={u.day}>{updateDay(u)}, {u.day.slice(0, 4)}</time>
              </span>
              <span className="flex items-start justify-between gap-3 text-2xl font-medium">
                <span className="group-hover:underline group-hover:decoration-neutral-6 group-hover:underline-offset-4">{u.title}</span>
                <ArrowUpRight aria-hidden className="mt-1 size-5 shrink-0 text-neutral-7 group-hover:text-foreground" />
              </span>
              <span className="text-sm text-pretty text-neutral-7">{u.text}</span>
            </a>
          </li>
        ))}
      </ol>
    </PageShell>
  );
}
