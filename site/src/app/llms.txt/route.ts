import { comparisons, costText, doneText, fastest, intervalText, leaders, listText, providers, rankedRuns, standingText, timeText, tracks } from "@/lib/catalog";
import { results } from "@/lib/results";
import { MODEL, REPO, RESULTS_JSON_RAW, SITE_URL, V2_DIFFERS, V3_JSON_RAW, V2_WHEN, V3_NAME, V3_RANKED_IDS, V3_SUMMARY, V3_WHEN, absoluteUrl, notTestedText, v3ScrapeShort } from "@/lib/site";
import { V3_PATH, providerName, v3 } from "@/lib/v3";
import { CALL_LIMIT, CALL_LIMIT_SHORT, PROVIDER_NOTES, RUN_BY, TESTED_AS } from "@/lib/notes";
import { ALTERNATIVES_PATH, CONTEXT_DEV_ALTERNATIVES_PATH, JINA_ALTERNATIVES_PATH } from "@/lib/alternatives";
import { CALCULATOR_PATH, CALCULATOR_SUMMARY } from "@/lib/calculator";
import { PICKER_PATH, PICKER_SUMMARY } from "@/lib/picker";
import { COST_PATH } from "@/lib/cost";
import { NOISE_PATH, NOISE_SUMMARY } from "@/lib/noise";
import { BLOG_FEED_PATH, BLOG_PATH, posts } from "@/lib/blog";
import { pairSummary } from "@/lib/pairs";

const ROWS_JSONL = "https://raw.githubusercontent.com/opencoredev/scraping-bench/main/results/measure-v2-string/rows.jsonl";

export const dynamic = "force-static";

