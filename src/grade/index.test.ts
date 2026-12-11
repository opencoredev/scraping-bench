import { test } from "node:test";
import assert from "node:assert/strict";
import {
  canonicalUrl,
  gradeAnswer,
  gradeField,
  normalizeDate,
  normalizeText,
  normalizeVersion,
  parseNumber,
  setScores,
} from "./index.ts";
import { gradeRaw } from "../raw/index.ts";
import type { ExpectedField } from "../core/types.ts";

test("text folds Unicode width, case, whitespace, punctuation, but preserves accents", () => {
  assert.equal(normalizeText("  ＨELLO,\nWorld!  "), "hello world");
  assert.equal(normalizeText("Cafe\u0301"), normalizeText("CAFÉ"));
  assert.notEqual(normalizeText("cafe"), normalizeText("café"));
});
for (const [value, expected] of [
  ["$1,234.50", 1234.5],
  ["€ 2.5 M", 2.5e6],
  ["3 billion USD", 3e9],
  ["(£42)", -42],
  ["10 kg", 10],
  ["25%", 25],
  ["-3K", -3000],
  ["0", 0],
  ["USD 5", 5],
  ["1.2.3", null],
  ["NaN", null],
  ["3 widgets", null],
  ["42)", null],
] satisfies [string, number | null][])
  test(`number ${value}`, () => assert.equal(parseNumber(value), expected));
test("non-string numbers and invalid values", () => {
  assert.equal(parseNumber(42), 42);
  assert.equal(parseNumber(Infinity), null);
  assert.equal(parseNumber(null), null);
});
for (const [value, expected] of [
  ["v1.2", "1.2.0"],
  ["1.2.3+build.4", "1.2.3"],
  ["v2.0.0-RC.1", "2.0.0-rc.1"],
  ["latest", null],
  ["1.2.3.4", null],
] satisfies [string, string | null][])
  test(`version ${value}`, () =>
    assert.equal(normalizeVersion(value), expected));
for (const [value, expected] of [
  ["2026-10-16", "2026-10-16"],
  ["2026/1/2", "2026-01-02"],
  ["10/16/2026", "2026-10-16"],
  ["October 16, 2026", "2026-10-16"],
  ["16 October 2026", "2026-10-16"],
  ["2026-10-16T23:59:00-05:00", "2026-10-16"],
  ["2024-02-29", "2024-02-29"],
  ["2026-02-29", null],
  ["February 30, 2026", null],
  ["yesterday", null],
] satisfies [string, string | null][])
  test(`date ${value}`, () => assert.equal(normalizeDate(value), expected));
for (const [value, expected] of [
  [
    "HTTP://WWW.Example.COM:80/a/?utm_source=x&b=2&a=1#hi",
    "example.com/a?a=1&b=2",
  ],
  ["https://example.com:443/", "example.com"],
  ["example.com/a/", "example.com/a"],
  ["https://example.com:8443/a", "example.com:8443/a"],
  ["https://u:p@example.com", null],
  ["ftp://example.com", null],
  ["%%% nonsense", null],
] satisfies [string, string | null][])
  test(`URL ${value}`, () => assert.equal(canonicalUrl(value), expected));
