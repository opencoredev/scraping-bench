import type { Metadata } from "next";
import { Breadcrumbs, PageIntro, PageShell, Section, TextLink } from "@/components/site/chrome";
import { doneText, providers, tracks } from "@/lib/catalog";
import { results } from "@/lib/results";
import { DRIFT, KEYS_FROZEN, MISSES, RAW_VS_AGENT, RENDERING, SCOPE, STRUCTURE, TUNED_V21 } from "@/lib/scope";
import { AUTHOR, COST_PATH, MODEL, NOISE_PATH, REPO, RESULTS_JSON, V2_WHEN, V3_JSON, V3_NAME, notTestedText, pageMetadata } from "@/lib/site";
import { V3_PATH, v3 } from "@/lib/v3";
import { RUN_BY } from "@/lib/notes";
import { BENCHMARKS_POST } from "@/lib/blog";

/**
 * The grading method, shared by every edition. Sections marked v1 describe the v1 run (wb-20261017-final) and only
 * render when the headline data is v1; for v2 the page links to docs/MEASURE-v2.md, the rules every v2 number is measured by.
 * Limits, task counts, controls, sources and gaps come from results.json.
 */
const V1 = results.campaignVersion === 1;
const ROWS_JSONL = `${REPO}/blob/main/results/measure-v2-string/rows.jsonl`;

export const metadata: Metadata = pageMetadata({
  title: "How scraping-bench grades web data APIs",
  description: `How ${V2_WHEN} graded ${providers.length} web data APIs with ${MODEL}: script-checked JSON answers, controls, task sets, and site-clustered 95% confidence intervals.`,
  path: "/methodology",
});

const TOOLS: Record<(typeof tracks)[number]["id"], string> = { search: "search(query)", scrape: "scrape(url)", map: "map(site)", crawl: "crawl(site, scope)" };

const limitText = (t: (typeof tracks)[number]) => {
  const { calls, seconds, usd } = t.limits;
  const time = seconds >= 120 ? `${seconds / 60} min` : `${seconds} s`;
  return `${calls} ${calls === 1 ? "call" : "calls"}, ${time}, $${usd.toFixed(2)}`;
};

const MATCH_RULES: readonly (readonly [string, string])[] = [
  ["Text", "Case, punctuation and spacing are ignored; the words must equal an accepted answer"],
  ["Number", "$168.28 and 168.28 USD parse the same; must fall within the key's tolerance"],
  ["Version", "v0.143.3 equals 0.143.3"],
  ["Date", "Oct 17, 2026 equals 2026-10-17"],
  ["Missing answer", "Some pages leave the answer out on purpose; the right reply is null or empty"],
  ["URL list (map)", "URLs are normalised (www., trailing slash, tracking parameters). Our test site needs every page and nothing extra; real docs sites need 90% recall and 90% precision"],
  V1 ? ["Records (crawl)", "Every record present, nothing extra"] : ["Pages (crawl)", "The right page URLs, with 90% recall and 90% precision. Page titles are reported separately"],
];

const Ext = ({ href, children }: { href: string; children: React.ReactNode }) => (
  <a href={href} className="text-foreground underline decoration-foreground/30 underline-offset-[3px] hover:decoration-foreground">
    {children}
  </a>
);

const prose = "max-w-prose space-y-3 text-sm text-pretty text-muted-foreground";

