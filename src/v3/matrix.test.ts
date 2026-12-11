import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import type { CallContext, ScrapeSettings } from "../core/types.ts";
import { adapters } from "../adapters/index.ts";
import { captureWire, GOLDEN_URL, PLACEHOLDER_ENV, type Wire } from "./v2-golden.ts";
import { loadSettingsMatrix, MATRIX_PATH, MATRIX_PROVIDERS, MATRIX_V32, parseSettingsMatrix, rowOf, rowWire, settingsFromRow, settingsNotes, type MatrixProviderId, type SettingsMatrix } from "./matrix.ts";

Object.assign(process.env, PLACEHOLDER_ENV);
const matrix = await loadSettingsMatrix();
const matrixV32 = await loadSettingsMatrix(new URL(`../../${MATRIX_V32}`, import.meta.url));
const V31_ROWS = ["firecrawl", "contextdev", "linkup", "tinyfish", "browserbase", "string"] as const;
const MATRICES: readonly { readonly name: string; readonly m: SettingsMatrix; readonly ids: readonly MatrixProviderId[] }[] = [{ name: "v3", m: matrix, ids: V31_ROWS }, { name: "v3.2", m: matrixV32, ids: MATRIX_PROVIDERS }];

type Flat = Record<string, string>;
function flatten(value: unknown, prefix: string, out: Flat): void {
  if (typeof value === "object" && value !== null && !Array.isArray(value)) for (const [k, v] of Object.entries(value)) flatten(v, prefix ? `${prefix}.${k}` : k, out);
  else out[prefix] = typeof value === "string" ? value : JSON.stringify(value);
}
/** One request as flat fields: `a.b` body fields, `query:x` parameters, `header:x` headers, plus method and path. */
function flat(wire: readonly Wire[]): Flat {
  assert.equal(wire.length, 1, "one HTTP request per scrape");
  const [w] = wire;
  assert.ok(w);
  const url = new URL(w.url);
  const out: Flat = { method: w.method, endpoint: `${url.origin}${url.pathname}` };
  for (const [k, v] of url.searchParams) out[`query:${k}`] = v;
  for (const [k, v] of Object.entries(w.headers)) out[`header:${k}`] = v;
  if (w.body !== null) flatten(JSON.parse(w.body), "", out);
  return out;
}
async function request(id: MatrixProviderId, settings?: ScrapeSettings): Promise<Flat> {
  const scrape = adapters[id].scrape;
  assert.ok(scrape);
  const ctx: CallContext = { lane: "default", timeoutMs: 5000, signal: new AbortController().signal, ...(settings ? { scrapeSettings: settings } : {}) };
  return flat(await captureWire(() => scrape({ url: GOLDEN_URL }, ctx)));
}
const str = (v: string | number | boolean) => (typeof v === "string" ? v : JSON.stringify(v));

/** Fields that would turn on rendering, anti-bot or proxy tiers, or content filtering, per provider. */
const NEVER_SENT: Record<MatrixProviderId, readonly string[]> = {
  firecrawl: ["proxy", "waitFor", "actions", "onlyMainContent", "includeTags", "excludeTags", "mobile"],
  contextdev: ["sharedParams.mainContentOnly", "sharedParams.waitFor", "sharedParams.actions", "sharedParams.profile", "sharedParams.includeSelectors", "sharedParams.excludeSelectors"],
  linkup: ["renderJs", "mode"],
  tinyfish: ["include_selectors", "exclude_selectors", "highlights"],
  browserbase: ["proxies"],
  string: ["executeJS", "waitUntil", "mainContentOnly", "markdownMode", "solveCaptcha", "actions"],
  spider: ["request", "readability", "filter_output_main_only", "wait_for.idle_network.timeout.secs", "proxy_enabled", "stealth"],
  scrapfly: ["query:render_js", "query:rendering_wait", "query:asp", "query:proxy_pool"],
  jina: ["header:X-Engine", "header:X-Respond-Timing", "header:X-Target-Selector"],
};

for (const { name, m, ids } of MATRICES)
  test(`the frozen ${name} matrix has one row per provider it describes and nothing turned on`, async () => {
    assert.deepEqual(Object.keys(m.rows).sort(), [...ids].sort());
    for (const id of ids) {
      const row = rowOf(m, id);
      assert.equal(row.lane.value, "default");
      assert.deepEqual([row.jsRendering.sent, row.antiBot.sent, row.contentFilter.sent], [false, false, false]);
      assert.ok(row.maxCallUsd.usd > 0);
    }
    assert.match(m.sha256, /^[0-9a-f]{64}$/);
  });

test("settings that differ from US location and cache off are disclosed: Browserbase's redirects and a 10-minute cache floor", () => {
  assert.deepEqual(MATRIX_PROVIDERS.filter((id) => settingsNotes(rowOf(matrixV32, id)).length), ["browserbase"]);
  assert.match(settingsNotes(rowOf(matrixV32, "browserbase"))[0] ?? "", /^browserbase follows redirects: .*post-hoc protocol change/);
  assert.deepEqual(V31_ROWS.flatMap((id) => settingsNotes(rowOf(matrix, id))), []);
});