const cases: { field: ExpectedField; got: unknown; pass: boolean }[] = [
  {
    field: { kind: "text", name: "a", accept: ["Hello world", "hi"] },
    got: "HELLO, WORLD!",
    pass: true,
  },
  {
    field: { kind: "text", name: "a", accept: ["hello"] },
    got: 42,
    pass: false,
  },
  {
    field: { kind: "number", name: "a", value: 100, tolerance: 1 },
    got: "$101",
    pass: true,
  },
  {
    field: { kind: "number", name: "a", value: 100, tolerance: 1 },
    got: "102",
    pass: false,
  },
  {
    field: { kind: "version", name: "a", value: "1.2.0" },
    got: "v1.2",
    pass: true,
  },
  {
    field: { kind: "version", name: "a", value: "1.2.0" },
    got: "1.2.0-beta",
    pass: false,
  },
  {
    field: { kind: "date", name: "a", value: "2026-10-16" },
    got: "October 16, 2026",
    pass: true,
  },
  { field: { kind: "none", name: "a" }, got: null, pass: true },
  { field: { kind: "none", name: "a" }, got: "", pass: true },
  { field: { kind: "none", name: "a" }, got: [], pass: true },
  { field: { kind: "none", name: "a" }, got: undefined, pass: false },
  { field: { kind: "none", name: "a" }, got: 0, pass: false },
  {
    field: {
      kind: "url-set",
      name: "a",
      urls: ["https://x.com/a", "https://x.com/b"],
      minRecall: 0.5,
      minPrecision: 1,
    },
    got: ["http://www.x.com/a/", "https://x.com/a#x"],
    pass: true,
  },
  {
    field: {
      kind: "url-set",
      name: "a",
      urls: ["https://x.com/a"],
      minRecall: 1,
      minPrecision: 1,
    },
    got: ["https://x.com/a", "https://x.com/other"],
    pass: false,
  },
  {
    field: {
      kind: "url-set",
      name: "a",
      urls: [],
      minRecall: 1,
      minPrecision: 1,
    },
    got: [],
    pass: true,
  },
  {
    field: { kind: "text-set", name: "a", items: ["One", "Two"] },
    got: ["two", "ONE!", "one"],
    pass: true,
  },
  {
    field: { kind: "text-set", name: "a", items: ["One"] },
    got: [42],
    pass: false,
  },
];
for (const [i, c] of cases.entries())
  test(`field kind ${c.field.kind} case ${i}`, () =>
    assert.equal(gradeField(c.field, c.got).pass, c.pass));
test("all fields required and missing none cannot pass", () => {
  assert.deepEqual(
    gradeAnswer([{ kind: "none", name: "absent" }], {}).map((f) => f.pass),
    [false],
  );
  assert.deepEqual(setScores([], ["a"]), { recall: 0, precision: 0 });
  assert.deepEqual(setScores([], []), { recall: 1, precision: 1 });
});
test("raw checks all evidence and normalizes numeric/version/date values", () => {
  const fields: ExpectedField[] = [
    { kind: "number", name: "price", value: 1200, tolerance: 0 },
    { kind: "version", name: "version", value: "2.4.1" },
    { kind: "date", name: "date", value: "2026-10-16" },
    { kind: "text", name: "stock", accept: ["in stock"] },
  ];
  const data = {
    track: "scrape",
    markdown: "Price: $1.2K; v2.4.1; October 16, 2026. IN STOCK.",
    finalUrl: null,
  } satisfies Parameters<typeof gradeRaw>[1];
  assert.equal(
    gradeRaw(fields, data).fields.every((f) => f.pass),
    true,
  );
  assert.equal(
    gradeRaw(
      [...fields, { kind: "text", name: "missing", accept: ["out of stock"] }],
      data,
    ).fields.every((f) => f.pass),
    false,
  );
  assert.equal(
    gradeRaw([{ kind: "none", name: "x" }], data).applicability,
    "n/a",
  );
  assert.equal(
    gradeRaw([{ kind: "text", name: "x", accept: ["price"] }], {
      track: "map",
      urls: [],
    }).applicability,
    "n/a",
  );
});
test("raw URL check uses hits, not a misleading snippet link", () => {
  const f: ExpectedField = {
    kind: "url-set",
    name: "urls",
    urls: ["https://gold.com"],
    minRecall: 1,
    minPrecision: 1,
  };
  const raw = gradeRaw([f], {
    track: "search",
    hits: [
      {
        url: "https://wrong.com",
        title: "",
        snippet: "https://gold.com",
        content: null,
        publishedAt: null,
      },
    ],
  });
  assert.equal(raw.fields[0]?.pass, false);
});

test("units do not become magnitude suffixes", () => {
  assert.equal(parseNumber("42 ms"), 42);
  assert.equal(parseNumber("42 MB"), 42);
  assert.equal(parseNumber("42 M"), 42000000);
});

