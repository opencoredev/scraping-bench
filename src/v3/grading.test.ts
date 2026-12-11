import { test } from "node:test";
import assert from "node:assert/strict";
import { gradeField } from "../grade/index.ts";
import { caseRuleFor, collisions, gateField, toExpected, wrongAnswers, zoneDays } from "./grading.ts";
import type { KeyField } from "./match.ts";
import { keySha256, parseOracle } from "./oracle.ts";
import { blueskyServerText } from "./sources.ts";

// Real admitted keys from results/campaign-v3/candidates.jsonl.
const crate: KeyField = { kind: "identifier", name: "version", value: "1.15.0", forms: ["v1.15.0"] };
const tag: KeyField = { kind: "identifier", name: "release", value: "v6.0.0-beta.0", variants: ["6.0.0-beta.0"], forms: ["Spotube v6.0.0-beta.0"] };

test("toExpected: identifiers get their variants, forms and the source's case rule", () => {
  assert.deepEqual(toExpected("github", tag), { kind: "identifier", name: "release", accept: ["v6.0.0-beta.0", "6.0.0-beta.0"], caseRule: "sensitive", forms: ["Spotube v6.0.0-beta.0"] });
  assert.equal(caseRuleFor("bluesky", "handle"), "insensitive");
  assert.equal(caseRuleFor("crates", "license"), "spdx");
  assert.equal(caseRuleFor("huggingface", "license"), "sensitive");
  assert.equal(caseRuleFor("hn", "author"), "sensitive");
  assert.deepEqual(toExpected("appstore", { kind: "text", name: "seller", value: "Instagram, Inc." }), { kind: "text", name: "seller", accept: ["Instagram, Inc."] });
  assert.deepEqual(toExpected("steam", { kind: "text-set", name: "genres", items: ["Action", "Indie"] }), { kind: "text-set", name: "genres", items: ["Action", "Indie"] });
});

test("collisions: each separator swapped or dropped, a trailing digit added, accepted values skipped", () => {
  const field = toExpected("shopify", { kind: "identifier", name: "sku", value: "CL5689-01-36" });
  assert.equal(field.kind, "identifier");
  if (field.kind !== "identifier") return;
  assert.deepEqual([...collisions(field)].sort(), ["CL5689-01-360", "CL5689-01.36", "CL5689-0136", "CL5689-01_36", "CL5689.01-36", "CL568901-36", "CL5689_01-36"].sort());
  const short = toExpected("github", { kind: "identifier", name: "release", value: "1.23", variants: ["v1.23"] });
  if (short.kind !== "identifier") return;
  assert.ok(!collisions(short).includes("v1.23") && !collisions(short).includes("1.23"));
  for (const c of collisions(short)) assert.equal(gradeField(short, c).pass, false, c);
});

test("wrongAnswers: one close miss per field; sets also get an extra item", () => {
  assert.deepEqual(wrongAnswers(toExpected("crates", crate)), [{ answer: "1.15.1", rawShouldFail: true }]);
  assert.deepEqual(wrongAnswers(toExpected("steam", { kind: "date", name: "released", value: "2026-12-31" })), [{ answer: "2027-01-01", rawShouldFail: true }]);
  assert.deepEqual(wrongAnswers(toExpected("shopify", { kind: "text-set", name: "options", items: ["Color", "Size"] })).map((w) => w.answer), [["Color"], ["Color", "Size", "Unlisted"]]);
  assert.deepEqual(wrongAnswers(toExpected("shopify", { kind: "text", name: "vendor", value: "トーキング" })).map((w) => w.answer), ["トーキンx"]);
});

