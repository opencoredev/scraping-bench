import { colorOf } from "@/lib/colors";
import { ciText, evaluationLabel, laneLabel, msText, providerName, usdText, verdictOf, VERDICTS, type V21, type V21Track } from "@/lib/v21";

/**
 * v2.1 live campaign views. Server components, no client JS; the per-task matrices sit in native <details>.
 * Direction: the site's own v2 tables (mono numerals, provider colours, hairline rules); the signature element is
 * the verdict matrix, one glyph pair (default | tuned) per page and provider, so blocks read apart from failures.
 */

const TONE: Record<string, string> = {
  pass: "text-foreground",
  block: "text-[oklch(0.72_0.16_60)]",
  fail: "text-muted-foreground",
  error: "text-[oklch(0.68_0.2_25)]",
  none: "text-muted-foreground/50",
};

function ProviderLabel({ id }: { id: string }) {
  return (
    <span className="inline-flex items-center gap-2">
      <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full" style={{ background: colorOf(id) }} />
      {providerName(id)}
    </span>
  );
}

/** One track's scores: rows are providers, columns are lane × evaluation views. Only complete cells are ranked. */
export function TrackTable({ track }: { track: V21Track }) {
  const views = [...track.views].sort((a, b) => (a.evaluation === b.evaluation ? (a.lane === "default" ? -1 : 1) : a.evaluation === "raw" ? -1 : 1));
  const first = views[0];
  const order = first ? [...first.ranked.map((r) => r.provider), ...first.incomplete.map((r) => r.provider)] : [];
  const all = [...new Set([...order, ...track.cells.map((c) => c.provider)])];
  const agent = views.some((x) => x.evaluation !== "raw");
  return (
    <div className="surface relative overflow-x-auto px-4 py-2 sm:px-6">
      <table className="w-full min-w-[620px] text-left text-sm tabular-nums">
        <caption className="sr-only">{track.label}: pages that passed, per provider and settings, with 95% intervals</caption>
        <thead className="text-xs text-muted-foreground">
          <tr className="border-b border-border">
            <th scope="col" className="py-2 pr-4 font-normal">Provider</th>
            {views.map((v) => (
              <th key={`${v.lane}${v.evaluation}`} scope="col" className="py-2 pr-4 font-normal">
                {laneLabel(v.lane)}
                {agent ? <span className="block">{evaluationLabel(v.evaluation)}</span> : null}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {all.map((id) => (
            <tr key={id} className="border-b border-border/60 align-top">
              <th scope="row" className="py-2.5 pr-4 font-medium">
                <ProviderLabel id={id} />
              </th>
              {views.map((v) => {
                const r = v.ranked.find((x) => x.provider === id);
                const inc = v.incomplete.find((x) => x.provider === id);
                const k = `${v.lane}${v.evaluation}`;
                if (r)
                  return (
                    <td key={k} className="py-2.5 pr-4">
                      <span className="text-foreground">
                        {r.pass}/{r.n}
                      </span>
                      {r.tiedWithLeader ? (
                        <span className="ml-1.5 text-xs text-muted-foreground" title="Its 95% interval overlaps the top score's interval">
                          ≈ top
                        </span>
                      ) : null}
                      <span className="block text-xs text-muted-foreground">{ciText(r.ci)}</span>
                    </td>
                  );
                if (inc)
                  return (
                    <td key={k} className="py-2.5 pr-4 text-muted-foreground">
                      {inc.pass}/{inc.n}
                      <span className="block text-xs">{inc.missing} not run, unranked</span>
                    </td>
                  );
                return (
                  <td key={k} className="py-2.5 pr-4 text-muted-foreground">
                    not run
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const ordinal = (n: number) => `${n}${n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th"}`;

/** Where one provider placed in each view of a track, in words. Equal scores share a place; overlapping intervals are ties. */
export function placement(track: V21Track, provider: string): string[] {
  return track.views.flatMap((v) => {
    const r = v.ranked.find((x) => x.provider === provider);
    const lead = v.ranked[0];
    if (!r || !lead) return [];
    const place = 1 + v.ranked.filter((x) => x.rate > r.rate).length;
    const level = v.ranked.filter((x) => x.rate === r.rate && x.provider !== provider).map((x) => providerName(x.provider));
    const overlapping = v.ranked.filter((x) => x.tiedWithLeader && x.rate !== lead.rate).length;
    const view = `${laneLabel(v.lane)}, ${v.evaluation === "raw" ? "raw response" : evaluationLabel(v.evaluation).replace("Agent", "agent")}`;
    const where =
      place === 1
        ? `${level.length ? `level with ${level.join(" and ")} on ` : ""}the top score${overlapping ? `; ${overlapping} lower ${overlapping === 1 ? "score's interval overlaps" : "scores' intervals overlap"} its interval, so the lead is unresolved` : ""}`
        : r.tiedWithLeader
          ? `${ordinal(place)} of ${v.ranked.length}${level.length ? ` (level with ${level.join(" and ")})` : ""}; its interval overlaps the top score's, so the gap is unresolved`
          : `${ordinal(place)} of ${v.ranked.length}${level.length ? ` (level with ${level.join(" and ")})` : ""}, below the top score's interval`;
    return [`${view}: ${r.pass}/${r.n}, ${where}.`];
  });
}

export function Legend({ verdicts }: { verdicts: readonly string[] }) {
  return (
    <ul className="flex flex-wrap gap-x-5 gap-y-1.5 text-xs text-muted-foreground">
      {verdicts.map((v) => {
        const d = verdictOf(v);
        return (
          <li key={v} className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className={TONE[d.tone]}>
              {d.glyph}
            </span>
            {d.label}
          </li>
        );
      })}
      <li>Each cell: default settings, then tuned</li>
    </ul>
  );
}

/** Pages × providers; each cell is the default then the tuned verdict for one evaluation. */
export function VerdictMatrix({ data, track, evaluation, label }: { data: V21; track: V21Track; evaluation: string; label: (taskId: string) => string }) {
  const tasks = data.tasks.filter((t) => t.kind === track.kind);
  const providers = data.providers.filter((p) => p.status === "run").map((p) => p.id);
  const at = (taskId: string, provider: string, lane: "default" | "tuned") => track.perTask.find((u) => u.taskId === taskId && u.provider === provider && u.lane === lane && u.evaluation === evaluation);
  const order = Object.keys(VERDICTS);
  const used = [...new Set(track.perTask.filter((u) => u.evaluation === evaluation).map((u) => u.verdict))].sort((a, b) => order.indexOf(a) - order.indexOf(b));
  return (
    <div className="space-y-4">
      <Legend verdicts={[...used, ...(used.includes("not run") ? [] : ["not run"])]} />
      <div className="surface relative overflow-x-auto px-4 py-2 sm:px-6">
        <table className="w-full min-w-[760px] text-left text-xs">
          <caption className="sr-only">
            {track.label}, {evaluationLabel(evaluation)}: verdict per page and provider, default then tuned
          </caption>
          <thead className="text-muted-foreground">
            <tr className="border-b border-border">
              <th scope="col" className="py-2 pr-3 font-normal">
                Page
              </th>
              {providers.map((p) => (
                <th key={p} scope="col" className="px-1 py-2 text-center font-normal">
                  {providerName(p)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {tasks.map((t) => (
              <tr key={t.id} className="border-b border-border/50">
                <th scope="row" className="py-2 pr-3 font-normal">
                  <a href={t.url} className="text-foreground hover:underline" rel="nofollow noopener">
                    {label(t.id)}
                  </a>
                </th>
                {providers.map((p) => {
                  const pair = (["default", "tuned"] as const).map((lane) => at(t.id, p, lane));
                  const title = pair.map((u, i) => `${i === 0 ? "Default" : "Tuned"}: ${u ? verdictOf(u.verdict).label + (u.note ? ` (failed: ${u.note})` : "") : "not run"}`).join("; ");
                  return (
                    <td key={p} className="px-1 py-2 text-center text-sm leading-none tracking-[0.2em]" title={title}>
                      <span aria-hidden="true">
                        {pair.map((u, i) => {
                          const d = verdictOf(u?.verdict ?? "not run");
                          return (
                            <span key={i} className={TONE[d.tone]}>
                              {d.glyph}
                            </span>
                          );
                        })}
                      </span>
                      <span className="sr-only">{title}</span>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** Paired default → tuned outcomes per provider, only for units graded in both lanes. */
export function PairedTable({ track, evaluation }: { track: V21Track; evaluation: string }) {
  const rows = track.paired.filter((p) => p.evaluation === evaluation && p.recovered + p.lost + p.bothPass + p.bothFail > 0);
  if (!rows.length) return null;
  return (
    <div className="surface relative overflow-x-auto px-4 py-2 sm:px-6">
      <table className="w-full min-w-[520px] text-left text-sm tabular-nums">
        <caption className="sr-only">{track.label}: what tuned settings changed against default settings on the same pages</caption>
        <thead className="text-xs text-muted-foreground">
          <tr className="border-b border-border">
            <th scope="col" className="py-2 pr-4 font-normal">Provider</th>
            <th scope="col" className="py-2 pr-4 font-normal">Fixed by tuning</th>
            <th scope="col" className="py-2 pr-4 font-normal">Broken by tuning</th>
            <th scope="col" className="py-2 pr-4 font-normal">Pass both</th>
            <th scope="col" className="py-2 pr-4 font-normal">Fail both</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.provider} className="border-b border-border/60">
              <th scope="row" className="py-2 pr-4 font-medium">
                <ProviderLabel id={r.provider} />
              </th>
              <td className="py-2 pr-4">{r.recovered}</td>
              <td className="py-2 pr-4">{r.lost}</td>
              <td className="py-2 pr-4 text-muted-foreground">{r.bothPass}</td>
              <td className="py-2 pr-4 text-muted-foreground">{r.bothFail}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const ERROR_LABEL: Record<string, string> = { timeout: "timeout", "http-4xx": "4xx", "http-5xx": "5xx", "rate-limited": "rate limit", blocked: "blocked", empty: "empty", network: "network", unsupported: "unsupported", other: "other" };

/** Every physical call, per provider: availability, errors, latency, first byte and cost. */
export function CallsTable({ data }: { data: V21 }) {
  return (
    <div className="surface relative overflow-x-auto px-4 py-2 sm:px-6">
      <table className="w-full min-w-[820px] text-left text-sm tabular-nums">
        <caption className="sr-only">Provider calls: how many returned a body, error classes, median and 90th percentile time, first byte, and cost</caption>
        <thead className="text-xs text-muted-foreground">
          <tr className="border-b border-border">
            <th scope="col" className="py-2 pr-4 font-normal">Provider</th>
            <th scope="col" className="py-2 pr-4 font-normal">Calls that returned a body</th>
            <th scope="col" className="py-2 pr-4 font-normal">Errors by class</th>
            <th scope="col" className="py-2 pr-4 font-normal">Median / p90 time</th>
            <th scope="col" className="py-2 pr-4 font-normal">Median first byte</th>
            <th scope="col" className="py-2 pr-4 font-normal">Cost</th>
          </tr>
        </thead>
        <tbody>
          {data.providers.map((p) =>
            p.status === "not-run" ? (
              <tr key={p.id} className="border-b border-border/60 text-muted-foreground">
                <th scope="row" className="py-2.5 pr-4 font-medium">
                  <ProviderLabel id={p.id} />
                </th>
                <td colSpan={5} className="py-2.5 pr-4">
                  Not run. {p.reason}
                </td>
              </tr>
            ) : (
              <tr key={p.id} className="border-b border-border/60 align-top">
                <th scope="row" className="py-2.5 pr-4 font-medium">
                  <ProviderLabel id={p.id} />
                </th>
                <td className="py-2.5 pr-4">
                  {p.ok}/{p.calls}
                  {p.skipped ? <span className="block text-xs text-muted-foreground">{p.skipped} stopped by a budget guard</span> : null}
                </td>
                <td className="py-2.5 pr-4 text-xs text-muted-foreground">
                  {Object.entries(p.errors).length
                    ? Object.entries(p.errors)
                        .sort((a, b) => b[1] - a[1])
                        .map(([k, n]) => `${n} ${ERROR_LABEL[k] ?? k}`)
                        .join(", ")
                    : "none"}
                </td>
                <td className="py-2.5 pr-4">
                  {msText(p.latencyMs.p50)} / {msText(p.latencyMs.p90)}
                  <span className="block text-xs text-muted-foreground">over {p.latencyMs.n} calls with a body</span>
                </td>
                <td className="py-2.5 pr-4">
                  {msText(p.ttfbMs.p50)}
                  <span className="block text-xs text-muted-foreground">
                    measured on {p.ttfbMs.n} of {p.ttfbMs.of}
                  </span>
                </td>
                <td className="py-2.5 pr-4">
                  {usdText(p.billedUsd)}
                  {p.wallet.kind !== "none" && p.wallet.unit !== "usd" ? (
                    <span className="block text-xs text-muted-foreground" title="Unknown bills count at their worst case, so this can exceed what the wallet actually lost">
                      {Math.round(p.wallet.used).toLocaleString("en-US")} {p.wallet.unit} counted by the guard
                    </span>
                  ) : null}
                </td>
              </tr>
            ),
          )}
        </tbody>
      </table>
    </div>
  );
}