test("only v3.2 follows redirects, and only on Browserbase, whose Fetch leaves them off", async () => {
  assert.deepEqual(MATRIX_PROVIDERS.filter((id) => matrixV32.rows[id]?.redirects), ["browserbase"]);
  assert.equal(V31_ROWS.filter((id) => matrix.rows[id]?.redirects).length, 0);
  assert.equal((await request("browserbase", settingsFromRow(rowOf(matrix, "browserbase"))))["allowRedirects"], undefined);
  assert.equal((await request("browserbase", settingsFromRow(rowOf(matrixV32, "browserbase"))))["allowRedirects"], "true");
});

for (const { name, m, ids } of MATRICES)
  for (const id of ids)
  test(`${name} ${id}: the v3 request adds exactly its matrix row to the default-lane request`, async () => {
    const row = rowOf(m, id);
    const plain = await request(id);
    const v3 = await request(id, settingsFromRow(row));
    assert.deepEqual(await request(id, { location: { kind: "provider-default" }, cache: { kind: "provider-default" } }), plain, "provider-default settings send nothing");
    const changed = Object.fromEntries(Object.entries(v3).filter(([k, v]) => plain[k] !== v));
    const expected = Object.fromEntries(Object.entries(rowWire(row)).map(([k, v]) => [k, str(v)]));
    assert.deepEqual(changed, expected);
    for (const k of Object.keys(plain)) assert.ok(k in v3, `${id} v3 request drops ${k}`);
    for (const knob of NEVER_SENT[id]) assert.equal(v3[knob], undefined, `${id} sends ${knob}`);
  });

test("cache and location are independent: each can be set without the other", async () => {
  const fc = await request("firecrawl");
  const cacheOnly = await request("firecrawl", { location: { kind: "provider-default" }, cache: { kind: "off" } });
  const locationOnly = await request("firecrawl", { location: { kind: "country", country: "US" }, cache: { kind: "provider-default" } });
  assert.deepEqual(Object.keys(cacheOnly).filter((k) => !(k in fc)), ["maxAge"]);
  assert.deepEqual(Object.keys(locationOnly).filter((k) => !(k in fc)), ["location.country"]);
  const cd = await request("contextdev");
  const cdCache = await request("contextdev", { location: { kind: "provider-default" }, cache: { kind: "off" } });
  assert.deepEqual(Object.keys(cdCache).filter((k) => !(k in cd)), ["maxAgeMs"]);
  assert.equal(cdCache["sharedParams.mainContentOnly"], undefined, "cache off doesn't bring the tuned lane's content filter");
});

test("settings on the tuned lane are refused before any request", async () => {
  const scrape = adapters.firecrawl.scrape;
  assert.ok(scrape);
  let outcome: Awaited<ReturnType<typeof scrape>> | undefined;
  const wire = await captureWire(async () => {
    outcome = await scrape({ url: GOLDEN_URL }, { lane: "tuned", timeoutMs: 5000, signal: new AbortController().signal, scrapeSettings: { location: { kind: "country", country: "US" }, cache: { kind: "off" } } });
  });
  assert.equal(wire.length, 0);
  assert.equal(outcome?.kind, "error");
});

test("the matrix schema refuses rendering or anti-bot rows and rows the adapter can't send", async () => {
  const text = await readFile(MATRIX_PATH, "utf8");
  const edit = (f: (m: { providers: Record<string, unknown>[] }) => void) => {
    const m = JSON.parse(text);
    f(m);
    return JSON.stringify(m);
  };
  assert.throws(() => parseSettingsMatrix(edit((m) => { const r = m.providers[0]; if (r) r.jsRendering = { sent: true, note: "on" }; })));
  assert.throws(() => parseSettingsMatrix(edit((m) => { const r = m.providers[0]; if (r) r.antiBot = { sent: true, note: "on" }; })));
  assert.throws(() => parseSettingsMatrix(edit((m) => { const r = m.providers.find((p) => p.provider === "linkup"); if (r) r.cache = { kind: "off", wire: { cache: false }, note: "x" }; })), /disagrees/);
  assert.throws(() => parseSettingsMatrix(edit((m) => { const r = m.providers[0]; if (r) m.providers.push(r); })), /at most one row/);
  assert.throws(() => parseSettingsMatrix(edit((m) => { const r = m.providers[0]; if (r) r.provider = "you"; })));
  assert.throws(() => parseSettingsMatrix(edit((m) => { const r = m.providers.find((p) => p.provider === "firecrawl"); if (r) r.redirects = { kind: "follow", wire: { followRedirects: true }, note: "x" }; })), /redirects/);
  assert.equal(parseSettingsMatrix(text).sha256, matrix.sha256);
});