test("gateField: real keys from each source pass every check", () => {
  const keys: [Parameters<typeof gateField>[0], KeyField][] = [
    ["crates", crate],
    ["github", tag],
    ["crates", { kind: "identifier", name: "license", value: "Apache-2.0 OR MIT" }],
    ["npm", { kind: "identifier", name: "license", value: "MIT" }],
    ["appstore", { kind: "identifier", name: "version", value: "454.0", forms: ["Version 454.0"] }],
    ["shopify", { kind: "identifier", name: "sku", value: "25968_smiley_stamper_10pc_set" }],
    ["mastodon", { kind: "identifier", name: "username", value: "man_alive", forms: ["@man_alive", "@man_alive@mastodon.hosnet.fr"] }],
    ["mastodon", { kind: "date", name: "posted", value: "2026-04-08", forms: ["Apr 08, 2026, 08:33 AM"] }],
    ["bluesky", { kind: "identifier", name: "handle", value: "bookshop.org", forms: ["@bookshop.org"] }],
    ["bluesky", { kind: "date", name: "posted", value: "2026-08-23", forms: ["2:51 AM · Aug 23, 2026"] }],
    ["hn", { kind: "text", name: "site", value: "arstechnica.com", forms: ["arstechnica.com/gaming"] }],
    ["huggingface", { kind: "text", name: "task", value: "fill mask", forms: ["Fill-Mask"] }],
    ["steam", { kind: "text-set", name: "genres", items: ["Action", "Adventure", "Indie", "RPG", "Simulation"] }],
    ["shopify", { kind: "text", name: "title", value: "ちいかわ ファーハット Fluffy Time（トリオ） ホワイト" }],
  ];
  for (const [source, key] of keys) {
    const gate = gateField(source, key);
    assert.ok(gate.pass, `${source}/${key.name}: ${JSON.stringify(gate.checks.filter((c) => c.passed !== c.mustPass))}`);
  }
  const tagGate = gateField("github", tag);
  assert.ok(tagGate.checks.some((c) => c.check === "variant" && c.answer === "6.0.0-beta.0" && c.passed));
  assert.ok(tagGate.checks.filter((c) => c.check === "collision").length >= 12);
});

test("gateField: display forms the grader would reject are listed, not failed", () => {
  assert.deepEqual(gateField("crates", crate).formsNotAccepted, ["v1.15.0"]);
  assert.deepEqual(gateField("hn", { kind: "text", name: "site", value: "arstechnica.com", forms: ["arstechnica.com/gaming"] }).formsNotAccepted, ["arstechnica.com/gaming"]);
  assert.deepEqual(gateField("huggingface", { kind: "text", name: "task", value: "fill mask", forms: ["Fill-Mask"] }).formsNotAccepted, []);
});

test("gateField: vacuous and unparseable keys fail", () => {
  // The one real failure: an emoji-only Mastodon display name normalizes to nothing, so any symbol-only answer passes.
  const emoji = gateField("mastodon", { kind: "text", name: "display-name", value: "🐳 🇧🇯 🧛" });
  assert.equal(emoji.pass, false);
  assert.deepEqual(emoji.checks.filter((c) => c.passed !== c.mustPass).map((c) => c.check), ["non-vacuous"]);
  assert.equal(gradeField(toExpected("mastodon", { kind: "text", name: "display-name", value: "🐳 🇧🇯 🧛" }), "!!!").pass, true);
  assert.equal(gateField("steam", { kind: "date", name: "released", value: "2026-02-30" }).pass, false);
  assert.equal(gateField("bluesky", { kind: "text-set", name: "tags", items: ["🤝", "books"] }).pass, false);
});

test("gateField: collisions never contradict a registered variant", () => {
  // A variant spelled like a collision of the key is accepted because it was preregistered, not flagged.
  const gate = gateField("crates", { kind: "identifier", name: "version", value: "1.15.0", variants: ["1-15-0"] });
  assert.ok(gate.pass);
  assert.ok(!gate.checks.some((c) => c.check === "collision" && c.answer === "1-15-0"));
});

// Pilot 20261109c (dev task bluesky/did:plc:j476ec3cg5gnc7nnp36excaj/3mztslhuahc2o): bsky.app's server-rendered
// `<p id="bsky_post_text">` is the post text, a newline and the external link card's URI. Contextdev, Linkup and
// TinyFish returned that page and the agent copied it; the grader rejected it. Post text and URI from the oracle.
const BSKY_TEXT = "NAACP President on the Mississippi Senate Race as Count Continues, with Democrat Colom just ahead.\nyoutu.be/tyNQCpY9duA";
const bskyBody = (embed?: unknown) => JSON.stringify({ posts: [{ uri: "at://did:plc:j476ec3cg5gnc7nnp36excaj/app.bsky.feed.post/3mztslhuahc2o", indexedAt: "2026-11-09T01:46:54.470Z", author: { handle: "fiveminutenews.bsky.social", displayName: "FIVE MINUTE NEWS" }, record: { text: BSKY_TEXT, createdAt: "2026-11-09T01:46:53.000Z", ...(embed ? { embed } : {}) } }] });
const bskyPost = (embed?: unknown) => {
  const key = parseOracle("bluesky", "did:plc:j476ec3cg5gnc7nnp36excaj/3mztslhuahc2o", [bskyBody(embed)]).find((f) => f.name === "post");
  assert.ok(key);
  return { key, field: toExpected("bluesky", key) };
};

