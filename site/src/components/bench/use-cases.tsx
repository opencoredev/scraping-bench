/*
 * Use-case leaders: one entry per job, each naming every provider that shares the top figure and the close ones whose gap
 * could be chance. Rules and hairlines like the home page's short answer, no card chrome. Every figure comes from
 * results.json or scrape-efficiency.json through lib/efficiency.
 */

import Link from "next/link";
import { Fragment } from "react";
import { colorOf } from "@/lib/colors";
import { useCases } from "@/lib/efficiency";

const cases = useCases();

export function UseCases() {
  return (
    <section aria-labelledby="use-cases" className="pt-4 pb-8">
      <h2 id="use-cases" className="text-base font-medium">
        Use-case leaders <span className="ml-1 text-sm font-normal text-muted-foreground">who did best at each job on v2&apos;s tasks, with ties and close calls named</span>
      </h2>
      <ul className="mt-5 grid border-t border-border sm:grid-cols-2 lg:grid-cols-3 sm:gap-x-8">
        {cases.map((c) => (
          <li key={c.id} className="flex flex-col border-b border-border/60 py-4">
            <h3 className="text-xs text-muted-foreground">{c.title}</h3>
            <p className="mt-1.5 text-base font-medium text-balance">
              {c.leaders.map((l, i) => (
                <Fragment key={l.id}>
                  {i > 0 ? <span className="font-normal text-muted-foreground">{i === c.leaders.length - 1 ? " and " : ", "}</span> : null}
                  <span style={{ color: colorOf(l.id) }}>{l.label}</span>
                </Fragment>
              ))}
            </p>
            <p className="mt-0.5 text-sm tabular-nums">{c.figure}</p>
            <p className="mt-2 text-xs text-pretty text-muted-foreground">{c.detail}</p>
            <p className="mt-auto pt-2 text-xs">
              <Link href={c.href} className="text-foreground underline decoration-foreground/30 underline-offset-[3px] hover:decoration-foreground">
                {c.link}
              </Link>
            </p>
          </li>
        ))}
      </ul>
      <p className="mt-3 max-w-prose text-xs text-pretty text-muted-foreground">
        These are docs pages and registry facts at default settings. v2 didn&apos;t test anti-bot protected sites or JavaScript-heavy apps, so none of these says anything about them.{" "}
        <Link href="/methodology#scope" className="text-foreground underline decoration-foreground/30 underline-offset-[3px] hover:decoration-foreground">
          What v2 tests
        </Link>
      </p>
    </section>
  );
}
