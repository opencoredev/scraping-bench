import { test } from "node:test";
import assert from "node:assert/strict";
import type { ExpectedField, IdentifierCase } from "../core/types.ts";
import { canonicalUrlsIn, containsValue, gradeRaw, identifierOccurs, V3_RAW_RULES } from "./index.ts";

const ident = (accept: readonly [string, ...string[]], opts: { caseRule?: IdentifierCase; forms?: readonly string[] } = {}): ExpectedField => ({
  kind: "identifier",
  name: "id",
  accept,
  caseRule: opts.caseRule ?? "sensitive",
  forms: opts.forms ?? [],
});

// Page text in the shape scrape providers return it, built around real keys from results/campaign-v3/candidates.jsonl.
const PAGES = {
  crates: "# portable-atomic\n\nv1.15.0\n\nPortable atomic types including support for 128-bit atomics, atomic float, etc.\n\n## Metadata\n\nApache-2.0 OR MIT\n\n2 months ago",
  npm: "@webassemblyjs/ast\n\n1.14.1 • Public • Published 2 months ago\n\n## Install\n\nnpm i @webassemblyjs/ast\n\nLicense\n\nMIT\n\n[Repository](https://github.com/xtuc/webassemblyjs) [Homepage](https://github.com/xtuc/webassemblyjs#readme)\n\n[Support](https://www.npmjs.com/support)",
  appstore: "Instagram\n\nInstagram, Inc.\n\nWhat’s New\n\nVersion 454.0\n\nVersion History\n\nThe latest Instagram update includes bug fixes.",
  github: "Releases 87\n\n[v6.0.0-beta.0 Latest](https://github.com/KRTirtho/spotube/releases/tag/v6.0.0-beta.0)\n\n+ 86 releases\n\nLicense: [MIT license](https://github.com/KRTirtho/spotube/blob/master/LICENSE)",
  shopify: "Woolen Jacquard Sweater\n\nSKU: R194801-FRE-091\n\nSize: S M L",
  mastodon: "Chris\n\n@man_alive@mastodon.hosnet.fr\n\nApr 08, 2026, 08:33 AM",
  bluesky: "Bookshop.org\n\n@Bookshop.org\n\nsupporting indie bookstores",
  hf: "Fill-Mask • Transformers • License: apache-2.0",
} as const;

test("identifier presence: real keys are found where the page shows them", () => {
  assert.ok(containsValue(ident(["1.15.0"], { forms: ["v1.15.0"] }), PAGES.crates), "crates version via its v-prefixed form");
  assert.ok(containsValue(ident(["Apache-2.0 OR MIT"], { caseRule: "spdx" }), PAGES.crates));
  assert.ok(containsValue(ident(["1.14.1"]), PAGES.npm));
  assert.ok(containsValue(ident(["MIT"], { caseRule: "spdx" }), PAGES.npm));
  assert.ok(containsValue(ident(["454.0"], { forms: ["Version 454.0"] }), PAGES.appstore));
  assert.ok(containsValue(ident(["v6.0.0-beta.0", "6.0.0-beta.0"]), PAGES.github));
  assert.ok(containsValue(ident(["R194801-FRE-091"]), PAGES.shopify));
  assert.ok(containsValue(ident(["man_alive"]), PAGES.mastodon), "@ and @server bound the user name");
  assert.ok(containsValue(ident(["bookshop.org"], { caseRule: "insensitive" }), PAGES.bluesky));
  assert.ok(containsValue(ident(["apache-2.0"]), PAGES.hf));
});

test("identifier presence: the bare crates version is not found inside v1.15.0 without its form", () => {
  assert.equal(containsValue(ident(["1.15.0"]), PAGES.crates), false);
});

test("identifier presence: collisions and longer identifiers are not matches", () => {
  const absent: [ExpectedField, string][] = [
    [ident(["1.2.3"]), "upgrade to 1.2.30 today"],
    [ident(["1.2.3"]), "see v1.2.3-beta"],
    [ident(["1.2.3"]), "build 1.2.3+meta"],
    [ident(["1.2.3"]), "file_1.2.3"],
    [ident(["1.14.1"]), "1.14.10 • Public"],
    [ident(["454.0"], { forms: ["Version 454.0"] }), "Version 454.0.1"],
    [ident(["v6.0.0-beta.0"]), "v6.0.0-beta.01 Latest"],
    [ident(["R194801-FRE-091"]), "SKU: R194801.FRE.091"],
    [ident(["R194801-FRE-091"]), "SKU: R194801-FRE-0912"],
    [ident(["man_alive"]), "@man_alive2@mastodon.hosnet.fr"],
    [ident(["Bluestein"]), "by bluestein 2 hours ago"],
    [ident(["apache-2.0"]), "License: Apache-2.0"],
    [ident(["MIT OR Apache-2.0"], { caseRule: "spdx" }), "License: mit or apache-2.0"],
    [ident(["MIT"], { caseRule: "spdx" }), "MIT-0"],
  ];
  for (const [field, text] of absent) assert.equal(containsValue(field, text), false, `${JSON.stringify(field)} in ${text}`);
});

