"use client";

import { useState } from "react";
import { Chart, Chips } from "@/components/bench/bench-page";
import { Bars } from "@/components/bench/charts";
import { SectionTitle } from "@/components/site/section-title";
import { PROBE_LABELS, PROVIDER_TRACKS_ID, isCeiling, probeCharts, probeDay, probes } from "@/lib/provider-tracks";
import type { Probe } from "@/lib/provider-tracks";

const PASS_NOTES: Record<Probe["probe"], string> = {
  speed: "share of fixture pages whose response came back right, checked by script",
  rendering: "share of JavaScript-rendered fixture pages whose rendered content came back, checked by script",
  fidelity: "share of fixture pages whose output kept the tables and links and left out the boilerplate, checked by script",
  freshness: "share of fixture pages answered right across the cache checks, checked by script",
  "extraction-hard": "share of hard fixture pages whose schema fields came back right: decoy prices and SKUs, a spec grid beside the previous model's, a price with superscript cents, plan columns laid out column by column, units to convert. Checked by script",
  extraction: "share of clean fixture pages whose schema fields came back right, checked by script",
};

/** Speed and both extraction tracks add p95 and price; freshness leads with the default-cache result. */
function ProbeView({ probe }: { probe: Probe }) {
  const charts = probeCharts(probe);
  const ceiling = isCeiling(probe);
  const label = PROBE_LABELS[probe.probe];
  const full = probe.probe === "speed" || probe.probe.startsWith("extraction");
  return (
    <>
      <p className="max-w-3xl pt-6 text-base text-pretty text-neutral-7">
        {label}, campaign {probe.campaign}, run {probeDay(probe)}. {probe.eligible} of {probe.tasks} frozen pages passed the controls, {probe.excludedWindows} excluded. One call per page to each provider&apos;s own API, no agent.
      </p>
      <div className="grid gap-4 pt-6 xl:grid-cols-2">
        {probe.probe === "freshness" ? (
          <Chart heading="h3" title="Fresh with default cache" note="times the provider returned the page's new revision right after it changed, at its default cache setting; the figure under each name is with the cache turned off">
            <Bars rows={charts.defaultCache} empty="No results." scaleMax={1} />
          </Chart>
        ) : null}
        <Chart heading="h3" title={ceiling ? "Pages right (a ceiling)" : "Pages right"} note={ceiling ? `every provider here got ${charts.pass[0]?.text ?? ""} on clean fixture pages, so this shows the ceiling, not a ranking. Speed and price tell them apart${probe.probe === "extraction" ? ", and so do the hard pages" : ""}` : PASS_NOTES[probe.probe]}>
          <Bars rows={charts.pass} empty="No results." scaleMax={1} />
        </Chart>
        <Chart heading="h3" title="Median call" note="p50 time per call, lower is better">
          <Bars rows={charts.p50} empty="No timings." />
        </Chart>
        {full ? (
          <>
            <Chart heading="h3" title="Slow calls (p95)" note="95% of calls finished within this time, lower is better">
              <Bars rows={charts.p95} empty="No timings." />
            </Chart>
            <Chart heading="h3" title="Price per 1,000 pages" note="from the provider's reported spend where it reports one, else its list price, lower is better">
              <Bars rows={charts.price} empty="No prices." />
            </Chart>
          </>
        ) : null}
        <section className="surface flex flex-col gap-3 p-4 text-sm text-neutral-7 sm:p-6">
          {probe.probe === "rendering" ? <p>No provider got the js family, where the value loads 1.5 s after the page does: each returned the page before that timer fired.</p> : null}
          {probe.probe === "extraction-hard" ? (
            <p>
              The superscript price split them: Context.dev, Firecrawl and Linkup read $319<sup>34</sup> as 31934 on every seed, while String got it right every time. String and Firecrawl gave the 12-pack total where we asked for the per-unit price (2 and 1 of 3 seeds).
            </p>
          ) : null}
          {charts.errors.length ? <p>Errors: {charts.errors.join("; ")}.</p> : null}
          {charts.leftOut.map((l) => (
            <p key={l}>Not run: {l}.</p>
          ))}
        </section>
      </div>
    </>
  );
}

/** The provider tracks under the task tracks, with the same tabs and cards. */
export function ProviderTracks() {
  const [probeName, setProbeName] = useState<Probe["probe"]>(probes[0]?.probe ?? "speed");
  const probe = probes.find((p) => p.probe === probeName);
  return (
    <section id={PROVIDER_TRACKS_ID} aria-labelledby="provider-tracks-title" className="scroll-mt-4 pt-12 md:pt-16">
      <SectionTitle id="provider-tracks-title">Provider tracks</SectionTitle>
      <p className="max-w-3xl pb-2 text-base text-pretty text-neutral-7">
        Probes of each API on its own: speed, JavaScript rendering, output fidelity, freshness and structured extraction, on pages we host, so the right answer is known.
      </p>
      <div className="pt-2">
        <Chips
          label="Provider track"
          wide
          value={probeName}
          onChange={(id) => setProbeName(id as Probe["probe"])}
          options={probes.map((p) => ({ id: p.probe, label: PROBE_LABELS[p.probe], sub: `${p.tasks} pages` }))}
        />
      </div>
      {probe ? <ProbeView probe={probe} /> : null}
    </section>
  );
}
