import { Bars } from "@/components/bench/charts";
import { Chart } from "@/components/bench/bench-page";
import { ModesBoard, ScoringNotes } from "@/components/bench/v3";
import { TextLink } from "@/components/site/chrome";
import { MODEL } from "@/lib/site";
import { providerName, scrapeCharts, V3_PATH } from "@/lib/v3";
import type { V3 } from "@/lib/v3";

/**
 * The home page's Scrape tab on v3.1 data, in the v2 track layout (the same ranked columns and grey controls), two charts
 * to a row on wide screens as on AI Sandbox Bench. Each provider appears once, at its best documented config, with that
 * config named under its column.
 */
export function V3ScrapeView({ data }: { data: V3 }) {
  const charts = scrapeCharts(data);
  const fields = data.design.fieldsPerTask.join(" or ");
  const names = (ids: readonly string[]): string => ids.map(providerName).join(", ");
  return (
    <>
      <div className="grid gap-4 pt-6 xl:grid-cols-2">
      <Chart heading="h3" id="answers" title="Answers in the response" note={`share of ${data.summary.fairness.rawTasks} real pages where the provider's own response held all ${fields} answers, checked by script, no model`}>
        <Bars rows={charts.answers} empty="No results." scaleMax={1} />
      </Chart>
      <Chart heading="h3" id="done" title="Tasks done" note={`the agent (${data.model === "claude-haiku-5-5" ? MODEL : data.model}) read the provider's response and got every answer, mean of ${data.summary.fairness.agentRuns} runs. Grey bars are controls`}>
        <Bars rows={charts.done} empty="No results." scaleMax={1} />
      </Chart>
      <Chart heading="h3" id="cost" title="Cost per finished task" note="provider spend divided by tasks done, failures included. The model's own cost isn't counted">
        <Bars rows={charts.cost} empty="No costs." />
      </Chart>
      <Chart heading="h3" id="time" title="Time per call" note="median provider call, lower is better">
        <Bars rows={charts.time} empty="No timings." />
      </Chart>
      <Chart heading="h3" id="errors" title="Errors" note="share of provider calls that failed, lower is better">
        <Bars rows={charts.errors} empty="No calls." scaleMax={1} />
      </Chart>
      <section className="surface flex flex-col justify-between gap-6 p-4 text-sm sm:p-6">
        <div className="space-y-3">
          {charts.unranked.length ? <p className="text-neutral-7">Not ranked (no complete run): {names(charts.unranked)}.</p> : null}
          {charts.notTested.length ? <p className="text-neutral-7">Not tested on scrape: {names(charts.notTested)}.</p> : null}
        </div>
        <p>
          <TextLink href={V3_PATH}>Full scrape results: sources, page types, intervals and settings</TextLink>
        </p>
      </section>
      </div>
      <section className="pt-8">
        <h3 className="text-base font-medium">Every config</h3>
        <p className="mt-1 max-w-3xl text-xs text-pretty text-neutral-7">default and recommended settings side by side, raw and agent mode</p>
        <div className="mt-4">
          <ModesBoard data={data} bars={false} />
        </div>
      </section>
      <div className="pt-4">
        <ScoringNotes data={data} />
      </div>
    </>
  );
}