test("identifier presence: boundaries are start, end, whitespace and other punctuation", () => {
  for (const text of ["1.2.3", "v: 1.2.3", "(1.2.3)", "[1.2.3]", "\"1.2.3\"", "1.2.3, then", "is 1.2.3.", "is 1.2.3!", "1.2.3/linux", "@1.2.3"])
    assert.ok(identifierOccurs(text, "1.2.3", "sensitive"), text);
  for (const text of ["1.2.3.4", "1.2.3.x", "a1.2.3", "1.2.3é", "1.2.3_", "+1.2.3"]) assert.equal(identifierOccurs(text, "1.2.3", "sensitive"), false, text);
  assert.ok(identifierOccurs("ＲＥＬ-１", "REL-1", "sensitive"), "NFKC on both sides");
  assert.equal(identifierOccurs("anything", "  ", "sensitive"), false, "an empty identifier is never present");
});

test("URL presence: membership of the canonical target, with no precision requirement", () => {
  const repo: ExpectedField = { kind: "url-set", name: "repository", urls: ["https://github.com/xtuc/webassemblyjs"], minRecall: 1, minPrecision: 1 };
  assert.ok(containsValue(repo, PAGES.npm, V3_RAW_RULES), "found among the page's other links");
  assert.equal(containsValue(repo, PAGES.npm), false, "v2 rules still grade every link as the answer set");
  assert.ok(containsValue(repo, "Repository\n\ngithub.com/xtuc/webassemblyjs\n\nHomepage", V3_RAW_RULES), "scheme-less link text counts");
  assert.ok(containsValue(repo, "Source: https://www.github.com/xtuc/webassemblyjs/.", V3_RAW_RULES), "www, trailing slash and sentence period");
  for (const wrong of ["https://github.com/xtuc/webassemblyjs-cli", "https://github.com/xtuc/webassembly.js", "https://github.com/xtuc", "https://github.com/xtuc/webassemblyjs/tree/main"])
    assert.equal(containsValue(repo, `[Repository](${wrong})`, V3_RAW_RULES), false, wrong);
  const story: ExpectedField = { kind: "url-set", name: "link", urls: ["https://example.org/post?id=7&ref=a"], minRecall: 1, minPrecision: 1 };
  assert.ok(containsValue(story, "[story](https://example.org/post?ref=a&id=7&utm_source=hn)", V3_RAW_RULES), "parameter order and tracking dropped");
  assert.equal(containsValue(story, "[story](https://example.org/post?id=8&ref=a)", V3_RAW_RULES), false, "a changed query value fails");
  assert.equal(containsValue(story, "[story](https://example.org/post-?id=7&ref=a)", V3_RAW_RULES), false);
});

test("URL presence: a scheme-less link is read whole, port, path and query included", () => {
  const url = (u: string): ExpectedField => ({ kind: "url-set", name: "link", urls: [u], minRecall: 1, minPrecision: 1 });
  const has = (target: string, text: string) => containsValue(url(target), text, V3_RAW_RULES);
  // Root URL with a query: the query is part of the link, so it neither passes the bare root nor misses the query URL.
  assert.equal(has("https://example.org", "see example.org?x=1"), false, "a query link is not the root");
  assert.ok(has("https://example.org/?x=1", "see example.org?x=1"), "root with a query");
  assert.ok(has("https://example.org/?x=1", "see example.org/?x=1."), "root with a query, slash and sentence period");
  assert.ok(has("https://example.org", "did you visit example.org?"), "a question mark ending a sentence is not a query");
  assert.equal(has("https://example.org/?x=1", "see example.org?x=2"), false, "changed root query value");
  // Non-default ports stay on the host.
  assert.ok(has("https://example.org:8443/x", "at example.org:8443/x"), "bare host with a port");
  assert.ok(has("https://example.org:8443/?a=1", "at (example.org:8443?a=1)"), "port then query");
  assert.equal(has("https://example.org/x", "at example.org:8443/x"), false, "a port link is not the portless one");
  assert.equal(has("https://example.org:8443/x", "at example.org/x"), false, "the portless link is not the port one");
  assert.equal(has("https://example.org:8443/x", "at example.org:8080/x"), false, "a different port");
  // The wrong-path, `-` vs `.` and changed-query cases, scheme-less.
  const repo = "https://github.com/xtuc/webassemblyjs";
  assert.ok(has(repo, "Repository github.com/xtuc/webassemblyjs"));
  for (const wrong of ["github.com/xtuc/webassemblyjs-cli", "github.com/xtuc/webassembly.js", "github.com/xtuc/webassembly-js", "github.com/xtuc", "github.com/xtuc/webassemblyjs/tree/main"])
    assert.equal(has(repo, `Repository ${wrong}`), false, wrong);
  assert.equal(has("https://github.com/xtuc/webassembly-js", "Repository github.com/xtuc/webassembly.js"), false, "`.` for `-`");
  const story = "https://example.org/post?id=7&ref=a";
  assert.ok(has(story, "story: example.org/post?ref=a&id=7&utm_source=hn"), "parameter order and tracking dropped");
  assert.equal(has(story, "story: example.org/post?id=8&ref=a"), false, "changed query value");
  assert.equal(has(story, "story: example.org/post-?id=7&ref=a"), false, "changed path");
  // A host that runs on into identifier characters is not a shorter host.
  assert.equal(has("https://example.org", "example.org_x and example.organic"), false);
});

