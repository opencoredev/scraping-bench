import type { Metadata } from "next";
import { Breadcrumbs, PageIntro, PageShell, Section, TextLink } from "@/components/site/chrome";
import { ComparisonTable, ControlsTable, ExclusionsTable, FieldTable, HeadlineTable, LabelBlock, ModesBoard, NotRankedList, NotRunList, PilotBanner, RecommendedTable, ScoringNotes, SettingsTable, SourcesTable } from "@/components/bench/v3";
import { MODEL, REPO, pageMetadata } from "@/lib/site";
import { dayText, LABEL_TEXT, pct, providerName, sourceName, timeText, v3, V3_PATH, V3_RESULTS_DIR } from "@/lib/v3";

const { summary, design } = v3;
const fields = design.fieldsPerTask.join(" or ");
const pilot = v3.phase === "pilot";

export const metadata: Metadata = {
  ...pageMetadata({
    title: `v3.1 scrape benchmark: ${design.core.tasks} real pages, ${fields} fields each, raw and agent mode`,
    description: `How v3 measures web scraping APIs on App Store, Steam, GitHub, npm, Shopify and other real pages: ${fields} fields per task, answer keys fetched live from each site's API, difficulty labels from automatic probes, default and recommended settings.${pilot ? " Pilot data for now." : ""}`,
    path: V3_PATH,
  }),
  // Pilot numbers are practice data; keep them out of search until the core results replace them.
  ...(pilot ? { robots: { index: false, follow: true } } : {}),
};

