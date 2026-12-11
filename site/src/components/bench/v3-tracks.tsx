import { Bars } from "@/components/bench/charts";
import { Chart } from "@/components/bench/bench-page";
import { MODEL } from "@/lib/site";
import { listText } from "@/lib/catalog";
import { pct } from "@/lib/v3";
import { campaignDay, rerunNotes, trackCharts, trackLabel } from "@/lib/v3-tracks";
import type { V3Track } from "@/lib/v3-tracks";

/**
 * One of v3's search, documents, map and crawl tracks on the home page, laid out as the v3.1 Scrape tab: ranked columns
 * two to a row on wide screens, from the ranked providers on the tasks they all ran. Chart ids start with the track, so
 * a link to one opens this tab.
 */
export function V3TrackView({ track }: { track: V3Track }) {
  const charts = trackCharts(track);
  const id = (chart: string): string => `${track.track}-${chart}`;
  return (
    <>
      <p className="max-w-3xl pt-6 text-base text-pretty text-neutral-7">
        v3 {trackLabel(track).toLowerCase()}, campaign {track.campaign}, run {campaignDay(track)}. {track.frozenTasks} tasks frozen, {track.eligibleTasks} kept by the controls, {track.scoredTasks} scored. Controls on the frozen tasks: model alone {pct(track.controls.noTool)}, correct evidence given {pct(track.controls.correctPage)}. Ranked providers are compared on the {track.sharedTasks} tasks they all ran.
      </p>
      <div className="grid gap-4 pt-6 xl:grid-cols-2">
        <Chart heading="h3" id={id("raw")} title="Raw on shared tasks" note={`share of the ${track.sharedTasks} shared tasks the provider's own response answered, checked by script, no model`}>
          <Bars rows={charts.raw} empty="No results." scaleMax={1} />
        </Chart>
        <Chart heading="h3" id={id("agent")} title="Agent on shared runs" note={`the agent (${MODEL}) read the provider's response: ${track.agentSharedRuns} runs, each shared task three times`}>
          <Bars rows={charts.agent} empty="No results." scaleMax={1} />
        </Chart>
        <Chart heading="h3" id={id("cost")} title="Cost per solved raw task" note={`the run's provider spend, raw and agent calls, divided by raw tasks solved. The model's own cost isn't counted${charts.noCost.length ? `. Cost per solve unavailable: ${listText(charts.noCost)} solved no raw tasks` : ""}`}>
          <Bars rows={charts.cost} empty="No costs." />
        </Chart>
        <Chart heading="h3" id={id("time")} title="Time per raw call" note="median provider call in raw mode, lower is better">
          <Bars rows={charts.time} empty="No timings." />
        </Chart>
        <Chart heading="h3" id={id("errors")} title="Errors" note="share of raw-mode provider calls that failed, lower is better">
          <Bars rows={charts.errors} empty="No calls." scaleMax={1} />
        </Chart>
        <section className="surface flex flex-col gap-3 p-4 text-sm text-neutral-7 sm:p-6">
          {charts.notRanked.length ? <p>Not ranked: {charts.notRanked.join("; ")}.</p> : null}
          {charts.leftOut.length ? <p>Not run on this track: {charts.leftOut.join(", ")}.</p> : null}
          {rerunNotes(track).map((note) => (
            <p key={note}>{note}</p>
          ))}
          <p>Run {track.runId}.</p>
        </section>
      </div>
    </>
  );
}
