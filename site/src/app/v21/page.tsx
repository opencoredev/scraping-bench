import type { Metadata } from "next";
import { Breadcrumbs, PageIntro, PageShell, Section, TextLink } from "@/components/site/chrome";
import { CallsTable, PairedTable, placement, TrackTable, VerdictMatrix } from "@/components/bench/v21";
import { REPO, pageMetadata } from "@/lib/site";
import { dayText, evaluationLabel, providerName, timeText, usdText, v21, V21_RESULTS_DIR, type V21Track } from "@/lib/v21";

export const metadata: Metadata = pageMetadata({
  title: "v2.1 live campaign: retail anti-bot, client-rendered pages and JSON APIs",
  description: `Fresh paid calls on ${dayText(v21.window.firstCall)}: nine scrape APIs on the same ${v21.tasks.length} real pages, default and tuned settings, graded by script. Separate from the frozen v2 scores.`,
  path: "/v21",
});

const RETAILER: Record<string, string> = { amazon: "Amazon", homedepot: "Home Depot", lowes: "Lowe's", walmart: "Walmart", nordstrom: "Nordstrom", saks: "Saks Fifth Avenue", gucci: "Gucci" };
const label = (taskId: string): string => {
  const t = v21.tasks.find((x) => x.id === taskId);
  if (!t) return taskId;
  if (t.retailer) return `${RETAILER[t.retailer] ?? t.retailer} ${/-pdp-/.test(t.id) ? "product page" : /faq/.test(t.id) ? "FAQ" : "returns policy"}`;
  return `${t.site}${t.kind === "rendered-field" || t.kind === "api-fetch" ? ` ${new URL(t.url).pathname.split("/").filter(Boolean).slice(-2).join("/")}` : ""}`;
};

const INTRO: Record<V21Track["kind"], string> = {
  hardened: "Two pages per named retailer, one product page and one policy page. Each check is a phrase seen in the page's own body in a real browser on a residential connection, never its title or URL. Challenge pages are detected separately, so a block counts as a block, not as a content failure.",
  "rendered-field": "Public sites that ship an empty shell and fill it with JavaScript. The requested value is absent from the initial HTML and its scripts; a browser shows it; the key comes from the site's own API. Versioned pages, so the key cannot move.",
  "api-fetch": "Registry and REST JSON URLs. The body must still parse as strict JSON with the right types. Status is not scored: only String reports the target's HTTP status (an x-status-code header), and the other APIs don't expose it.",
  "markdown-structure": "Docs pages whose <title> differs from their H1. Raw: is the first Markdown H1 the page's H1? Agent: does Haiku return the H1 exactly? Includes the Typer and Context.dev pages where String's v2 agent took the title instead.",
  drift: "Project pages on PyPI, npm and GitHub. The key is the registry's latest version when the cohort froze; a release published before the call also counts as correct.",
};

const tunedNote = (track: V21Track): string | null => {
  const declared = v21.declaredNotRun.filter((d) => d.taskIds.some((id) => v21.tasks.find((t) => t.id === id)?.kind === track.kind));
  return declared.length ? declared.map((d) => `${providerName(d.provider)}'s ${d.lane} lane was not run on these pages: ${d.reason}.`).join(" ") : null;
};

/** Who the not-run units belong to and why, from the per-unit records. */
const notRunText = (): string => {
  const units = v21.tracks.flatMap((t) => t.perTask).filter((u) => u.verdict === "not run");
  const by = [...new Set(units.map((u) => u.provider))].map((p) => {
    const reasons = [...new Set(units.filter((u) => u.provider === p).map((u) => (/wallet floor/.test(u.note) ? "stopped by its wallet floor" : u.note)))];
    return `${providerName(p)} units ${reasons.join(", ")}`;
  });
  return units.length === v21.coverage.missingUnits ? by.join("; ") : "missing";
};

/** Strict JSON is the score; this says how many failures were only a code fence or similar Markdown wrapping. */
const lenientText = (track: V21Track): string => {
  const cells = track.cells.filter((c) => c.lane === "default" && c.lenientPass > 0);
  return cells.length
    ? `Not counted as a pass: ${cells.map((c) => `${providerName(c.provider)} (${c.lenientPass})`).join(", ")} returned bodies whose fields check out once the Markdown wrapping, usually a code fence, is removed. An agent piping the body to a JSON parser would still fail on them.`
    : "No failure here was only Markdown wrapping.";
};