const list = (items: readonly string[]): string => (items.length < 2 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

const top = summary.headline.filter((h) => h.tier === "top").map((h) => providerName(h.provider));
const excluded = summary.frozenCore - summary.eligible.tasks;
const phaseNote = pilot ? "pilot · " : "";
const docs = v3.v2.families["docs-heading"] ?? 0;
const controlsRan = summary.controls.some((c) => c.admitted > 0);
const labelsWithIntervals = summary.labels.filter((l) => l.inference === "intervals");
const protectedFrom = design.sources.filter((s) => s.labels.protected > 0).map((s) => sourceName(s.source));
const modelName = v3.model === "claude-haiku-5-5" ? MODEL : v3.model;
const notRanked = summary.notRanked.map((n) => providerName(n.provider));
const repair = design.controlsRepair;
const sessions = v3.run.sessions;
const fair = summary.fairness;
const rerun = v3.rerun;
const sessionText = (s: (typeof sessions)[number]): string => `${dayText(s.from)}, ${timeText(s.from)}–${timeText(s.to)} UTC (${s.tasks} tasks)`;
const runText =
  sessions.length === 1
    ? `on ${dayText(sessions[0].from)}, ${timeText(sessions[0].from)}–${timeText(sessions[0].to)} UTC`
    : `in ${sessions.length} sittings from one server: ${list(sessions.map(sessionText))}`;

export default function V3Page() {
  return (
    <PageShell>
      <Breadcrumbs trail={[{ name: "v3", path: V3_PATH }]} />
      <PilotBanner data={v3} />
      <PageIntro title={`v3.1: which scraping API gets the answers off a real page`}>
        <p>
          {summary.eligible.tasks} pages from {design.sources.slice(0, 4).map((s) => sourceName(s.source)).join(", ")} and {design.sources.length - 4} more sources, {fields} answers each, checked against each site&apos;s live API on {dayText(v3.run.firstWindowAt)}.
        </p>
      </PageIntro>

      <Section id="results-v31" title="Results" note={`${phaseNote}best documented config per provider`}>
        <ModesBoard data={v3} />
        <div className="pt-6">
          <ScoringNotes data={v3} />
        </div>
      </Section>

      <Section id="what-changed" title="How v3 differs from v2">
        <ComparisonTable data={v3} />
        <div className="max-w-prose space-y-3 pt-6 text-sm text-pretty text-muted-foreground">
          <p>
            Why it is more realistic: agents scrape store pages, app listings, package registries and social posts, not only documentation. Asking for {fields} values per page means a task passes only when the agent, working from that provider&apos;s scrapes, answered all {fields} requested fields correctly, not one heading near the top. Live keys mean a version or release that changed yesterday is graded against today&apos;s value. Labels show whether a score comes from easy pages or hard ones.
          </p>
          <p>
            v2 stays published as measured; v3 is a separate campaign and its tasks never enter the v2 scoreboard. See the <TextLink href="/v21">v2.1 live campaign</TextLink>.
          </p>
        </div>
      </Section>

      <Section id="sources" title="Sources and fields" note={`${design.core.tasks} core tasks, frozen ${dayText(design.frozenAt)}`}>
        <div className="max-w-prose space-y-3 pb-6 text-sm text-pretty text-muted-foreground">
          <p>
            Each source pairs a page the provider must scrape with an official API that gives the answer for the same app, package, repository or post. Candidates came from fixed public lists (top charts, registry searches, public timelines) and were drawn with a fixed seed; none was picked by hand. A task was kept only if a real browser showed all {fields} values on the page.
          </p>
          <p>
            The agent may only fetch the task&apos;s own page, so it can&apos;t skip the hard page and read the API that holds the answer. Each Shopify store and each Mastodon server is its own operator; every other source is one operator.
          </p>
        </div>
        <SourcesTable data={v3} />
      </Section>

      <Section id="labels" title="Difficulty labels, from automatic probes">
        <div className="max-w-prose space-y-3 text-sm text-pretty text-muted-foreground">
          <p>
            Before the run, every page was fetched with a plain request and rendered twice in a browser, once with JavaScript off and once with it on. A field counts as present only where it is visible on the page, never in scripts or embedded JSON. The task gets the label of its hardest field:
          </p>
          <ul className="list-disc space-y-1.5 pl-5">
            {summary.labels.map((l) => (
              <li key={l.label}>
                <span className="text-foreground">{LABEL_TEXT[l.label].name}</span> ({design.core.byLabel[l.label] ?? 0} core tasks): {LABEL_TEXT[l.label].rule}.
              </li>
            ))}
          </ul>
          <p>
            A label gets intervals and a ranking only if it has at least 10 tasks from at least 6 operators and 3 platform stacks, with no operator above 30% of its tasks. A label that fails gets counts only, and its gap to other labels is confounded by source.{protectedFrom.length ? ` The bot-protected tasks, for example, all come from ${list(protectedFrom)}.` : ""}
          </p>
        </div>
      </Section>

      <Section id="settings" title="Settings: each provider's defaults">
        <p className="max-w-prose pb-6 text-sm text-pretty text-muted-foreground">
          Every provider ran its default request. The harness adds two settings where the API has them: US location, and cache off because the keys are live. Nothing else is sent: no forced JavaScript rendering, no anti-bot or proxy tier, no content filter. The agent was {modelName}, with {v3.limits.providerCalls} scrape calls and {v3.limits.taskDeadlineMs / 1000} seconds per task for every provider.
        </p>
        <SettingsTable data={v3} />
        <p className="max-w-prose pt-8 pb-6 text-sm text-pretty text-muted-foreground">
          The recommended lane sends what each provider&apos;s docs recommend for one page, read on the day of the run and frozen before it. Where that is the default request, the lane is not run again.
        </p>
        <RecommendedTable data={v3} />
      </Section>

      <Section id="results" title={`Agent mode, default lane: all ${fields} fields right`} note={`${phaseNote}${summary.eligible.tasks} eligible tasks, mean of ${fair.agentRuns} runs`}>
        <div className="max-w-prose space-y-3 pb-6 text-sm text-pretty text-muted-foreground">
          <p>
            {pilot ? "Pilot run" : "Run"} {runText}{sessions.length === 1 ? ", from one server" : ""}. Each task ran on every provider back to back inside one window; the harness made {v3.run.oracleFetches} live key fetches from the official APIs and {v3.run.referenceRenders} browser renders of the pages to check them.
          </p>
          <p>
            A task passes only if all {fields} fields are right. Intervals are 95% cluster bootstraps over {summary.eligible.operatorClusters} operator clusters (each Shopify store and Mastodon server on its own) and again over {summary.eligible.platformClusters} platform clusters (all Shopify stores as one, all Mastodon servers as one), so a gap that only holds when the stores count separately shows up.
          </p>
          {top.length ? (
            <p>
              <span className="text-foreground">Exploratory top tier:</span> {list(top)}.{" "}
              {top.length > 1 ? "The gaps between them and the observed leader are unresolved differences." : "Every other provider's gap to it is resolved under operator clusters."} Answer in response is a check with no model: did the provider&apos;s first response contain all {fields} values? It separates what the provider returned from what the agent picked out of it.
            </p>
          ) : null}
          {rerun ? (
            <p>
              This table and the ones below come from the main run. {providerName(rerun.provider)}&apos;s first run is left out of them; its rerun is in the v3.1 results above.
            </p>
          ) : null}
          {notRanked.length ? (
            <p>
              {list(notRanked)} {notRanked.length > 1 ? "are" : "is"} not in this table or any other score on this page: {notRanked.length > 1 ? "their" : "its"} run hit a billing stop partway through the core. See{" "}
              <TextLink href="#not-ranked">Not ranked</TextLink>.
            </p>
          ) : null}
        </div>
        <HeadlineTable summary={summary} />
      </Section>

      <Section id="fields" title="Field accuracy" note={`${phaseNote}share of the ${fields} fields right per task`}>
        <p className="max-w-prose pb-6 text-sm text-pretty text-muted-foreground">
          Partial credit: a task with 2 of {fields} fields right counts 2/{fields}. The columns by field kind are counts over every field of that kind and are descriptive. Identifiers (versions, tags, handles, licenses) must match exactly, punctuation included.
        </p>
        <FieldTable summary={summary} />
      </Section>

      <Section id="by-label" title="Results by difficulty label" note={`${phaseNote}${labelsWithIntervals.length ? `${labelsWithIntervals.length} of ${summary.labels.length} labels pass the per-label rule` : "no label passes the per-label rule"}`}>
        <p className="max-w-prose pb-6 text-sm text-pretty text-muted-foreground">
          Comparisons across labels are descriptive and confounded by source, even when each label passes the rule, because each label&apos;s tasks come from different sites.
        </p>
        {summary.labels.map((l) => (
          <LabelBlock key={l.label} label={l} />
        ))}
      </Section>

      <Section id="exclusions" title="Exclusions" note={`${excluded} of ${summary.frozenCore} tasks excluded`}>
        <p className="max-w-prose pb-6 text-sm text-pretty text-muted-foreground">
          An excluded task is dropped for every provider, never for one, and its rows stay in the data.{" "}
          {design.frozenTasks !== summary.frozenCore ? `${summary.frozenCore} of the ${design.frozenTasks} tasks in the ${repair ? "repaired " : ""}core had valid results from both controls and ran on the providers. ` : ""}
          {pct(summary.gate85.eligibleShare)} of the {summary.frozenCore} tasks that ran stayed eligible, against the preregistered floor of 85%: {summary.gate85.pass ? "met" : "not met, so this run is published as run, labelled as failing it"}.
        </p>
        <ExclusionsTable summary={summary} />
      </Section>

      <Section id="controls" title="Controls">
        <p className="max-w-prose pb-6 text-sm text-pretty text-muted-foreground">
          {controlsRan ? "Both controls ran before any provider call, each in its own live-key window." : "The controls run on the frozen core before any provider call, each in its own live-key window. The pilot did not run them."}{" "}
          {repair && !pilot
            ? `The first round on the frozen core failed a gate, so the preregistered repair dropped ${repair.dropped.length} tasks, each with its reason in controls-verdict.json, and drew ${repair.replaced} replacements from the frozen pool with the same seed. Both controls then ran again on the repaired core; the table shows that round, and the providers ran on that core. `
            : ""}
          The correct-page control checks that the agent can answer from the page itself; the no-tool control checks that it can&apos;t answer from memory.
        </p>
        <ControlsTable summary={summary} />
      </Section>

      {summary.notRanked.length ? (
        <Section id="not-ranked" title="Not ranked">
          <p className="max-w-prose pb-4 text-sm text-pretty text-muted-foreground">
            A provider whose API refused payment during the run is a billing stop. It ran, but not the whole core, so it gets no score, tier or gap; the counts below describe the stop and are not results.
          </p>
          <NotRankedList summary={summary} />
        </Section>
      ) : null}

      <Section id="not-run" title="Providers not run">
        <p className="max-w-prose pb-4 text-sm text-pretty text-muted-foreground">
          v3 runs on free credits only, keeping 5% of every balance. A provider that can&apos;t fund the worst case of every call is not run, never topped up.
        </p>
        <NotRunList summary={summary} />
      </Section>

      <Section id="limits" title="What this does and doesn't show">
        <ul className="max-w-prose list-disc space-y-2 pl-5 text-sm text-pretty text-muted-foreground">
          <li>Two lanes: each API&apos;s defaults, and the settings its docs recommend for a single page. Paid anti-bot or proxy tiers the docs only suggest after a block were not turned on, so a provider may do better with them.</li>
          <li>One server, one raw call and {fair.agentRuns} agent runs per task, provider and lane, in one short window per task. A site that blocked a provider that day may not block it another day.</li>
          <li>Few operators outside Shopify and Mastodon, so intervals are wide; they resolve the bottom of the table sooner than the top.</li>
          <li>The intervals are exploratory: pairwise, unadjusted, and measured against the leader the data picked, so selection and multiplicity bias apply. Nothing here is a confirmatory ranking.</li>
          <li>Live keys mean no one can rerun the exact truth later. The evidence is the stored API responses and page renders, tied to public hashes.</li>
        </ul>
      </Section>

      <Section id="data" title="Data">
        <div className="max-w-prose space-y-3 text-sm text-pretty text-muted-foreground">
          <p>
            The task set, seed (<code className="text-xs">{v3.seed}</code>), settings and limits were frozen before any provider saw a task. This page reads one file, built from the{" "}
            <a className="text-foreground underline decoration-foreground/30 underline-offset-[3px]" href={`${REPO}/blob/main/${V3_RESULTS_DIR}/report/REPORT-v3.md`}>
              run report
            </a>{" "}
            (summary SHA-256 <code className="text-xs">{v3.inputs.summarySha256.slice(0, 12)}…</code>). Every graded attempt is in v3-rows.json, every call in calls.jsonl, every live key fetch (with the response replaced by its hash) in oracle.jsonl, and every task window in windows.jsonl, all under <code className="text-xs">{V3_RESULTS_DIR}</code>.
            {rerun ? (
              <>
                {" "}
                {providerName(rerun.provider)}&apos;s numbers come from its rerun, with the same files under <code className="text-xs">results/{rerun.runId}</code>. All other scores are summarized from the main run&apos;s rows without {providerName(rerun.provider)}&apos;s first run.
              </>
            ) : null}{" "}
            Raw responses stay private.
            {summary.freeze.replacements.length === 1 ? " The freeze replaced 1 drawn entity it could not use with the next in its stratum." : summary.freeze.replacements.length ? ` The freeze replaced ${summary.freeze.replacements.length} drawn entities it could not use with the next in their stratum.` : ""}
          </p>
        </div>
      </Section>
    </PageShell>
  );
}
