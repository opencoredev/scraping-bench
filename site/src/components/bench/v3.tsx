import { colorOf } from "@/lib/colors";
import { MODEL } from "@/lib/site";
import {
  byName,
  ciText,
  dayText,
  EXCLUSION_TEXT,
  fieldName,
  gapCiText,
  LABEL_TEXT,
  labelName,
  labelTier,
  pct,
  pointsText,
  providerName,
  sourceName,
  timeText,
  boardRows,
  type BoardRow,
  type V3,
  type V3Gap,
  type V3Interval,
  type V3Label,
  type V3FairnessEntry,
  type V3Settings,
  type V3Summary,
} from "@/lib/v3";

/**
 * v3 campaign views. Server components, no client JS.
 *
 * Direction brief (frontend-design):
 * 1. Reference: the site's own v2.1 page (hairline tables, tabular numerals, one dot per provider colour); the
 *    interval strips of a printed statistical appendix, where the bar is the claim and the point is secondary.
 * 2. Palette: the site tokens (foreground, muted-foreground, border) and PROVIDER_COLORS; the amber the v2.1 matrix
 *    uses for blocks marks the pilot banner, the one place on the page that asks for attention.
 * 3. Type: the site's IBM Plex Sans and tabular figures; no new faces.
 * 4. Layout: v2 and v3 side by side as one comparison table before any score, so the reader learns what changed
 *    before reading who did well.
 * 5. Signature: an interval strip per provider, operator-clustered bar over a platform-clustered hairline on one
 *    0–100 scale, so an unresolved difference is visible as overlap rather than read from numbers.
 * 6. Avoiding: gradients, a ranked chart for counts-only labels, any "tie" or "winner" wording. Tables sit in AI Sandbox
 *    Bench's raised cards (opencoredev/sandbox-bench), so this page reads as that site's sibling.
 */

export function ProviderLabel({ id }: { id: string }) {
  return (
    <span className="inline-flex items-center gap-2">
      <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full" style={{ background: colorOf(id) }} />
      {providerName(id)}
    </span>
  );
}

/** Scrolls inside itself on narrow screens, so the page never scrolls sideways. */
function Scroll({ children }: { children: React.ReactNode }) {
  return <div className="surface scroll-x-timeline relative overflow-x-auto px-4 py-2 sm:px-6">{children}</div>;
}

const TH = "py-2 pr-4 font-normal";
/** On phones a scrolling table takes its content's width, not its desktop minimum, so no column is padded wider than the space beside the sticky column. */
const FIT = " max-md:w-max max-md:min-w-0";
const TD = "py-2.5 pr-4";
/**
 * The first column of a table that scrolls sideways: it stays in view so every row keeps its provider name. The
 * background is opaque so scrolled cells pass under it. On phones, where Scroll adds a gutter and the tables scroll,
 * `before` paints the gutter left of the cell in the same background and `after` draws a hairline on its right edge,
 * which `sticky-edge` (globals.css) fades in once the table has scrolled. Pseudo-elements rather than box-shadow, which
 * table cells in the collapsed border model don't paint.
 */
const STICKY = [
  "sticky-edge sticky left-0 z-10 bg-neutral-2",
  "max-md:before:absolute max-md:before:inset-y-0 max-md:before:right-full max-md:before:w-4 max-md:before:bg-neutral-2",
  "max-md:after:absolute max-md:after:inset-y-0 max-md:after:right-0 max-md:after:w-px max-md:after:bg-border",
].join(" ");

/** The pilot banner. Shown only while the data's phase is pilot. */
export function PilotBanner({ data }: { data: V3 }) {
  if (data.phase !== "pilot") return null;
  return (
    <aside role="note" aria-label="Pilot data" className="mt-6 border-l-2 border-[oklch(0.72_0.16_60)] bg-[oklch(0.72_0.16_60/0.08)] py-3 pr-4 pl-4 text-sm text-pretty">
      <p className="font-medium text-[oklch(0.8_0.14_65)]">Pilot data, not the v3 results</p>
      <p className="mt-1 text-muted-foreground">
        Every score below comes from the dev pilot: {data.summary.frozenCore} practice tasks (campaign {data.campaign}) run to find harness bugs before the {data.design.core.tasks}-task core.
        Pilot tasks are kept apart from the core, so these numbers say nothing final about any provider. This page switches to the core results when they are published.
      </p>
    </aside>
  );
}