export default function MethodologyPage() {
  const gapCount = tracks.reduce((n, t) => n + t.detected.length, 0);
  const noneControls = tracks.flatMap((t) => (t.controls.none ? [{ label: t.label.toLowerCase(), score: t.controls.none }] : []));
  const oracleControls = tracks.flatMap((t) => (t.controls.oracle ? [{ label: t.label.toLowerCase(), tasks: t.tasks, score: t.controls.oracle }] : []));
  const withPopulation = tracks.filter((t) => t.population !== null);

  return (
    <PageShell>
      <Breadcrumbs trail={[{ name: "Methodology", path: "/methodology" }]} />
      <PageIntro title="How scraping-bench grades">
        <p>Every task is pass or fail, and a script decides it. {MODEL} only does the task; no model grades anything.</p>
        <p>
          This page describes {V2_WHEN}, across scrape, search, map and crawl, and its figures are from that run. {V3_NAME} scrape uses real pages checked against each site&apos;s live API, scored
          with no model (raw mode) and with one (agent mode); its design is on the <TextLink href={V3_PATH}>{V3_NAME} page</TextLink>.
        </p>
        <p>
          The {V2_WHEN} run tested {providers.length} web data APIs across {tracks.length} tracks ({tracks.map((t) => `${t.label.toLowerCase()} ${t.tasks}`).join(", ")} core tasks);{" "}
          {gapCount === 0
            ? "no gap between providers rules out chance."
            : `${gapCount} ${gapCount === 1 ? "gap rules" : "gaps rule"} out chance on a 95% site-clustered bootstrap interval.`}
        </p>
      </PageIntro>

      {V1 ? null : (
        <Section title="What v2 tests" id="scope" note="docs content and registry facts, not anti-bot or JavaScript apps">
          <div className={prose}>
            <p>{SCOPE.tests}</p>
            <p>{SCOPE.excludes}</p>
            <p>{SCOPE.js}</p>
            <p>
              The scope and examples below are written up in <Ext href={`${REPO}/blob/main/docs/SCOPE-v2.md`}>SCOPE-v2.md</Ext>.
            </p>
          </div>
        </Section>
      )}

      <Section title="One task">
        <ol className={`${prose} list-decimal pl-5 marker:text-muted-foreground/60`}>
          <li>
            The model gets the task, one tool and the same prompt for every provider. The tool is {tracks.map((t, i) => (
              <span key={t.id}>
                {i > 0 ? (i === tracks.length - 1 ? " or " : ", ") : ""}
                <code className="font-mono text-sm text-foreground">{TOOLS[t.id]}</code>
              </span>
            ))}
            , and the provider behind it is the only thing that changes.
          </li>
          <li>It may call the tool a fixed number of times, within a time and dollar limit per task: {tracks.map((t) => `${t.label.toLowerCase()} ${limitText(t)}`).join("; ")}.</li>
          {V1 ? null : (
            <li>
              Long responses arrive in pages of 32 KB, and the model can call <code className="font-mono text-[13px] text-foreground">read_more</code> up to 256 KB of tool text and 12 model turns per task,
              so a long response costs more tokens instead of cutting the answer off.
            </li>
          )}
          <li>It answers in JSON with the named fields the task asks for.</li>
          {V1 ? (
            <li>A script compares each field with the answer key. The task passes only if every field matches, the run stayed inside its limits and nothing errored.</li>
          ) : (
            <li>
              A script extracts the single top-level JSON object whose keys match the requested fields and compares each graded field with the answer key. On crawl, the headline score grades only the page URLs;
              page titles are reported separately. A provider error doesn&apos;t automatically fail a task: retries after an error stay in the replay with their cost, and the task passes if the model returns
              matching graded fields within the turn and 256 KB reading limits.
            </li>
          )}
        </ol>
      </Section>

      <Section title="What counts as a match" note="formatting is forgiven; values are not">
        <div className="surface relative overflow-x-auto px-4 py-2 sm:px-6">
          <table className="w-full min-w-[520px] text-left text-sm">
            <thead className="text-xs text-muted-foreground">
              <tr className="border-b border-border">
                <th scope="col" className="py-2 pr-6 font-normal">Field</th>
                <th scope="col" className="py-2 font-normal">Rule</th>
              </tr>
            </thead>
            <tbody>
              {MATCH_RULES.map(([field, rule]) => (
                <tr key={field} className="border-b border-border/60 align-top">
                  <th scope="row" className="py-2.5 pr-6 font-medium whitespace-nowrap">{field}</th>
                  <td className="py-2.5 text-muted-foreground">{rule}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-4 text-sm text-muted-foreground">
          The rules are in <Ext href={`${REPO}/blob/main/src/grade/index.ts`}>src/grade/index.ts</Ext>, with tests beside it.
        </p>
      </Section>

      {!V1 && withPopulation.length > 0 ? (
        <Section title="Task sets" note="headline scores use identical core IDs">
          <div className="surface relative overflow-x-auto px-4 py-2 sm:px-6">
            <table className="w-full min-w-[520px] text-left text-sm tabular-nums">
              <thead className="text-xs text-muted-foreground">
                <tr className="border-b border-border">
                  <th scope="col" className="py-2 pr-6 font-normal">Track</th>
                  <th scope="col" className="py-2 pr-6 font-normal">Core tasks (headline)</th>
                  <th scope="col" className="py-2 pr-6 font-normal">Core sites</th>
                  <th scope="col" className="py-2 pr-6 font-normal">Retained full set</th>
                  <th scope="col" className="py-2 font-normal">Full sites</th>
                </tr>
              </thead>
              <tbody>
                {withPopulation.map((t) => (
                  <tr key={t.id} className="border-b border-border/60">
                    <th scope="row" className="py-2.5 pr-6 font-medium">
                      <TextLink href={`/${t.id}`}>{t.label}</TextLink>
                    </th>
                    <td className="py-2.5 pr-6 text-muted-foreground">{t.tasks}</td>
                    <td className="py-2.5 pr-6 text-muted-foreground">{t.population?.coreClusters ?? "—"}</td>
                    <td className="py-2.5 pr-6 text-muted-foreground">{t.population?.fullTasks ?? "—"}</td>
                    <td className="py-2.5 text-muted-foreground">{t.population?.fullClusters ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {results.runId === "wb-v2" ? (
            <p className={`${prose} mt-4`}>
              Headline agent scores run on the shared core sets, with identical task IDs for every provider in a track. Full sets are descriptive only and do not pick the reference provider. On wb-v2,
              scrape and search each froze 300 full tasks (scrape: 296 live pages and four browser-verified JavaScript fixtures); two source errors on scrape and two confirmed answer-key drift exclusions on search left 298 retained tasks on each.
            </p>
          ) : null}
        </Section>
      ) : null}

      {V1 ? (
      <Section title="Where the answer keys come from">
          <div className={prose}>
            <p>
              <span className="text-foreground">Our test site.</span> Most scrape, map and crawl tasks run on a site generated for this run, at a fresh path nobody could have indexed. The key is the data the
              site was built from. Before the run a script fetched every scrape page and confirmed each answer is on it, that answers meant to need JavaScript are absent from the plain HTML, and that pages
              meant to have no answer have none. See <Ext href={`${REPO}/blob/main/docs/FIXTURES.md`}>FIXTURES.md</Ext>.
            </p>
            <p>
              <span className="text-foreground">The real web.</span> Search keys come from PyPI, npm, crates.io, GitHub releases, Wikidata and SEC filings. Real docs scopes come from each site&apos;s own sitemap
              and pages. Every key records its source and fetch time. See <Ext href={`${REPO}/blob/main/docs/TASKS.md`}>TASKS.md</Ext>.
            </p>
          </div>
        </Section>
      ) : (
        <Section title="Where the answer keys come from">
          <ul className={`${prose} list-disc pl-5 marker:text-muted-foreground/50`}>
            {tracks.map((t) => (t.population ? (
              <li key={t.id}>
                <span className="text-foreground">{t.label}.</span> {t.population.sources}
              </li>
            ) : null))}
          </ul>
        </Section>
      )}

      {V1 ? (
        <>
      <Section title="How we know the keys are right">
        <ul className={`${prose} list-disc pl-5 marker:text-muted-foreground/50`}>
          <li>Before the run, every real-web key was fetched again and compared exactly: 287 of 288 matched, and the one that drifted was dropped.</li>
          <li>With the correct page handed to it, the model passed 60 of 60 scrape tasks, so the keys agree with the pages and the grader accepts right answers as models write them.</li>
          <li>After the run, a script fetched all 80 real-web keys again. None had changed during the run.</li>
          <li>Every failed answer in the final run was read by hand. Nearly all are a provider returning an older release than the source had.</li>
        </ul>
        <p className={`${prose} mt-4`}>
          Five of the 60 search tasks have two defensible answers: three founding years where Wikidata differs from the year most sources give (Lonely Planet, WWE, Airbus), and two release dates just after
          midnight UTC, which providers gave as the US date. They stay as frozen. Dropping them, or accepting both answers, moves Firecrawl from 85% to 92% at most and changes no provider&apos;s place.
        </p>
      </Section>
        </>
      ) : null}

      <Section title="Controls">
        <ul className={`${prose} list-disc pl-5 marker:text-muted-foreground/50`}>
          <li>
            <span className="text-foreground">Model alone</span>: no tool. Shows what {MODEL} already knows.
            {noneControls.length > 0 ? ` In ${V2_WHEN}: ${noneControls.map((c) => `${c.label} ${doneText(c.score)}`).join("; ")}.` : ""}
          </li>
          <li>
            <span className="text-foreground">Correct page given</span>: the right page, fetched independently, is handed to the model as its only tool response. The ceiling for scrape.
            {oracleControls.length > 0
              ? ` ${oracleControls
                  .map((c) => {
                    const skipped = c.tasks - c.score.tasks;
                    const note = !V1 && skipped > 0 ? ` (${skipped} of the ${c.tasks} core pages lacked usable reference text fetched the day after the run, so ${c.score.tasks} retained core tasks were graded)` : "";
                    return `In ${V2_WHEN}, ${c.label} core: ${doneText(c.score)}${note}.`;
                  })
                  .join(" ")}`
              : ""}
          </li>
        </ul>
      </Section>

      <Section title="Numbers">
        <ul className={`${prose} list-disc pl-5 marker:text-muted-foreground/50`}>
          <li>
            <span className="text-foreground">Tasks done</span>: the share of tasks that passed.
          </li>
          <li>
            <span className="text-foreground">Cost per finished task</span>: all API and model spend, failures included, divided by tasks done. Model cost is a list-price estimate. <TextLink href={COST_PATH}>What it shows on each track</TextLink>.
          </li>
          <li>
            <span className="text-foreground">Time</span>: the median over tasks that passed.
          </li>
          <li>
            <span className="text-foreground">{V1 ? "Raw output" : "Answer in the provider's response"}</span>: no model. Does the API&apos;s own output contain every answer?
          </li>
          {V1 ? null : (
            <li>
              <span className="text-foreground">Page coverage</span>: for scrape, the share of 8 sentences sampled from each page&apos;s own text that appear in the provider&apos;s response.
            </li>
          )}
        </ul>
      </Section>

      {V1 ? null : (
        <>
          <Section title="Answer present, answer extracted" id="raw-vs-agent" note="the raw check and the agent score ask different questions">
            <div className={prose}>
              <p>{RAW_VS_AGENT}</p>
              <p>Four of String&apos;s v2 scrape misses show both cases:</p>
            </div>
            <div className="surface relative mt-5 overflow-x-auto px-4 py-2 sm:px-6">
              <table className="w-full min-w-[640px] text-left text-sm">
                <thead className="text-xs text-muted-foreground">
                  <tr className="border-b border-border">
                    <th scope="col" className="py-2 pr-4 font-normal">Page</th>
                    <th scope="col" className="py-2 pr-4 font-normal">Key</th>
                    <th scope="col" className="py-2 pr-4 font-normal">{MODEL} answered</th>
                    <th scope="col" className="py-2 font-normal">Raw check</th>
                  </tr>
                </thead>
                <tbody>
                  {MISSES.map((m) => (
                    <tr key={m.taskId} className="border-b border-border/60 align-top">
                      <th scope="row" className="py-2.5 pr-4 font-medium">
                        {m.site}
                        <span className="mt-0.5 block max-w-[220px] font-mono text-xs font-normal break-all text-muted-foreground">{m.page}</span>
                      </th>
                      <td className="py-2.5 pr-4">
                        <span className="text-muted-foreground">{m.field === "heading" ? "First H1" : m.field}:</span> {m.expected}
                      </td>
                      <td className="py-2.5 pr-4">
                        {m.got ?? <span className="text-muted-foreground">nothing</span>}
                        <span className="mt-0.5 block text-xs text-muted-foreground">{m.why}</span>
                      </td>
                      <td className="py-2.5 whitespace-nowrap">{m.raw ? "Found" : "Not found"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className={`${prose} mt-4`}>
              <p>
                On the first two pages the answer was in the response, so the raw check passed, and the model still picked the wrong line. On the JavaScript pages the value never arrived, so both failed. {STRUCTURE}
              </p>
            </div>
          </Section>

          <Section title="Answer keys and the live web" id="drift" note={`keys frozen ${KEYS_FROZEN}`}>
            <div className={prose}>
              <p>
                v2 runs on live pages, and live pages change. Every key is frozen before the run and every provider is graded against the frozen key, so a provider that runs later can be right on the day and still fail.
              </p>
              <p>
                <span className="text-foreground">{DRIFT.task}</span> (frozen key {DRIFT.frozen}, String&apos;s answer {DRIFT.got}). {DRIFT.text}
              </p>
            </div>
          </Section>

          <Section title="Default settings" id="rendering" note="what the provider returns without tuning">
            <div className={prose}>
              <p>{RENDERING}</p>
              <p>
                {TUNED_V21} <TextLink href="/v21">See the v2.1 live campaign</TextLink>.
              </p>
            </div>
          </Section>
        </>
      )}

      <Section title="When a gap counts">
        <p className={prose}>
          Tasks from the same site are not independent, so each provider is compared with its track&apos;s leader on the same tasks, with a 95% interval from a bootstrap that resamples whole sites 10,000
          times. A gap counts only when its interval excludes zero.{" "}
          {gapCount === 0
            ? "None does on this run."
            : `${gapCount} ${gapCount === 1 ? "gap does" : "gaps do"} on this run; each track's page lists them.`}{" "}
          <TextLink href={NOISE_PATH}>Every comparison with its interval, and why most gaps are noise</TextLink>.
          {" "}<TextLink href={BENCHMARKS_POST.path}>How other web scraping API benchmarks report uncertainty</TextLink>.
        </p>
      </Section>

      <Section title="Who runs it">
        <div className={prose}>
          <p>
            {RUN_BY} Leo is on X as <Ext href={AUTHOR.sameAs[0]}>{AUTHOR.handle}</Ext>. This benchmark is unrelated to ScrapeBench, a legal-compliance dataset on Hugging Face.
          </p>
          <p>
            The tasks, grader, harness and published results (<Ext href={RESULTS_JSON}>results.json</Ext>
            {V1 ? null : (
              <>
                {" "}and <Ext href={ROWS_JSONL}>rows.jsonl</Ext>
              </>
            )}
            ) are MIT licensed on <Ext href={REPO}>GitHub</Ext>, so anyone can inspect the rules and rows or run the harness on fresh provider calls.
            {V1
              ? null
              : ` A fresh run tests each API as it behaves that day; replaying the exact published ${results.runId} measurement requires the stored third-party page responses and model replay cache, which stay private because they hold full copies of third-party pages.`}
          </p>
        </div>
      </Section>

      <Section title="What was left out">
        <p className={prose}>
          {notTestedText(results)}
        </p>
      </Section>

      <Section title="Limits">
        <p className={prose}>
          One client location.{V1 ? " Free plans, so rate limits show up in time and errors. Scrape has only two site clusters." : ""} The model and its settings are part of what is measured, so these are not pure
          vendor scores.{V1 ? "" : " The rules every v2 number is measured by are in "}
          {V1 ? null : <Ext href={`${REPO}/blob/main/docs/MEASURE-v2.md`}>MEASURE-v2.md</Ext>}
          {V1 ? "" : "."} The full list is in <Ext href={`${REPO}/blob/main/docs/FINDINGS.md`}>FINDINGS.md</Ext>. Every v2 number on this site comes from <Ext href={RESULTS_JSON}>results.json</Ext>, run {results.runId}, and every {V3_NAME} number from <Ext href={V3_JSON}>v3.json</Ext>, run {v3.runId}.
        </p>
      </Section>
    </PageShell>
  );
}