test("raw search finds gold URL among other retrieved hits", () => {
  const field: ExpectedField = {
    kind: "url-set",
    name: "source",
    urls: ["https://gold.com"],
    minRecall: 1,
    minPrecision: 1,
  };
  const raw = gradeRaw([field], {
    track: "search",
    hits: ["https://other.com", "https://gold.com"].map((url) => ({
      url,
      title: "",
      snippet: "",
      content: null,
      publishedAt: null,
    })),
  });
  assert.equal(raw.fields[0]?.pass, true);
});

test("text grading ignores private-use and format characters on either side", () => {
  assert.equal(normalizeText("In\u200btro\u00adduction\ue000 A\u200dPI\u2060"), "introduction api");
  assert.equal(normalizeText("Cafe\u200b\u0301"), "café");
  for (const [expected, answer] of [["Introduction API", "In\u200btroduction\ue000 API"], ["Introduction\ue000 A\u200dPI", "Introduction API"]] satisfies [string, string][]) {
    assert.equal(gradeField({ kind: "text", name: "heading", accept: [expected] }, answer).pass, true);
    assert.equal(gradeField({ kind: "text-set", name: "headings", items: [expected] }, [answer]).pass, true);
  }
});

// ---------- identifier (v3) ----------

const ident = (
  accept: readonly [string, ...string[]],
  caseRule: "sensitive" | "insensitive" | "spdx" = "sensitive",
): ExpectedField => ({ kind: "identifier", name: "id", accept, caseRule, forms: [] });
const passes = (field: ExpectedField, got: unknown) => gradeField(field, got).pass;

test("identifier: real keys from every source pass exactly, after trim and NFKC", () => {
  for (const value of [
    "454.0", "12.42", "26.45.1", // App Store versions
    "v6.0.0-beta.0", "v2.0.22-next", "v2026.11.09", "1.23", // GitHub tags
    "1.15.0", "1.0.154", "Apache-2.0 OR MIT", // crates.io
    "1.14.1", "MIT", // npm
    "R194801-FRE-091", "25968_smiley_stamper_10pc_set", "4570189213189", // Shopify SKUs
    "man_alive", "Bluestein", "basicallygames.bsky.social", "qwen-community-1.0",
  ]) {
    assert.ok(passes(ident([value]), value), value);
    assert.ok(passes(ident([value]), `  ${value}\n`), `${value} with whitespace`);
  }
  assert.ok(passes(ident(["WJ16746"]), "ＷＪ１６７４６"), "full-width SKU folds under NFKC");
});

test("identifier: only preregistered variants pass", () => {
  const tag = ident(["v26.9.1", "26.9.1"]);
  assert.ok(passes(tag, "v26.9.1"));
  assert.ok(passes(tag, "26.9.1"));
  for (const wrong of ["V26.9.1", "26.9", "v26.9", "26.9.1.0", "release-26.9.1", "v 26.9.1"]) assert.equal(passes(tag, wrong), false, wrong);
  // crates.io shows `v1.15.0`, but the leading v is not a registered variant for the crate version.
  assert.equal(passes(ident(["1.15.0"]), "v1.15.0"), false);
  // The version kind would accept a dropped `.0`; the identifier kind does not.
  assert.equal(passes(ident(["454.0"]), "454"), false);
});

test("identifier: punctuation collisions of real keys fail", () => {
  const cases: [string, string[]][] = [
    ["R194801-FRE-091", ["R194801.FRE.091", "R194801_FRE_091", "R194801FRE091", "R194801-FRE091"]],
    ["25968_smiley_stamper_10pc_set", ["25968-smiley-stamper-10pc-set", "25968smiley_stamper_10pc_set"]],
    ["v6.0.0-beta.0", ["v6.0.0.beta.0", "v6.0.0_beta.0", "v6.0.0beta.0", "v6-0-0-beta-0"]],
    ["v2026.11.09", ["v2026-11-09", "v20261109", "v2026.1109"]],
    ["Apache-2.0 OR MIT", ["Apache_2.0 OR MIT", "Apache-2-0 OR MIT", "Apache2.0 OR MIT"]],
    ["qwen-community-1.0", ["qwen_community_1.0", "qwen-community-10"]],
    ["man_alive", ["man-alive", "manalive"]],
    // A version that is a prefix of the answer, and the reverse.
    ["1.14.1", ["1.14.10", "1.14"]],
    ["1.0.154", ["1.0.15", "1.0.1540"]],
  ];
  for (const [key, collisions] of cases)
    for (const c of collisions) assert.equal(passes(ident([key]), c), false, `${key} vs ${c}`);
  // The text kind folds punctuation, which is why identifiers need their own kind.
  const asText: ExpectedField = { kind: "text", name: "tag", accept: ["release-2026-11"] };
  assert.equal(passes(asText, "release-2026.11"), true);
  assert.equal(passes(ident(["release-2026-11"]), "release-2026.11"), false);
});