/** llms.txt (llmstxt.org): a plain summary for AI assistants, rebuilt from v3.json and results.json with every deploy. */
function body(): string {
  const gapCount = tracks.reduce((n, t) => n + t.detected.length, 0);
  const lines: string[] = [
    "# scrapingbench",
    "",
    `> A benchmark of web data APIs for AI agents. The latest scrape results are ${V3_WHEN}, run ${v3.runId}, on real pages checked against each site's live API. The earlier ${V2_WHEN} tested ${providers.length} APIs (${providers.map((p) => p.label).join(", ")}) on four tracks: scrape, search, map and crawl, with the same tasks, the same model (${MODEL}), the same prompt and the same agent limits for every provider${providers.some((p) => CALL_LIMIT[p.id]) ? `; some providers also ran under their own per-call caps, such as ${listText(providers.filter((p) => CALL_LIMIT[p.id]).map((p) => `${p.label}'s`))} token budget (see Caveats)` : ""}, and a task counted only when a script confirmed every graded field of the answer; on crawl, the headline score graded the returned URLs and page titles were reported separately. Run ${results.runId}. ${V2_DIFFERS}`,
    "",
    `Most gaps between providers are too small to call. Tasks from the same site are counted as one group, and the 95% intervals come from resampling whole sites, so only gaps whose interval excludes zero are reported as real. In ${V2_WHEN}, ${gapCount} ${gapCount === 1 ? "gap rules" : "gaps rule"} out chance across the ${tracks.length} tracks.`,
    "",
    `${RUN_BY} Code and data: ${REPO}`,
    "",
    `It is unrelated to ScrapeBench, a legal-compliance dataset on Hugging Face. This benchmark's code and data are in ${REPO}.`,
    "",
    notTestedText(results),
    "",
    `## Latest scrape results: ${V3_WHEN}`,
    "",
    V3_SUMMARY,
    "",
    ...V3_RANKED_IDS.map((id) => `- ${providerName(id)}: ${v3ScrapeShort(id)}`),
    "",
    `Full ${V3_NAME} results, with agent mode, both configs and cost: ${absoluteUrl(V3_PATH)}`,
    "",
    `## ${V2_WHEN} results: scrape, search, map and crawl`,
    "",
    ...(results.campaignVersion === 2 ? [`The earlier, smaller v1 run is at ${absoluteUrl("/v1")}.`, ""] : []),
  ];
  for (const t of tracks) {
    lines.push(`### ${t.label} (${t.tasks} tasks): ${t.what}`, "");
    const runs = rankedRuns(t);
    for (const r of runs) lines.push(`- ${r.entry.label}: ${doneText(r.agent)} tasks done, 95% interval ${intervalText(r.agent)}, ${costText(r.agent)} per finished task, median time ${timeText(r.agent)} per finished task${CALL_LIMIT_SHORT[r.entry.id] ? `, ${CALL_LIMIT_SHORT[r.entry.id]}` : ""}`);
    const lead = leaders(t)[0];
    const fast = fastest(t);
    lines.push("", lead ? standingText(lead) : "", ...t.detected.map((d) => {
        const limited = providers.find((p) => p.label === d.provider && CALL_LIMIT_SHORT[p.id]);
        return `Gap that rules out chance: ${d.reference} finished ${Math.round(-d.difference * 100)} points more tasks than ${d.provider}${limited ? ` (${limited.label} ${CALL_LIMIT_SHORT[limited.id]})` : ""}.`;
      }), "");
    if (fast) lines.push(`Shortest median time per finished task, at the precision shown: ${listText(runs.filter((r) => timeText(r.agent) === timeText(fast.agent)).map((r) => r.entry.label))}, ${timeText(fast.agent)}. Time is the original provider call time plus the replayed model time, as a median over finished tasks. No time differences were tested for chance.`, "");
    if (t.controls.none) lines.push(`Control: with no tool, the model alone finished ${doneText(t.controls.none)} ${t.label.toLowerCase()} tasks.`, "");
    if (t.controls.oracle) {
      const retainedNote = results.campaignVersion === 2 && t.controls.oracle.tasks < t.tasks ? ` (${t.tasks - t.controls.oracle.tasks} of the ${t.tasks} core pages lacked usable reference text)` : "";
      lines.push(`Control: with the correct page given, the model finished ${doneText(t.controls.oracle)} retained core ${t.label.toLowerCase()} tasks${retainedNote}.`, "");
    }
    if (t.population?.fullTasks) {
      const frozenNote =
        results.runId === "wb-v2" && t.id === "scrape"
          ? " (from 300 frozen: 296 live pages and 4 JS fixtures; 2 source errors removed)"
          : results.runId === "wb-v2" && t.id === "search"
            ? " (from 300 frozen; 2 answer-key drift exclusions removed)"
            : "";
      lines.push(`Full set (descriptive only): ${t.population.fullTasks} retained tasks${frozenNote} across ${t.population.fullClusters} sites.`, "");
    }
  }
  lines.push(`## Caveats for the ${V2_WHEN} results`, "");
  for (const p of providers) {
    const tested = TESTED_AS[p.id];
    if (tested) lines.push(`- ${p.label}: ${tested}`);
    for (const n of PROVIDER_NOTES[p.id] ?? []) lines.push(`- ${p.label}: ${n.text}`);
  }
  lines.push(
    "",
    "## Pages",
    "",
    `- [Results](${SITE_URL}): the ${V3_NAME} scrape scoreboard, then the ${V2_WHEN} tracks with charts`,
    `- [${V3_NAME}](${absoluteUrl(V3_PATH)}): the full ${V3_NAME} scrape results, raw and agent mode, both configs, cost and caveats`,
    ...tracks.map((t) => `- [${t.label}](${absoluteUrl(`/${t.id}`)}): ${t.what} (${V2_WHEN})`),
    `- [Providers](${absoluteUrl("/providers")}): all ${providers.length} providers with each one's ${V3_NAME} scrape score, and tasks done and cost per finished task on every track they ran in ${V2_WHEN}`,
    ...providers.map((p) => `- [${p.label}](${absoluteUrl(`/providers/${p.slug}`)}): ${p.label}'s ${V2_WHEN} results on ${p.runs.map((r) => r.track.label.toLowerCase()).join(", ")}; ${V3_NAME} scrape: ${v3ScrapeShort(p.id)}`),
    `- [Comparisons](${absoluteUrl("/compare")}): ${comparisons.length} head-to-head comparisons on the tracks both providers ran in ${V2_WHEN}`,
    ...comparisons.map((c) => {
      const summary = pairSummary(c);
      return `- [${c.a.label} vs ${c.b.label}](${absoluteUrl(`/compare/${c.slug}`)})${summary ? `: ${summary}` : ""}`;
    }),
    `- [Firecrawl alternatives](${absoluteUrl(ALTERNATIVES_PATH)}): every tested provider against Firecrawl, track by track, in ${V2_WHEN}`,
    `- [Jina Reader alternatives](${absoluteUrl(JINA_ALTERNATIVES_PATH)}): every scrape provider against the Jina Reader API in ${V2_WHEN}`,
    `- [Context.dev alternatives](${absoluteUrl(CONTEXT_DEV_ALTERNATIVES_PATH)}): every tested provider against Context.dev, track by track, in ${V2_WHEN}`,
    `- [Methodology](${absoluteUrl("/methodology")}): how tasks are graded and when a gap counts`,
    `- [Cost per finished task](${absoluteUrl(COST_PATH)}): what the cost figure means and the cheapest provider on each track in ${V2_WHEN}`,
    `- [Scraping API cost calculator](${absoluteUrl(CALCULATOR_PATH)}): ${CALCULATOR_SUMMARY}`,
    `- [Scraping API picker](${absoluteUrl(PICKER_PATH)}): ${PICKER_SUMMARY}`,
    `- [Why most gaps are noise](${absoluteUrl(NOISE_PATH)}): ${NOISE_SUMMARY}`,
    `- [FAQ](${absoluteUrl("/faq")})`,
    `- [Blog](${absoluteUrl(BLOG_PATH)}): guides built on the ${V2_WHEN} results`,
    `- [Blog RSS feed](${absoluteUrl(BLOG_FEED_PATH)}): new guides as they are published`,
    ...posts.map((p) => `- [${p.title}](${absoluteUrl(p.path)}): ${p.description}`),
    "",
    "## Data",
    "",
    `- [v3.json](${V3_JSON_RAW}): every ${V3_NAME} number on the site, MIT licensed`,
    `- [results.json](${RESULTS_JSON_RAW}): every ${V2_WHEN} number on the site, MIT licensed`,
    ...(results.campaignVersion === 2 ? [`- [rows.jsonl](${ROWS_JSONL}): one graded row per provider and task, MIT licensed`] : []),
    "",
    "## Run it",
    "",
    `Clone it with \`git clone ${REPO}.git\`. In the checkout, \`npm ci\` installs the harness and \`npm test\` runs its tests. The example runner \`scripts/v2-string.mjs\` accepts only \`scrape\`, \`search\` and \`map\` (String did not run crawl). A fresh benchmark run needs keys for the providers you test, in a \`.env\` file copied from \`.env.example\`, and an OpenAI-compatible endpoint for the agent model.`,
    "",
    `A fresh run calls each provider again, so it measures the APIs as they are that day. The published ${results.runId} numbers were measured from stored provider responses, which stay private because they hold full copies of third-party pages, so that exact measurement can't be replayed from the public repository.`,
    "",
    `- [Harness prerequisites](${REPO}#run-it): the harness's requirements; the published ${results.runId} measurement can't be replayed from public files`,
    "",
  );
  return lines.join("\n");
}

export function GET(): Response {
  return new Response(body(), { headers: { "Content-Type": "text/plain; charset=utf-8" } });
}
