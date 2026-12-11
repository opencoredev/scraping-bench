import { MODEL } from "@/lib/site";

/**
 * What v2 measures and what it leaves out, in one place so the methodology page, the FAQ and the home page agree.
 * Every example is a stored row: String's v2 scrape rows in results/measure-v2-string/rows.jsonl, with drift in
 * results/measure-v2-string/drift.json. Nothing here is a score, and none of it changes one.
 */

/** v2 answer keys were frozen on this date; String ran five days later (results/measure-v2-string/README.md). */
export const KEYS_FROZEN = "October 19, 2026";

export const SCOPE = {
  tests: `v2 tests whether an agent can pull documentation content and structured registry facts off the live web: docs page headings, package versions, release facts, the URLs in a docs section and the titles of its pages.`,
  excludes: `It is not a test of hardened anti-bot pages, such as retail sites behind bot protection, or of JavaScript-heavy apps. Its sources are docs sites, package registries, GitHub releases, Wikidata and SEC filings, and only 4 of the 300 scrape tasks need JavaScript.`,
  js: `Those 4 pages are on our own test site. Their HTML ships an empty results section, and a script fills it 1.5 seconds after load. The answer is checked to be absent from the initial HTML and present in a browser. That is client-side rendering into an empty element, not hydration of server-rendered HTML.`,
} as const;

export type Miss = {
  taskId: string;
  site: string;
  /** The page URL, or the task ID for our test pages, whose URLs change per run. */
  page: string;
  /** The task's answer field, as named in the task file. */
  field: "heading" | "reference";
  expected: string;
  got: string | null;
  /** The raw check: did the key's text appear anywhere in what the provider returned? */
  raw: boolean;
  why: string;
};

/** String's v2 scrape misses that show the difference between raw presence and the agent's exact answer. */
export const MISSES: readonly Miss[] = [
  {
    site: "Typer",
    taskId: "scrape-page-https-typer-tiangolo-com-contributing",
    page: "https://typer.tiangolo.com/contributing/",
    field: "heading",
    expected: "Development - Contributing",
    got: "Development - Contributing - Typer",
    raw: true,
    why: "String's Markdown opened with the document title as a # heading. The real # H1 came later, and the model took the first one.",
  },
  {
    site: "Context.dev",
    taskId: "scrape-page-https-docs-context-dev-api-reference-batches-retrieve",
    page: "https://docs.context.dev/api-reference/batches/retrieve",
    field: "heading",
    expected: "Retrieve a batch",
    got: "Retrieve a batch - Context.dev",
    raw: true,
    why: "Same shape: # Retrieve a batch - Context.dev first, the real # Retrieve a batch later.",
  },
  {
    site: "Our JavaScript test page",
    taskId: "fixture-v2-js-19019-2-scrape-js-rendered-field-102",
    page: "fixture-v2-js-19019-2-scrape-js-rendered-field-102",
    field: "reference",
    expected: "Calibration-2114903172",
    got: null,
    raw: false,
    why: "The value is written by a script after load, and it never reached the response.",
  },
  {
    site: "Our JavaScript test page",
    taskId: "fixture-v2-js-19019-3-scrape-js-rendered-field-102",
    page: "fixture-v2-js-19019-3-scrape-js-rendered-field-102",
    field: "reference",
    expected: "Calibration-2584248189",
    got: null,
    raw: false,
    why: "Same page type, second seed.",
  },
];

export const DRIFT = {
  taskId: "scrape-pypi-pydantic-settings",
  task: "pydantic-settings' latest version on PyPI",
  frozen: "2.16.0",
  got: "2.16.1",
  text: `String ran five days after the keys froze. By then pydantic-settings had released 2.16.1, and String's response gave the model 2.16.1. Graded against the frozen key of 2.16.0 it fails, even though it was right on the day. The raw check still passed, because 2.16.0 also appeared in the response. The headline keeps the frozen rule; results/measure-v2-string/drift.json records which of String's 20 missed keys moved.`,
} as const;

export const RAW_VS_AGENT = `The raw check is a script asking whether the key's text appears anywhere in what the provider returned. No model is involved. The agent score asks ${MODEL} to read that response and return the exact field. A response can pass raw and still fail the task: on a docs page, the document title and the first H1 often share words, and the task asks for the H1.`;

export const STRUCTURE = `Neither number checks structure. Raw presence and page coverage both look for text, so neither can tell whether a heading came through as a heading or as a line in a menu.`;

export const RENDERING = `Every v2 provider ran at its default settings. Turning on browser rendering or tuned settings is meant to recover client-rendered content; the v2 scores don't measure whether it does. A browser render takes longer and on some plans costs more credits. An agent at scale pays that on every page, most of which are docs that don't need it. Some defaults already pick a browser per page, among them Jina's auto engine, Spider's smart mode and String. We don't know how each provider decides when to render, so v2 only reports what its default output contained.`;

export const TUNED_V21 = `The v2.1 live campaign ran default and tuned settings on a separate set of retail, client-rendered and JSON pages. Its results have their own page and are not merged into the v2 scoreboard, which stays as measured.`;
