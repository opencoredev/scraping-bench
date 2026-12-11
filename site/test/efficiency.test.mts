import assert from "node:assert/strict";
import { test } from "node:test";
import { articleShare, contentCompleteness, efficiency, failedFirstCalls, failureNote, leanVerdict, useCases } from "@/lib/efficiency";

const byId = new Map(useCases().map((c) => [c.id, c]));
const names = (id: string) => byId.get(id)?.leaders.map((l) => l.label);

test("use-case leaders match the published v2 scores, ties included", () => {
  assert.deepEqual(names("scrape"), ["Context.dev"]);
  assert.match(byId.get("scrape")?.figure ?? "", /^38 of 40 \(95%\)$/);
  assert.deepEqual(names("scrape-raw")?.sort(), ["Context.dev", "Spider", "String"]);
  assert.match(byId.get("scrape-raw")?.figure ?? "", /^38 of 40 \(95%\) each$/);
  assert.deepEqual(names("map"), ["String"]);
  assert.match(byId.get("map")?.figure ?? "", /^14 of 15 \(93%\)$/);
  assert.deepEqual(names("crawl")?.sort(), ["Firecrawl", "Scrapfly"]);
  assert.match(byId.get("crawl")?.figure ?? "", /^12 of 12 \(100%\) each$/);
  assert.deepEqual(names("search"), ["Linkup"]);
  assert.match(byId.get("search")?.figure ?? "", /^28 of 30 \(93%\)$/);
});

test("close calls are named wherever a gap to the leader could be chance", () => {
  assert.match(byId.get("scrape")?.detail ?? "", /Spider 37 of 40, Scrapfly 36 of 40 and String 35 of 40/);
  assert.match(byId.get("search")?.detail ?? "", /could be chance/);
  assert.match(byId.get("crawl")?.detail ?? "", /Context\.dev 11 of 12/);
});

test("speed uses successful first calls and names unresolved gaps apart from the leader", () => {
  const speed = byId.get("scrape-speed");
  assert.deepEqual(speed?.leaders.map((l) => l.label), ["You.com"]);
  assert.match(speed?.figure ?? "", /^0\.31 s median of 40 successful first calls$/);
  assert.match(speed?.detail ?? "", /Unresolved gap: String 0\.34 s \(all 40 OK\)/);
  assert.match(speed?.detail ?? "", /Browserbase 0\.4\d s \(33 of 40 OK, 7 rate-limited\)/);
  assert.doesNotMatch(speed?.detail ?? "", /\btie/i);
  // Unadjusted intervals around a selected leader say an interval excludes zero, not that a gap "cleared chance".
  assert.match(speed?.detail ?? "", /95% intervals? that excludes? zero/);
  assert.doesNotMatch(speed?.detail ?? "", /chance/);
  assert.doesNotMatch(JSON.stringify(useCases()), /sub-?second|fastest/i);
});

test("the lean verdict needs near-complete coverage, so Jina Reader's small responses don't win it", () => {
  const { lean, leaner, padded } = leanVerdict();
  assert.equal(lean?.label, "Spider");
  assert.deepEqual(leaner.map((p) => p.label), ["TinyFish", "You.com", "Jina Reader"]);
  assert.ok(leaner.every((p) => !p.quality.complete));
  assert.notEqual(names("scrape-lean")?.[0], "Jina Reader");
  assert.match(failedFirstCalls()[0] ?? "", /^Jina Reader 9 \(http-4xx\)$/);
  assert.deepEqual(padded?.leaders.map((p) => p.label), ["Context.dev"]);
  assert.ok(padded?.unresolved.some((p) => p.label === "Scrapfly"), "Scrapfly's gap to the most padded is unresolved");
});

test("the share bar is the per-page median share, not a ratio of two medians", () => {
  const by = new Map(efficiency.providers.map((p) => [p.label, p]));
  const tinyfish = by.get("TinyFish");
  const spider = by.get("Spider");
  assert.ok(tinyfish && spider);
  assert.ok(Math.abs(articleShare(tinyfish) - 0.93) < 0.005);
  assert.ok(articleShare(tinyfish) > articleShare(spider), "per page, TinyFish sends more article text per token than Spider");
  assert.equal(by.get("Jina Reader")?.quality.usefulSharePages, 27);
});

test("missing part of the page is judged on successful calls, and failed calls get their own note", () => {
  const by = new Map(efficiency.providers.map((p) => [p.label, p]));
  const kind = (label: string) => {
    const p = by.get(label);
    return p ? contentCompleteness(p).kind : null;
  };
  assert.equal(kind("Scrapfly"), "complete");
  assert.equal(kind("Browserbase"), "complete");
  assert.equal(kind("Spider"), "complete");
  for (const label of ["TinyFish", "You.com", "Jina Reader"]) assert.equal(kind(label), "partial", label);
  const note = (label: string) => {
    const p = by.get(label);
    return p ? failureNote(p) : undefined;
  };
  assert.equal(note("Scrapfly"), "1 of 34 rate-limited");
  assert.equal(note("Browserbase"), "5 of 34 rate-limited");
  assert.equal(note("Jina Reader"), "7 of 34 http-4xx");
  assert.equal(note("Spider"), null);
});

test("every provider is measured on the same 40 pages, quality on the same 34", () => {
  assert.equal(efficiency.providers.length, 10);
  assert.equal(efficiency.tokens.exact, false);
  for (const p of efficiency.providers) {
    assert.equal(p.volume.pages, efficiency.denominators.volumePages);
    assert.equal(p.quality.pages, efficiency.denominators.qualityPages);
    assert.ok(p.quality.medianUsefulTokensEstimate <= p.quality.medianReturnedTokensEstimate);
  }
});