test("canonicalUrlsIn: extracts scheme and bare links", () => {
  const urls = canonicalUrlsIn("see https://a.example/x, b.example/y and mail me@c.example. Version 1.2.3");
  assert.ok(urls.has("a.example/x"));
  assert.ok(urls.has("b.example/y"));
  assert.equal(urls.has("c.example"), false, "an email domain is not a link");
  assert.equal([...urls].some((u) => u.startsWith("1.2")), false, "versions are not hosts");
});

test("gradeRaw: v3 rules apply to scrape output, identifiers included", () => {
  const expected: ExpectedField[] = [
    ident(["1.14.1"]),
    { ...ident(["MIT"], { caseRule: "spdx" }), name: "license" },
    { kind: "url-set", name: "repository", urls: ["https://github.com/xtuc/webassemblyjs"], minRecall: 1, minPrecision: 1 },
  ];
  const data = { track: "scrape", markdown: PAGES.npm, finalUrl: null } as const;
  const v3 = gradeRaw(expected, data, V3_RAW_RULES);
  assert.equal(v3.applicability, "graded");
  assert.deepEqual(v3.fields.map((f) => f.pass), [true, true, true]);
  assert.deepEqual(gradeRaw(expected, data).fields.map((f) => f.pass), [true, true, false]);
});

// Pilot 20261109c: the answer-in-response check missed values the provider's first response showed. Excerpts are
// short cuts of the stored responses; the keys are the windows' live keys.
test("pilot 20261109c: v3 raw presence reads values inside markdown links, ISO timestamps and '9 Nov, 2026'", () => {
  const license = ident(["Apache-2.0 OR MIT"], { caseRule: "spdx" });
  const crates = "Minimum Rust version: v1.34.0\n\nLicense: [Apache-2.0](https://choosealicense.com/licenses/apache-2.0) OR [MIT](https://choosealicense.com/licenses/mit)\n\n";
  const post: ExpectedField = { kind: "text", name: "post", accept: ["Somebody made me mad. So I decided to write about joy.\ngreerjacksonbooks.substack.com/p/joyfinding\n\n#joy #blackhomecraft #Sunday #presentmoment"] };
  const firecrawlPost = "Somebody made me mad. So I decided to write about joy.\n[greerjacksonbooks.substack.com/p/joyfinding](https://greerjacksonbooks.substack.com/p/joyfinding)\n\n[#joy](https://bsky.app/hashtag/joy) [#blackhomecraft](https://bsky.app/hashtag/blackhomecraft) [#Sunday](https://bsky.app/hashtag/Sunday) [#presentmoment](https://bsky.app/hashtag/presentmoment)";
  const posted: ExpectedField = { kind: "date", name: "posted", value: "2026-04-08" };
  const jsonLd = '"datePublished":"2026-04-08T08:33:34Z","dateModified":null';
  const released: ExpectedField = { kind: "date", name: "released", value: "2026-11-09" };
  const steam = "Release Date:\n\n9 Nov, 2026\n\nDeveloper:";
  for (const [field, text] of [[license, crates], [post, firecrawlPost], [posted, jsonLd], [released, steam]] as const) {
    assert.equal(containsValue(field, text, V3_RAW_RULES), true, text.slice(0, 40));
    // v2 is unchanged: its published raw results stay as they were.
    assert.equal(containsValue(field, text), false, `v2 ${text.slice(0, 40)}`);
  }
  // Still exact: a different day, a different license expression, link text that isn't the post.
  assert.equal(containsValue({ ...posted, value: "2026-04-09" }, jsonLd, V3_RAW_RULES), false);
  assert.equal(containsValue({ ...released, value: "2026-11-10" }, steam, V3_RAW_RULES), false);
  assert.equal(containsValue(ident(["MIT OR Apache-2.0"], { caseRule: "spdx" }), crates, V3_RAW_RULES), false);
  assert.equal(containsValue(ident(["1.34"]), crates, V3_RAW_RULES), false, "v1.34.0 does not contain 1.34");
  // URL membership still reads the link targets.
  assert.equal(containsValue({ kind: "url-set", name: "u", urls: ["https://greerjacksonbooks.substack.com/p/joyfinding"], minRecall: 1, minPrecision: 1 }, firecrawlPost, V3_RAW_RULES), true);
});