/** v2's scrape core next to v3's, row by row. */
export function ComparisonTable({ data }: { data: V3 }) {
  const { v2, design } = data;
  const docs = v2.families["docs-heading"] ?? 0;
  const labels = design.core.byLabel;
  const rows: readonly { readonly what: string; readonly v2: string; readonly v3: string }[] = [
    {
      what: "Pages",
      v2: `${v2.tasks} tasks on ${v2.sites} sites; ${docs} of them read a docs page's first heading`,
      v3: `${design.core.tasks} tasks on real pages from ${design.sources.length} sources: ${design.sources.map((s) => sourceName(s.source)).join(", ")}`,
    },
    {
      what: "Answer",
      v2: `${v2.fieldsPerTask.join(" or ")} field per task, a short string`,
      v3: `${design.fieldsPerTask.join(" or ")} fields per task (versions, dates, names, tags, licenses), all must be right`,
    },
    {
      what: "Answer keys",
      v2: "Fixed before the run",
      v3: "Fetched live from each site's official API during the task's own window, before and after the providers, plus a browser check that the page agrees",
    },
    {
      what: "Difficulty",
      v2: "Not labelled",
      v3: `Each task labelled by automatic probes: ${labels.static ?? 0} static, ${labels.js ?? 0} JS-rendered, ${labels.protected ?? 0} bot-protected`,
    },
    {
      what: "Controls",
      v2: "No tool, and the correct page given directly",
      v3: "The same two, each in its own live-key window, as gates before any provider call",
    },
    {
      what: "Settings",
      v2: "Each provider's defaults",
      v3: "Each provider's defaults, plus US location and cache off where the API allows; every provider's defaults are listed below",
    },
  ];
  return (
    <Scroll>
      <table className="w-full min-w-[560px] text-left text-sm">
        <caption className="sr-only">What the v2 scrape core measured and what v3 measures</caption>
        <thead className="text-xs text-muted-foreground">
          <tr className="border-b border-border">
            <th scope="col" className={`${TH} w-28`}>
              <span className="sr-only">Aspect</span>
            </th>
            <th scope="col" className={`${TH} w-[38%]`}>
              v2 scrape core
            </th>
            <th scope="col" className={TH}>
              v3
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.what} className="border-b border-border/60 align-top">
              <th scope="row" className={`${TD} font-medium`}>
                {r.what}
              </th>
              <td className={`${TD} text-muted-foreground`}>{r.v2}</td>
              <td className={`${TD} text-pretty`}>{r.v3}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Scroll>
  );
}