test("pilot 20261109c: Bluesky's server-rendered post text, with its link card's URL appended, is an accepted post", () => {
  const { key, field } = bskyPost({ $type: "app.bsky.embed.external", external: { uri: "https://youtu.be/tyNQCpY9duA", title: "t", description: "d" } });
  assert.deepEqual(key, { kind: "text", name: "post", value: BSKY_TEXT, variants: [`${BSKY_TEXT}\nhttps://youtu.be/tyNQCpY9duA`] });
  // The answers the pilot graded wrong (contextdev and Linkup collapsed the newlines, TinyFish kept them).
  for (const got of [`${BSKY_TEXT.replace("\n", " ")} https://youtu.be/tyNQCpY9duA`, `${BSKY_TEXT}\nhttps://youtu.be/tyNQCpY9duA`, BSKY_TEXT]) assert.equal(gradeField(field, got).pass, true, got);
  for (const got of [`${BSKY_TEXT}\nhttps://youtu.be/other`, `${BSKY_TEXT} https://youtu.be/tyNQCpY9duA extra`, "NAACP President on the Mississippi Senate Race"]) assert.equal(gradeField(field, got).pass, false, got);
  assert.equal(gateField("bluesky", key).pass, true);
  assert.equal(keySha256([key]), keySha256([{ kind: "text", name: "post", value: BSKY_TEXT }]), "a variant never changes the key's hash");
});

test("a Bluesky post without an external card, or whose text already has the URL, gets no variant", () => {
  const plain = bskyPost().key;
  assert.equal(plain.kind === "text" ? plain.variants : null, undefined);
  const withImages = bskyPost({ $type: "app.bsky.embed.images" }).key;
  assert.equal(withImages.kind === "text" ? withImages.variants : null, undefined);
  assert.equal(blueskyServerText({ text: "see https://a.example/x", embed: { $type: "app.bsky.embed.external", external: { uri: "https://a.example/x" } } }), null);
});

// Pilot 20261109c (mastodon/skastodon.com/117583231739831030, posted 22:42 UTC): Firecrawl's page showed
// "Nov 08, 2026, 05:42 PM" with no zone, and the agent, asked for the day "in UTC", answered null.
test("pilot 20261109c: a post's date accepts its calendar day in any real time zone, and nothing further", () => {
  assert.deepEqual(zoneDays("2026-11-08T22:42:00.000Z"), ["2026-11-08", "2026-11-09"]);
  assert.deepEqual(zoneDays("2026-11-09T00:44:00.000Z"), ["2026-11-08", "2026-11-09"]);
  // Offsets span 26 hours, so an instant from 10:00 to 12:00 UTC is on three days somewhere.
  assert.deepEqual(zoneDays("2026-11-09T11:00:00.000Z"), ["2026-11-08", "2026-11-09", "2026-11-10"]);
  assert.deepEqual(zoneDays("2026-11-09T12:30:00.000Z"), ["2026-11-09", "2026-11-10"]);
  assert.deepEqual(zoneDays("2026-11-09T09:00:00.000Z"), ["2026-11-08", "2026-11-09"]);
  const status = { url: "https://skastodon.com/@arcanasphere/117583231739831030", created_at: "2026-11-08T22:42:10.000Z", content: "<p>Welcome to the server, everyone</p>", reblog: null, sensitive: false, spoiler_text: "", emojis: [], account: { username: "arcanasphere", display_name: "Arcanasphere (Andrew Glyph)" } };
  const key = parseOracle("mastodon", "skastodon.com/117583231739831030", [JSON.stringify(status)]).find((f) => f.name === "posted");
  assert.ok(key?.kind === "date");
  assert.equal(key.value, "2026-11-08");
  const field = toExpected("mastodon", key);
  assert.deepEqual(field, { kind: "date", name: "posted", value: "2026-11-08", otherDays: ["2026-11-09"] });
  for (const got of ["2026-11-08", "2026-11-09", "Nov 9, 2026"]) assert.equal(gradeField(field, got).pass, true, got);
  for (const got of ["2026-11-07", "2026-11-10", null]) assert.equal(gradeField(field, got).pass, false, String(got));
  assert.deepEqual(wrongAnswers(field), [{ answer: "2026-11-10", rawShouldFail: true }]);
  assert.equal(gateField("mastodon", key).pass, true);
  // A calendar date (Steam's release day) has no instant and stays exact.
  const released = toExpected("steam", { kind: "date", name: "released", value: "2026-11-08" });
  assert.equal(gradeField(released, "2026-11-09").pass, false);
});