test("identifier: case is kept unless the source documents folding", () => {
  assert.equal(passes(ident(["Bluestein"]), "bluestein"), false, "HN user names are case-sensitive");
  assert.equal(passes(ident(["apache-2.0"]), "Apache-2.0"), false, "Hugging Face license tags are kept exact");
  assert.ok(passes(ident(["bookshop.org"], "insensitive"), "Bookshop.org"), "Bluesky handles are case-insensitive");
  const spdx = ident(["MIT OR Apache-2.0"], "spdx");
  assert.ok(passes(spdx, "mit OR apache-2.0"), "SPDX ids match case-insensitively");
  assert.ok(passes(ident(["BSD-3-Clause"], "spdx"), "bsd-3-clause"));
  assert.equal(passes(spdx, "MIT or Apache-2.0"), false, "SPDX operators are case-sensitive");
  assert.equal(passes(spdx, "Apache-2.0 OR MIT"), false, "operand order is not normalized");
  assert.equal(passes(spdx, "MIT  OR Apache-2.0"), false, "inner spacing is kept");
});

test("identifier: non-string answers fail", () => {
  for (const got of [4570189213189, null, undefined, ["4570189213189"], { sku: "4570189213189" }])
    assert.equal(passes(ident(["4570189213189"]), got), false, String(got));
  assert.equal(gradeField(ident(["MIT"], "spdx"), "MIT").note, "exact identifier (spdx)");
});

test("identifier: the task schema parses it", async () => {
  const { taskSchema } = await import("../core/schema.ts");
  const task = taskSchema.parse({
    id: "v3-crates-portable-atomic", track: "scrape", family: "v3-crates", instruction: "x",
    input: { track: "scrape", url: "https://crates.io/crates/portable-atomic" },
    expected: [{ kind: "identifier", name: "version", accept: ["1.15.0"], caseRule: "sensitive", forms: ["v1.15.0"] }],
    source: { kind: "authoritative", source: "crates.io API", checkedAt: "2026-11-09T00:00:00.000Z" }, site: "crates.io",
  });
  assert.equal(task.expected[0].kind, "identifier");
  assert.throws(() => taskSchema.parse({ ...task, expected: [{ kind: "identifier", name: "v", accept: ["1"], caseRule: "loose", forms: [] }] }));
});

test("url-set: the agent's singleton answer needs precision and recall 1", () => {
  const repo: ExpectedField = { kind: "url-set", name: "repository", urls: ["https://github.com/webpack/webpack"], minRecall: 1, minPrecision: 1 };
  assert.ok(passes(repo, ["https://www.github.com/webpack/webpack/"]));
  assert.equal(passes(repo, ["https://github.com/webpack/webpack", "https://github.com/webpack/webpack-cli"]), false);
  for (const wrong of ["https://github.com/webpack/webpack-cli", "https://github.com/web-pack/webpack", "https://github.com/web.pack/webpack"])
    assert.equal(passes(repo, [wrong]), false, wrong);
  const item: ExpectedField = { kind: "url-set", name: "link", urls: ["https://news.ycombinator.com/item?id=45000000"], minRecall: 1, minPrecision: 1 };
  assert.equal(passes(item, ["https://news.ycombinator.com/item?id=45000001"]), false);
});