/** One row per source in the core the providers ran. */
export function SourcesTable({ data }: { data: V3 }) {
  return (
    <Scroll>
      <table className={`w-full min-w-[720px] text-left text-sm tabular-nums${FIT}`}>
        <caption className="sr-only">Sources in the v3 core: tasks, operators, difficulty labels, fields asked for and where the answer key comes from</caption>
        <thead className="text-xs text-muted-foreground">
          <tr className="border-b border-border">
            <th scope="col" className={`${TH} ${STICKY}`}>Source</th>
            <th scope="col" className={TH}>Core tasks</th>
            <th scope="col" className={TH}>Labels</th>
            <th scope="col" className={TH}>Fields asked for</th>
            <th scope="col" className={TH}>Answer key from</th>
          </tr>
        </thead>
        <tbody>
          {data.design.sources.map((s) => {
            const labels = (["static", "js", "protected"] as const).filter((l) => s.labels[l] > 0);
            return (
              <tr key={s.source} className="border-b border-border/60 align-top">
                <th scope="row" className={`${TD} ${STICKY} font-medium`}>
                  <a href={s.examplePage} rel="nofollow noopener" className="hover:underline">
                    {sourceName(s.source)}
                  </a>
                </th>
                <td className={TD}>
                  {s.coreTasks}
                  {s.operators > 1 ? <span className="block text-xs text-muted-foreground">{s.operators} operators</span> : null}
                </td>
                <td className={`${TD} text-muted-foreground max-md:w-36`}>{labels.map((l) => `${s.labels[l]} ${LABEL_TEXT[l].name.toLowerCase()}`).join(", ")}</td>
                <td className={`${TD} text-muted-foreground max-md:w-40`}>{s.fields.map((f) => fieldName(f.name)).join(", ")}</td>
                <td className={`${TD} text-muted-foreground max-md:w-40 max-md:pr-0`}>
                  {s.keyHosts.length === 1 ? <code className="text-xs">{s.keyHosts[0]}</code> : `the ${s.source === "shopify" ? "store" : "server"}'s own API`}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </Scroll>
  );
}

const settingText = (s: V3Settings) => ({
  cache: s.cache.kind === "off" ? "off" : "not settable",
  location: s.location.kind === "country" ? (s.location.country ?? "set") : "not settable",
});

/** Each provider's default request: the two harness settings in the table, every documented default in the details. */
export function SettingsTable({ data }: { data: V3 }) {
  const run = data.providers.flatMap((p) => (p.status === "run" ? [p] : []));
  return (
    <div className="space-y-4">
      <Scroll>
        <table className={`w-full min-w-[520px] text-left text-sm${FIT}`}>
          <caption className="sr-only">Settings each provider ran with: cache and location where the API exposes them, and what was left at its default</caption>
          <thead className="text-xs text-muted-foreground">
            <tr className="border-b border-border">
              <th scope="col" className={`${TH} ${STICKY}`}>Provider</th>
              <th scope="col" className={TH}>Cache</th>
              <th scope="col" className={TH}>Location</th>
              <th scope="col" className={TH}>Rendering, anti-bot, content filter</th>
            </tr>
          </thead>
          <tbody>
            {run.map((p) => {
              const t = settingText(p.settings);
              const sent = [p.settings.jsRendering, p.settings.antiBot, p.settings.contentFilter].some((x) => x.sent);
              return (
                <tr key={p.id} className="border-b border-border/60">
                  <th scope="row" className={`${TD} ${STICKY} font-medium`}>
                    <ProviderLabel id={p.id} />
                  </th>
                  <td className={TD}>{t.cache}</td>
                  <td className={TD}>{t.location}</td>
                  <td className={`${TD} text-muted-foreground max-md:w-36`}>{sent ? "changed from default" : "left at the API's default"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Scroll>
      <details className="group">
        <summary className="cursor-pointer text-sm text-muted-foreground outline-none select-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-foreground/40">
          <span className="group-open:hidden">Show</span>
          <span className="hidden group-open:inline">Hide</span> each provider&apos;s defaults, from its API docs
        </summary>
        <div className="space-y-6 pt-4">
          {run.map((p) => (
            <div key={p.id} className="grid gap-2 border-b border-border/60 pb-5 text-sm md:grid-cols-[10rem_1fr]">
              <h3 className="font-medium">
                <ProviderLabel id={p.id} />
              </h3>
              <dl className="grid gap-x-4 gap-y-1.5 text-pretty text-muted-foreground sm:grid-cols-[8rem_1fr]">
                {(
                  [
                    ["Request", p.settings.lane.note],
                    ["JS rendering", p.settings.jsRendering.note],
                    ["Anti-bot", p.settings.antiBot.note],
                    ["Content filter", p.settings.contentFilter.note],
                    ["Cache", p.settings.cache.note],
                    ["Location", p.settings.location.note],
                  ] as const
                ).map(([k, v]) => (
                  <div key={k} className="contents">
                    <dt className="text-foreground">{k}</dt>
                    <dd className="mb-1.5 sm:mb-0">{v}</dd>
                  </div>
                ))}
              </dl>
            </div>
          ))}
        </div>
      </details>
    </div>
  );
}

/**
 * The signature element: one 0–100 scale; the operator-clustered interval as a bar in the provider's colour, the
 * platform-clustered interval as a hairline under it, the point estimate as a tick.
 */
export function IntervalStrip({ id, rate, operatorCi, platformCi }: { id: string; rate: number | null; operatorCi: V3Interval; platformCi: V3Interval }) {
  const at = (x: number) => `${Math.min(100, Math.max(0, x * 100))}%`;
  const span = (ci: V3Interval) => (ci[0] === null || ci[1] === null ? null : { left: at(ci[0]), width: `${Math.max(0.6, (ci[1] - ci[0]) * 100)}%` });
  const op = span(operatorCi);
  const pl = span(platformCi);
  return (
    <span aria-hidden="true" className="relative block h-4 w-36 shrink-0">
      <span className="absolute inset-x-0 top-1/2 h-px bg-border" />
      {[0, 0.5, 1].map((t) => (
        <span key={t} className="absolute top-1 bottom-1 w-px bg-border" style={{ left: at(t) }} />
      ))}
      {op ? <span className="absolute top-[3px] h-1.5 rounded-[1px] opacity-70" style={{ ...op, background: colorOf(id) }} /> : null}
      {pl ? <span className="absolute top-[12px] h-px" style={{ ...pl, background: colorOf(id) }} /> : null}
      {rate === null ? null : <span className="absolute top-0 bottom-0 w-[2px] bg-foreground" style={{ left: `calc(${at(rate)} - 1px)` }} />}
    </span>
  );
}

function StripLegend() {
  return (
    <p className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-muted-foreground">
      <span className="inline-flex items-center gap-1.5">
        <span aria-hidden="true" className="inline-block h-1.5 w-5 rounded-[1px] bg-muted-foreground/70" />
        95% interval, operator clusters
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span aria-hidden="true" className="inline-block h-px w-5 bg-muted-foreground" />
        95% interval, platform clusters
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span aria-hidden="true" className="inline-block h-3 w-[2px] bg-foreground" />
        score
      </span>
      <span>Scale 0 to 100%</span>
    </p>
  );
}

/** A gap to the leader in words. Crossing zero is an unresolved difference, never a tie. */
export function gapText(g: V3Gap): string {
  const verdict =
    g.verdict === "unresolved difference"
      ? "unresolved difference"
      : g.verdict === "resolved"
        ? "resolved under both clusterings"
        : "resolved under operator clusters only, so it rests mainly on Shopify stores and Mastodon servers";
  return `${g.difference === null ? "n/a" : `${pointsText(g.difference)} pts`}, ${verdict} (exploratory)`;
}

function GapCell({ gap, leader }: { gap: V3Gap | undefined; leader: boolean }) {
  if (leader) return <span className="text-muted-foreground">observed leader</span>;
  if (!gap) return <span className="text-muted-foreground">–</span>;
  const op = gapCiText(gap.operatorCi);
  const pl = gapCiText(gap.platformCi);
  return (
    <>
      <span className="text-foreground">{gap.difference === null ? "n/a" : `${pointsText(gap.difference)} pts`}</span>
      <span className="block text-xs text-muted-foreground md:ml-1.5 md:inline">{gap.verdict === "unresolved difference" ? "unresolved difference" : gap.verdict === "resolved" ? "resolved" : "operator clusters only"}</span>
      {op ? <span className="block text-xs text-muted-foreground">operator {op}</span> : null}
      {pl ? <span className="block text-xs text-muted-foreground">platform {pl}</span> : null}
    </>
  );
}

/** The headline: every field right, ranked by score, with both clusterings and the gap to the observed leader. */
export function HeadlineTable({ summary }: { summary: V3Summary }) {
  return (
    <div className="space-y-4">
      <StripLegend />
      <Scroll>
        <table className={`w-full min-w-[820px] text-left text-sm tabular-nums${FIT}`}>
          <caption className="sr-only">Tasks with all fields right per provider, with 95% intervals under operator and platform clusters, exploratory tier and gap to the observed leader</caption>
          <thead className="text-xs text-muted-foreground">
            <tr className="border-b border-border">
              <th scope="col" className={`${TH} ${STICKY}`}>Provider</th>
              <th scope="col" className={TH}>All fields right</th>
              <th scope="col" className={TH}>
                <span className="sr-only">Intervals</span>
              </th>
              <th scope="col" className={TH}>Tier (exploratory)</th>
              <th scope="col" className={TH}>Gap to leader (exploratory)</th>
              <th scope="col" className={TH}>Answer in response</th>
            </tr>
          </thead>
          <tbody>
            {summary.headline.map((h) => {
              const op = ciText(h.allFields.operatorCi);
              const pl = ciText(h.allFields.platformCi);
              return (
                <tr key={h.provider} className="border-b border-border/60 align-top">
                  <th scope="row" className={`${TD} ${STICKY} font-medium`}>
                    <ProviderLabel id={h.provider} />
                  </th>
                  <td className={TD}>
                    <span className="text-foreground">
                      {countText(h.allFields.successes)}/{h.allFields.tasks}
                    </span>
                    <span className="ml-1.5 text-muted-foreground">{pct(h.allFields.rate)}</span>
                    {op ? <span className="block text-xs text-muted-foreground">operator {op}</span> : null}
                    {pl ? <span className="block text-xs text-muted-foreground">platform {pl}</span> : null}
                  </td>
                  <td className={`${TD} pt-3`}>
                    <IntervalStrip id={h.provider} rate={h.allFields.rate} operatorCi={h.allFields.operatorCi} platformCi={h.allFields.platformCi} />
                  </td>
                  <td className={TD}>{h.tier === "top" ? "top" : "below top"}</td>
                  <td className={TD}>
                    <GapCell gap={summary.gaps.find((g) => g.provider === h.provider)} leader={h.provider === summary.leader} />
                  </td>
                  <td className={TD}>
                    {h.inResponse.allFields.successes}/{h.inResponse.allFields.tasks}
                    <span className="ml-1.5 text-muted-foreground">{pct(h.inResponse.allFields.rate)}</span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Scroll>
    </div>
  );
}

const KIND_LABEL: Readonly<Record<keyof V3Summary["headline"][number]["byKind"], string>> = { text: "Text", identifier: "Identifier", date: "Date", "text-set": "Set" };

/** Share of fields right, with the by-kind breakdown, in headline order. */
export function FieldTable({ summary }: { summary: V3Summary }) {
  const kinds = (Object.keys(KIND_LABEL) as (keyof typeof KIND_LABEL)[]).filter((k) => summary.headline.some((h) => h.byKind[k].tasks > 0));
  return (
    <Scroll>
      <table className={`w-full min-w-[720px] text-left text-sm tabular-nums${FIT}`}>
        <caption className="sr-only">Share of fields right per provider, with 95% intervals and a breakdown by field kind</caption>
        <thead className="text-xs text-muted-foreground">
          <tr className="border-b border-border">
            <th scope="col" className={`${TH} ${STICKY}`}>Provider</th>
            <th scope="col" className={TH}>Fields right</th>
            <th scope="col" className={TH}>
              <span className="sr-only">Intervals</span>
            </th>
            {kinds.map((k) => (
              <th key={k} scope="col" className={TH}>
                {KIND_LABEL[k]}
              </th>
            ))}
            <th scope="col" className={TH}>Fields in response</th>
          </tr>
        </thead>
        <tbody>
          {summary.headline.map((h) => {
            const op = ciText(h.fieldAccuracy.operatorCi);
            return (
              <tr key={h.provider} className="border-b border-border/60 align-top">
                <th scope="row" className={`${TD} ${STICKY} font-medium`}>
                  <ProviderLabel id={h.provider} />
                </th>
                <td className={TD}>
                  {pct(h.fieldAccuracy.rate)}
                  {op ? <span className="block text-xs text-muted-foreground">operator {op}</span> : null}
                </td>
                <td className={`${TD} pt-3`}>
                  <IntervalStrip id={h.provider} rate={h.fieldAccuracy.rate} operatorCi={h.fieldAccuracy.operatorCi} platformCi={h.fieldAccuracy.platformCi} />
                </td>
                {kinds.map((k) => (
                  <td key={k} className={TD}>
                    {countText(h.byKind[k].successes)}/{h.byKind[k].tasks}
                  </td>
                ))}
                <td className={`${TD} text-muted-foreground`}>
                  {h.inResponse.fields.successes}/{h.inResponse.fields.tasks}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </Scroll>
  );
}

const plural = (n: number, noun: string): string => `${n} ${noun}${n === 1 ? "" : "s"}`;

/** A spread interval in whole points, or null when the label has none. */
const spreadCiText = (ci: V3Interval): string | null => (ci[0] === null || ci[1] === null ? null : `${Math.round(ci[0] * 100)} to ${Math.round(ci[1] * 100)} points`);

/** One difficulty label: ranked with intervals if it passes the per-label rule, otherwise counts in alphabetical order. */
export function LabelBlock({ label }: { label: V3Label }) {
  const text = LABEL_TEXT[label.label];
  const v = label.view;
  const ranked = label.inference === "intervals";
  const rows = ranked ? label.providers : byName(label.providers.map((p) => p.provider)).flatMap((id) => label.providers.filter((p) => p.provider === id));
  const leader = label.gaps[0]?.leader ?? rows[0]?.provider;
  const spreadOp = spreadCiText(label.spread.operatorCi);
  const spreadPl = spreadCiText(label.spread.platformCi);
  return (
    <div className="space-y-3 pt-8 first:pt-0">
      <h3 className="text-sm font-medium">
        {text.name} <span className="ml-1 font-normal text-muted-foreground">{v.tasks} tasks</span>
      </h3>
      <p className="max-w-prose text-sm text-pretty text-muted-foreground">
        {plural(v.operators, "operator cluster")}, {plural(v.stacks.length, "platform stack")}
        {v.largestOperator ? `, largest operator ${Math.round(v.largestOperator.share * 100)}% of tasks` : ""}
        {label.labelDriftLeftOut ? `; ${label.labelDriftLeftOut} label-drift tasks left out` : ""}.{" "}
        {ranked
          ? "Passes the per-label rule, so it gets intervals and an exploratory ranking."
          : "Fails the per-label rule, so it gets counts only: no intervals, no ranking, providers in alphabetical order. Its difference from other labels is confounded by source."}
      </p>
      <Scroll>
        <table className={`w-full text-left text-sm tabular-nums ${ranked ? `min-w-[760px]${FIT}` : "max-w-md"}`}>
          <caption className="sr-only">
            {text.name} tasks with all fields right per provider, {ranked ? "ranked, with 95% intervals" : "counts only, alphabetical"}
          </caption>
          <thead className="text-xs text-muted-foreground">
            <tr className="border-b border-border">
              <th scope="col" className={`${TH} ${STICKY}`}>Provider</th>
              <th scope="col" className={TH}>All fields right</th>
              {ranked ? (
                <>
                  <th scope="col" className={TH}>
                    <span className="sr-only">Intervals</span>
                  </th>
                  <th scope="col" className={TH}>Tier (exploratory)</th>
                  <th scope="col" className={TH}>Gap to leader (exploratory)</th>
                </>
              ) : null}
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => (
              <tr key={p.provider} className="border-b border-border/60 align-top">
                <th scope="row" className={`${TD} ${STICKY} font-medium`}>
                  <ProviderLabel id={p.provider} />
                </th>
                <td className={TD}>
                  {countText(p.successes)}/{p.tasks}
                  <span className="ml-1.5 text-muted-foreground">{pct(p.rate)}</span>
                </td>
                {ranked ? (
                  <>
                    <td className={`${TD} pt-3`}>
                      <IntervalStrip id={p.provider} rate={p.rate} operatorCi={p.operatorCi} platformCi={p.platformCi} />
                    </td>
                    <td className={TD}>{labelTier(label, p.provider) === "top" ? "top" : "below top"}</td>
                    <td className={TD}>
                      <GapCell gap={label.gaps.find((g) => g.provider === p.provider)} leader={p.provider === leader} />
                    </td>
                  </>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      </Scroll>
      {label.spread.value !== null ? (
        <p className="text-xs text-muted-foreground">
          Spread, highest minus lowest score: {Math.round(label.spread.value * 100)} points
          {spreadOp && spreadPl ? `, 95% interval ${spreadOp} under operator clusters and ${spreadPl} under platform clusters (exploratory)` : ", descriptive only"}.
        </p>
      ) : null}
    </div>
  );
}

const countsText = (counts: Readonly<Record<string, number>>, name: (k: string) => string = (k) => k): string => {
  const entries = Object.entries(counts);
  return entries.length ? entries.map(([k, n]) => `${name(k)} ${n}`).join(", ") : "none";
};

/** Every exclusion category, with where its tasks came from. */
export function ExclusionsTable({ summary }: { summary: V3Summary }) {
  const ex = summary.exclusions;
  const rows = [
    ...ex.windows.map((w) => ({ key: w.category, what: EXCLUSION_TEXT[w.category], b: w, kept: false })),
    { key: "label-drift", what: "A probe gave a different label than the frozen one; kept in the headline, left out of label results", b: ex.labelDrift, kept: true },
    { key: "stale-content", what: "The agent's answer from a provider's scrapes held an older value than the live key; counted as that provider's failure, not excluded", b: ex.staleContent, kept: true },
  ];
  return (
    <Scroll>
      <table className="w-full min-w-[640px] text-left text-sm tabular-nums max-md:w-max max-md:min-w-0">
        <caption className="sr-only">Excluded and flagged tasks by category, source and label</caption>
        <thead className="text-xs text-muted-foreground">
          <tr className="border-b border-border">
            <th scope="col" className={`${TH} ${STICKY} max-md:w-40`}>Category</th>
            <th scope="col" className={TH}>Tasks</th>
            <th scope="col" className={TH}>By source</th>
            <th scope="col" className={TH}>By label</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className={`border-b border-border/60 align-top ${r.b.total ? "" : "text-muted-foreground"}`}>
              <th scope="row" className={`${TD} ${STICKY} font-normal max-md:w-40`}>
                <span className={`font-medium ${r.b.total ? "text-foreground" : ""}`}>{r.key}</span>
                <span className="block max-w-xs text-xs text-pretty text-muted-foreground">{r.what}</span>
              </th>
              <td className={TD}>{r.b.total}</td>
              <td className={`${TD} text-muted-foreground`}>{countsText(r.b.bySource, sourceName)}</td>
              <td className={`${TD} text-muted-foreground`}>{countsText(r.b.byLabel, labelName)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Scroll>
  );
}

const CONTROL_TEXT: Readonly<Record<V3Summary["controls"][number]["control"], string>> = {
  "no-tool": "No tool: the model answers from memory",
  "correct-page": "Correct page: the harness's own render of the page, given directly",
};

/** Both controls with their gates, or a plain statement that they did not run in this phase. */
export function ControlsTable({ summary }: { summary: V3Summary }) {
  return (
    <Scroll>
      <table className="w-full min-w-[620px] text-left text-sm tabular-nums max-md:w-max max-md:min-w-0">
        <caption className="sr-only">Controls: scores on valid windows, the gate each must meet, and the score on the provider-eligible tasks</caption>
        <thead className="text-xs text-muted-foreground">
          <tr className="border-b border-border">
            <th scope="col" className={`${TH} ${STICKY} max-md:w-32`}>Control</th>
            <th scope="col" className={TH}>Gate</th>
            <th scope="col" className={TH}>Score (both controls valid)</th>
            <th scope="col" className={TH}>On eligible tasks</th>
          </tr>
        </thead>
        <tbody>
          {summary.controls.map((c) => {
            const gate = `${c.gate.comparator === ">=" ? "at least" : "at most"} ${Math.round(c.gate.threshold * 100)}%`;
            return (
              <tr key={c.control} className="border-b border-border/60 align-top">
                <th scope="row" className={`${TD} ${STICKY} font-normal max-md:w-32`}>
                  <span className="font-medium">{c.control}</span>
                  <span className="block text-xs text-muted-foreground">{CONTROL_TEXT[c.control]}</span>
                </th>
                <td className={TD}>
                  {gate}
                  {c.admitted ? <span className="block text-xs text-muted-foreground">{c.gate.meets ? "met" : "not met"}</span> : null}
                </td>
                {c.admitted ? (
                  <>
                    <td className={`${TD} max-md:w-32`}>
                      {c.bothValid.successes}/{c.bothValid.tasks} <span className="text-muted-foreground">{pct(c.bothValid.rate)}</span>
                      <span className="block text-xs text-muted-foreground">
                        {c.valid} valid of {c.admitted} admitted{c.missing ? `, ${c.missing} missing` : ""}
                      </span>
                    </td>
                    <td className={TD}>
                      {c.onEligible.successes}/{c.onEligible.tasks} <span className="text-muted-foreground">{pct(c.onEligible.rate)}</span>
                    </td>
                  </>
                ) : (
                  <td colSpan={2} className={`${TD} text-muted-foreground`}>
                    Not run in this phase
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </Scroll>
  );
}

/** Providers that did not run v3, with the frozen worksheet's reason as the report carries it, plus any that ran only part of the core. */
export function NotRunList({ summary }: { summary: V3Summary }) {
  const incomplete = summary.providers.incomplete;
  return (
    <ul className="max-w-prose space-y-2 text-sm text-pretty text-muted-foreground">
      {summary.notRun.map((p) => (
        <li key={p.provider}>
          <span className="text-foreground">
            <ProviderLabel id={p.provider} />
          </span>
          : {p.reason.startsWith("balance") ? `free balance too low for the worst case${p.reason.slice("balance".length)}` : p.reason}.
          {p.balance || p.worstCasePerCall ? (
            <span className="block text-xs">
              {[p.balance ? `Balance: ${p.balance}.` : null, p.worstCasePerCall ? `Worst case per call: ${p.worstCasePerCall}.` : null].filter(Boolean).join(" ")}
            </span>
          ) : null}
        </li>
      ))}
      {incomplete.map((p) => (
        <li key={p.provider}>
          <span className="text-foreground">
            <ProviderLabel id={p.provider} />
          </span>
          : ran {p.ran} of {p.of} eligible tasks, so it is left out of every ranking.
        </li>
      ))}
    </ul>
  );
}

/** "2026-11-09T21:08:55.972Z" as "21:08:55 UTC on 9 November 2026". */
const instantText = (iso: string): string => `${new Date(iso).toISOString().slice(11, 19)} UTC on ${dayText(iso)}`;

/**
 * Providers the report scores nowhere: a billing stop ran part of the core before its API refused payment. Shown
 * as what happened, never as a score: no rate, no bar, no position in any table.
 */
export function NotRankedList({ summary }: { summary: V3Summary }) {
  return (
    <ul className="max-w-prose space-y-4 text-sm text-pretty">
      {summary.notRanked.map((n) => (
        <li key={n.provider} className="border-l-2 border-border py-1 pl-4">
          <p className="font-medium">
            <ProviderLabel id={n.provider} />
            <span className="ml-2 font-normal text-muted-foreground">billing stop</span>
          </p>
          <p className="mt-1.5 text-muted-foreground">
            From {instantText(n.firstRefusalAt)} on, its API answered HTTP {n.status} Payment Required: {n.refusedCalls} refused calls. It finished {n.finishedEligible} of the {n.of} eligible tasks before
            the stop. As with a budget stop in v2, an unfinished core rules it out: its attempts stay in the rows file, but none counts toward any score, tier, interval, gap or exclusion
            count on this page.
          </p>
          <p className="mt-1.5 text-muted-foreground">
            {n.finishedEligible} of {n.of} is how far it got, not a score.
          </p>
        </li>
      ))}
    </ul>
  );
}

/** Successes as a count; agent scores are a mean over runs, so they can be fractional. */
export const countText = (n: number): string => (Number.isInteger(n) ? String(n) : n.toFixed(1));
const msText = (ms: number | null): string => (ms === null ? "n/a" : ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`);
const usdText = (usd: number | null): string => (usd === null ? "n/a" : usd === 0 ? "$0" : usd < 0.01 ? `$${usd.toFixed(4)}` : `$${usd.toFixed(3)}`);

/** What "recommended settings" means, wherever the table names them. */
const RECOMMENDED_NOTE = "Recommended settings come from each provider's own docs.";

/** A lane's raw or agent score as a table cell, or "not ranked" with the reason when the lane is incomplete. */
function ScoreCell({ entry, mode }: { entry: V3FairnessEntry; mode: "raw" | "agent" }) {
  const status = mode === "raw" ? entry.status : entry.agentStatus;
  if (status.kind === "incomplete")
    return (
      <>
        <span className="text-muted-foreground">not ranked</span>
        <span className="block text-xs text-muted-foreground">{status.reason}</span>
      </>
    );
  return mode === "raw" ? (
    <>
      <span className="text-foreground">{pct(entry.raw.rate)}</span>
      <span className="block text-xs text-muted-foreground">
        {entry.raw.successes}/{entry.raw.tasks}
      </span>
    </>
  ) : (
    <>
      <span className="text-foreground">{pct(entry.agent.mean)}</span>
      <span className="block text-xs text-muted-foreground">runs {entry.agent.runs.map((x) => pct(x.score.rate)).join(", ")}</span>
    </>
  );
}

/** One figure per lane the provider ran, each named by its lane, so no figure reads as the bar's lane by default. */
function PerLane({ r, value, detail }: { r: BoardRow; value: (e: V3FairnessEntry) => string; detail?: (e: V3FairnessEntry) => string }) {
  return (
    <>
      {[r.def, ...(r.rec ? [r.rec] : [])].map((e, i) => (
        <span key={e.lane} className={i ? "mt-1 block" : "block"}>
          {value(e)}
          <span className="block text-xs text-muted-foreground">
            {e.lane}
            {detail ? ` · ${detail(e)}` : ""}
          </span>
        </span>
      ))}
    </>
  );
}

/**
 * The v3.1 scoreboard: raw mode at each provider's best documented config (the better of the default and recommended
 * lanes), with the config named under each bar. The full table keeps both lanes and agent mode.
 */
export function ModesBoard({ data, compact = false, bars = true }: { data: V3; compact?: boolean; bars?: boolean }) {
  const rows = boardRows(data);
  return (
    <div className="space-y-6">
      {bars ? (
        <>
      <ol className="surface space-y-4 px-4 py-5 sm:px-6">
        {rows.map((r) => (
          <li key={r.id} className="grid grid-cols-[7rem_1fr] items-start gap-x-4 sm:grid-cols-[10rem_1fr] sm:gap-x-6">
            <span className="pt-px text-base font-medium" style={{ color: colorOf(r.id) }}>
              {providerName(r.id)}
              {r.rerun ? <sup className="ml-0.5 text-neutral-7">†</sup> : null}
            </span>
            <span>
              <span className="flex items-baseline justify-between gap-3">
                <span className="font-mono text-base text-foreground tabular-nums">{r.best ? pct(r.best.raw.rate) : "–"}</span>
                <span className="text-right text-xs text-neutral-7">{r.config}</span>
              </span>
              <span aria-hidden="true" className="relative mt-1.5 block h-1.5 w-full rounded-full bg-neutral-3">
                <span className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${Math.round((r.best?.raw.rate ?? 0) * 1000) / 10}%`, background: colorOf(r.id) }} />
              </span>
            </span>
          </li>
        ))}
      </ol>
      <p className="text-xs text-pretty text-muted-foreground">
        Share of {data.summary.fairness.rawTasks} pages where the provider&apos;s own response held all {data.design.fieldsPerTask.join(" or ")} answers, checked by a script, no model.
      </p>
        </>
      ) : null}
      {compact ? null : (
        <Scroll>
          <table className={`w-full min-w-[860px] text-left text-sm tabular-nums${FIT}`}>
            <caption className="sr-only">Scrape results per provider: raw and agent mode with default settings and with the provider&apos;s recommended settings, latency and cost</caption>
            <thead className="text-xs text-muted-foreground">
              <tr>
                <th scope="col" rowSpan={2} className={`${TH} ${STICKY} border-b border-border align-bottom`}>Provider</th>
                <th scope="colgroup" colSpan={2} className={TH}>Default settings</th>
                <th scope="colgroup" colSpan={2} className={TH} title={RECOMMENDED_NOTE}>Provider&apos;s recommended settings</th>
                <th scope="col" rowSpan={2} className={`${TH} border-b border-border align-bottom`}>Median call</th>
                <th scope="col" rowSpan={2} className={`${TH} border-b border-border align-bottom`}>Errors</th>
                <th scope="col" rowSpan={2} className={`${TH} border-b border-border align-bottom`}>Cost per raw solve</th>
              </tr>
              <tr className="border-b border-border">
                <th scope="col" className={TH}>Raw</th>
                <th scope="col" className={TH}>Agent</th>
                <th scope="col" className={TH}>Raw</th>
                <th scope="col" className={TH}>Agent</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-b border-border/60 align-top">
                  <th scope="row" className={`${TD} ${STICKY} font-medium`}>
                    <ProviderLabel id={r.id} />
                    {r.rerun ? <sup className="ml-0.5 text-muted-foreground">†</sup> : null}
                  </th>
                  <td className={TD}>
                    <ScoreCell entry={r.def} mode="raw" />
                  </td>
                  <td className={TD}>
                    <ScoreCell entry={r.def} mode="agent" />
                  </td>
                  <td className={TD}>{r.rec ? <ScoreCell entry={r.rec} mode="raw" /> : <span className="text-muted-foreground">same as default</span>}</td>
                  <td className={TD}>{r.rec ? <ScoreCell entry={r.rec} mode="agent" /> : <span className="text-muted-foreground">same as default</span>}</td>
                  <td className={TD}>
                    <PerLane r={r} value={(e) => msText(e.latency.p50Ms)} detail={(e) => `p95 ${msText(e.latency.p95Ms)}`} />
                  </td>
                  <td className={TD}>
                    <PerLane r={r} value={(e) => pct(e.errors.rate)} detail={(e) => `${e.errors.failed}/${e.errors.calls} calls`} />
                  </td>
                  <td className={TD}>
                    <PerLane r={r} value={(e) => usdText(e.cost.perSolvedRaw)} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Scroll>
      )}
      {compact ? null : <p className="text-xs text-pretty text-muted-foreground">{RECOMMENDED_NOTE}</p>}
    </div>
  );
}

/** Every caveat behind the v3.1 numbers, collapsed under the chart so it stays one click away. */
export function ScoringNotes({ data }: { data: V3 }) {
  const fair = data.summary.fairness;
  const prior = fair.priorCores[0];
  const rerun = data.rerun;
  const fields = data.design.fieldsPerTask.join(" or ");
  const recRan = data.recommended.filter((r) => r.ran).map((r) => providerName(r.provider));
  const listed = recRan.length < 2 ? (recRan[0] ?? "") : `${recRan.slice(0, -1).join(", ")} and ${recRan.at(-1)}`;
  return (
    <details className="group surface px-4 py-3 text-sm sm:px-6">
      <summary className="focus-ring cursor-pointer rounded-sm text-neutral-7 select-none hover:text-foreground">How we scored</summary>
      <div className="max-w-3xl space-y-3 pt-3 pb-2 text-pretty text-neutral-7">
        <p>
          Raw mode: the harness calls the provider on the page and a script checks that the response holds all {fields} values from the site&apos;s own API, fetched live in the same window. Agent mode: {MODEL} reads that same response and answers, {fair.agentRuns} runs per task.
        </p>
        <p>
          Every provider ran its default lane: the API&apos;s defaults, plus US location and cache off where the API allows. {listed} also ran a recommended lane, the settings their docs recommend for one page. Each provider is shown at the lane with the better raw score, the default on a tie, and every scrape chart on the home page uses that same lane; the table shows both.
        </p>
        {prior ? (
          <p>
            The recommended settings were chosen after earlier campaigns ran on {prior.sharedTasks} of these tasks ({prior.campaign}). String&apos;s executeJS was picked after JS-page failures in v3, so on those tasks the recommended lane is a post-hoc rerun, not a held-out test.
          </p>
        ) : null}
        {rerun ? (
          <p>
            † {providerName(rerun.provider)} is from a rerun on the same {rerun.raw.tasks} tasks ({rerun.campaign}, {dayText(rerun.firstWindowAt)}, {timeText(rerun.firstWindowAt)}–{timeText(rerun.lastWindowAt)} UTC; the main run was {timeText(data.run.firstWindowAt)}–{timeText(data.run.lastWindowAt)} UTC) with redirects followed, a setting added after the main run at the same price. It is not a controlled comparison with its first run, which is left out of every score.
          </p>
        ) : null}
        <p>Tiers, intervals and gaps are exploratory. Gaps use unadjusted, paired comparisons with the observed leader.</p>
      </div>
    </details>
  );
}

/** What the recommended lane sent, per provider, from the frozen providers/v3-recommended files. */
export function RecommendedTable({ data }: { data: V3 }) {
  return (
    <Scroll>
      <table className={`w-full min-w-[640px] text-left text-sm${FIT}`}>
        <caption className="sr-only">The recommended lane's request per provider and the documentation it follows</caption>
        <thead className="text-xs text-muted-foreground">
          <tr className="border-b border-border">
            <th scope="col" className={`${TH} ${STICKY}`}>Provider</th>
            <th scope="col" className={TH}>Recommended lane sends</th>
            <th scope="col" className={TH}>Why</th>
          </tr>
        </thead>
        <tbody>
          {data.recommended.map((r) => {
            const sent = Object.entries(r.request);
            return (
              <tr key={r.provider} className="border-b border-border/60 align-top">
                <th scope="row" className={`${TD} ${STICKY} font-medium`}>
                  <ProviderLabel id={r.provider} />
                </th>
                <td className={`${TD} whitespace-nowrap`}>
                  {sent.length ? (
                    sent.map(([k, v]) => (
                      <code key={k} className="block text-xs">
                        {k}: {JSON.stringify(v)}
                      </code>
                    ))
                  ) : (
                    <span className="text-muted-foreground">nothing beyond the default{r.ran ? "" : ", so not run again"}</span>
                  )}
                </td>
                <td className={`${TD} max-w-prose text-xs text-pretty text-muted-foreground`}>{r.why}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </Scroll>
  );
}