/** Provider-reported target status, as a diagnostic beside the score. */
const statusText = (track: V21Track): string => {
  const cells = track.cells.filter((c) => c.statusReported.reported > 0);
  if (!cells.length) return "No API in this run reported the target's status.";
  return `${cells.map((c) => `${providerName(c.provider)} ${c.lane}: reported status matched the expected status on ${c.statusReported.matched} of ${c.statusReported.reported} graded responses`).join("; ")}. On the missing GitHub repository String reported the expected 404, but its adapter treats a 4xx target as an error and keeps no body, so that unit counts as a provider error.`;
};

export default function V21Page() {
  const run = v21.providers.filter((p) => p.status === "run");
  const notRun = v21.providers.filter((p) => p.status === "not-run");
  const spend = v21.spend;
  return (
    <PageShell>
      <Breadcrumbs trail={[{ name: "v2.1 live campaign", path: "/v21" }]} />
      <PageIntro title="v2.1 live campaign: real retail, client-rendered and API pages">
        <p>
          New paid calls on {dayText(v21.window.firstCall)}, {timeText(v21.window.firstCall)}–{timeText(v21.window.lastCall)} UTC, from one server. {run.length} scrape APIs fetched the same {v21.tasks.length} live pages with default settings and with each provider&apos;s documented tuned settings. A script graded every response. None of this changes the <TextLink href="/#v2">frozen v2 scores</TextLink>, which measure docs and registry pages.
        </p>
        <p>
          {v21.coverage.submittedUnits} of {v21.coverage.expectedUnits} expected results are graded{v21.coverage.missingUnits ? `; the other ${v21.coverage.missingUnits} are ${notRunText()}, shown as not run and left out of the ranks` : ""}. Blocked pages, timeouts and provider errors stay in every denominator.
          {notRun.map((p) => ` ${p.name} was not run: ${p.status === "not-run" ? p.reason : ""}`).join("")}
        </p>
        <p>
          There is no overall winner. The five tracks test different things and have no agreed weights, so each is reported on its own, with 95% intervals. With 3 to 14 pages per track, most gaps between providers can&apos;t be resolved: a score marked ≈ top has a 95% interval that overlaps the top score&apos;s interval. That means the gap is unresolved, not that the two are equal.
        </p>
      </PageIntro>

      {v21.tracks.map((track) => {
        const note = tunedNote(track);
        const evaluations = [...new Set(track.cells.map((c) => c.evaluation))];
        const stringLines = placement(track, "string");
        return (
          <Section key={track.kind} id={track.kind} title={track.label} note={`${track.tasks} pages · pass = ${track.success}`}>
            <div className="max-w-prose space-y-3 pb-6 text-sm text-pretty text-muted-foreground">
              <p>{INTRO[track.kind]}</p>
              {note ? <p>{note}</p> : null}
              {v21.corrections.map((c) =>
                c.kind === "drop-assertion" ? (
                  v21.tasks.find((t) => t.id === c.taskId)?.kind === track.kind ? (
                    <p key={c.taskId + c.text}>
                      <span className="text-foreground">Correction after the run:</span> the {label(c.taskId)} check &ldquo;{c.text}&rdquo; was dropped: {c.short}. Under the frozen check these scores were:{" "}
                      {track.frozenRule.map((f) => `${providerName(f.provider)} ${f.lane} ${f.pass}/${f.n}`).join(", ")}.
                    </p>
                  ) : null
                ) : c.changes.some((x) => x.track === track.kind) ? (
                  <p key={c.commit}>
                    <span className="text-foreground">Grader fix after the run:</span> {c.short}. Before the fix:{" "}
                    {c.changes
                      .filter((x) => x.track === track.kind)
                      .map((x) => `${providerName(x.provider)} ${x.lane} ${x.evaluation === "raw" ? "raw" : "agent"} ${x.before}/${x.n} (now ${x.after}/${x.n})`)
                      .join(", ")}
                    .
                  </p>
                ) : null,
              )}
              {track.kind === "api-fetch" ? (
                <>
                  <p>{lenientText(track)}</p>
                  <p>{statusText(track)}</p>
                </>
              ) : null}
              {stringLines.length ? (
                <p>
                  <span className="text-foreground">String:</span> {stringLines.join(" ")}
                </p>
              ) : null}
            </div>
            <TrackTable track={track} />
            {evaluations.map((e) => (
              <div key={e} className="pt-6">
                <h3 className="pb-3 text-sm font-medium">Default → tuned, same pages{evaluations.length > 1 ? `, ${evaluationLabel(e).toLowerCase()}` : ""}</h3>
                <PairedTable track={track} evaluation={e} />
              </div>
            ))}
            <details className="group pt-6" open={track.kind === "hardened"}>
              <summary className="cursor-pointer text-sm text-muted-foreground outline-none select-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-foreground/40">
                <span className="group-open:hidden">Show</span>
                <span className="hidden group-open:inline">Hide</span> every page and provider
              </summary>
              <div className="space-y-8 pt-4">
                {evaluations.map((e) => (
                  <div key={e}>
                    {evaluations.length > 1 ? <h3 className="pb-3 text-sm font-medium">{evaluationLabel(e)}</h3> : null}
                    <VerdictMatrix data={v21} track={track} evaluation={e} label={label} />
                  </div>
                ))}
              </div>
            </details>
          </Section>
        );
      })}

      <Section id="calls" title="Calls, errors, speed and cost" note={`${run.reduce((a, p) => a + (p.status === "run" ? p.calls : 0), 0)} provider calls`}>
        <div className="max-w-prose space-y-3 pb-6 text-sm text-pretty text-muted-foreground">
          <p>
            One provider call served both the raw check and the Haiku answer for its page, so nothing was fetched twice. Time is the whole call, over calls that returned a body. First byte is when the first chunk of the provider&apos;s response body arrived, and only when the call made a single request to the provider; most of these APIs send nothing until the scrape is done, so it sits close to the full time.
          </p>
          <p>
            Provider spend: {usdText(spend.providersSettledUsd)} at list price{spend.providersUnresolvedUsd ? `, plus ${usdText(spend.providersUnresolvedUsd)} reserved for calls with no recorded outcome` : ""}
            {spend.providerUncertainCalls ? ` (${spend.providerUncertainCalls} calls with an unknown bill are counted at their reserved maximum)` : ""}. Haiku extraction: {spend.modelAttempts} calls, {usdText(spend.modelUsd)} at list price{spend.modelFailedAttempts ? `, ${spend.modelFailedAttempts} failed` : ""}; {spend.truncatedEvidence} responses were cut at the 12,000-byte evidence cap before Haiku read them.
          </p>
        </div>
        <CallsTable data={v21} />
      </Section>

      <Section id="limits" title="What this does and doesn't show">
        <ul className="max-w-prose list-disc space-y-2 pl-5 text-sm text-pretty text-muted-foreground">
          <li>One day, one server, one attempt per page. A retailer that blocked a provider today may not tomorrow, and the reverse.</li>
          <li>The agent column is one Haiku 5.5 turn reading the stored response (the first turn of the v2 agent, replayed), not the v2 multi-call agent loop.</li>
          <li>Tuned settings are each provider&apos;s documented options. Several providers have no browser switch, so their tuned lane changes caching or extraction only. A tuned label does not show a browser ran.</li>
          <li>Jina&apos;s per-call token budget was raised from v2&apos;s 5,000 to {Number(v21.inputs.env.WEB_BENCH_JINA_TOKEN_BUDGET).toLocaleString("en-US")} for both lanes, so long pages are fetched rather than rejected by our own cost guard.</li>
          <li>Costs are list prices from each provider&apos;s pricing page. The budget guards count a call whose bill the API didn&apos;t report at its worst case, so their totals overstate what the wallets lost.</li>
          <li>Wallet floors and caps were checked before every call: providers ${v21.inputs.capUsd.providers}, Haiku ${v21.inputs.capUsd.model}, total ${v21.inputs.capUsd.total}. No credits were bought.</li>
        </ul>
      </Section>

      <Section id="sources" title="Data">
        <div className="max-w-prose space-y-3 text-sm text-pretty text-muted-foreground">
          <p>
            Cohort, keys and settings were frozen before the first campaign call:{" "}
            <a className="text-foreground underline decoration-foreground/30 underline-offset-[3px]" href={`${REPO}/blob/main/${V21_RESULTS_DIR}/manifest.json`}>
              manifest.json
            </a>{" "}
            (SHA-256 <code className="text-xs">{v21.inputs.manifestSha256.slice(0, 12)}…</code>), with the browser and API evidence for each key in{" "}
            <a className="text-foreground underline decoration-foreground/30 underline-offset-[3px]" href={`${REPO}/blob/main/${V21_RESULTS_DIR}/freeze-log.json`}>
              freeze-log.json
            </a>
            . {v21.corrections.length ? `Scores use ${v21.corrections.length} documented grader correction${v21.corrections.length === 1 ? "" : "s"} (corrections.json); report-frozen.json grades the same rows with the frozen rules. ` : ""}Every call&apos;s request settings, timing and bill are in calls.jsonl, every graded unit in report.json, and every row (with the response body replaced by its hash) in rows.jsonl, all under <code className="text-xs">{V21_RESULTS_DIR}</code>. Response bodies stay private.
          </p>
        </div>
      </Section>
    </PageShell>
  );
}
