import { test } from "node:test";
import assert from "node:assert/strict";
import { dateForms, detectChallenge, hasIdentifier, isPresent, isShownAsElement, screen, type KeyField } from "./match.ts";

test("identifiers match exactly, bounded, and never inside a longer version or tag", () => {
  assert.equal(hasIdentifier("Version 1.2.3 released", "1.2.3"), true);
  assert.equal(hasIdentifier("Latest is 1.2.3.", "1.2.3"), true);
  assert.equal(hasIdentifier("Version 1.2.30", "1.2.3"), false);
  assert.equal(hasIdentifier("v1.2.3-beta", "1.2.3"), false);
  assert.equal(hasIdentifier("release-2026-11", "release-2026.11"), false);
  assert.equal(hasIdentifier("tag release_2026.11", "release-2026.11"), false);
});

test("identifier variants are the only extra forms accepted", () => {
  const tag: KeyField = { kind: "identifier", name: "tag", value: "v0.13.7", variants: ["0.13.7"] };
  assert.equal(isPresent(tag, "Latest 0.13.7"), true);
  assert.equal(isPresent(tag, "Latest 0.13.70"), false);
});

test("dates match common display forms and not a different day", () => {
  const field: KeyField = { kind: "date", name: "released", value: "2004-11-16" };
  assert.equal(isPresent(field, "Release date: Nov 16, 2004"), true);
  assert.equal(isPresent(field, "16 Nov, 2004"), true);
  assert.equal(isPresent(field, "November 16, 2004"), true);
  assert.equal(isPresent(field, "Nov 1, 2004 and Nov 6, 2004"), false);
  assert.equal(isPresent(field, "Nov 160, 2004"), false);
  assert.deepEqual(dateForms("not-a-date"), []);
});

test("text matches whole words only, ignoring case and whitespace", () => {
  const field: KeyField = { kind: "text", name: "vendor", value: "Allbirds" };
  assert.equal(isPresent(field, "by  ALLBIRDS\n"), true);
  assert.equal(isPresent(field, "Allbirdsy"), false);
});

test("challenge markers are found at any status, including 200", () => {
  const h = new Headers();
  assert.deepEqual(detectChallenge({ status: 200, headers: h, body: "<title>Just a moment...</title>" }), { kind: "challenge", marker: "cloudflare-just-a-moment" });
  assert.deepEqual(detectChallenge({ status: 403, headers: new Headers({ "cf-mitigated": "challenge" }), body: "" }), { kind: "challenge", marker: "cf-mitigated" });
  assert.deepEqual(detectChallenge({ status: 200, headers: h, body: "<h1>Hello</h1>" }), { kind: "none" });
});

test("element presence needs a visible element whose whole text is the value", () => {
  const version: KeyField = { kind: "identifier", name: "version", value: "1.0.229" };
  assert.equal(isShownAsElement(version, ["serde", "1.0.229"]), true);
  assert.equal(isShownAsElement(version, ["Install serde 1.0.229 with cargo add"]), false);
  assert.equal(isShownAsElement(version, ["1.0.2290"]), false);
  const released: KeyField = { kind: "date", name: "released", value: "2004-11-16" };
  assert.equal(isShownAsElement(released, ["Nov 16, 2004"]), true);
  assert.equal(isShownAsElement(released, ["Released Nov 16, 2004"]), false);
  const genres: KeyField = { kind: "text-set", name: "genres", items: ["Action", "Indie"] };
  assert.equal(isShownAsElement(genres, ["action", "Indie", "RPG"]), true);
  assert.equal(isShownAsElement(genres, ["Action, Indie"]), false);
});

const fields: KeyField[] = [
  { kind: "text", name: "title", value: "Tree Runner" },
  { kind: "identifier", name: "version", value: "1.0.229" },
  { kind: "text", name: "vendor", value: "Allbirds" },
  { kind: "text", name: "missing", value: "Nowhere" },
];
const all = ["Tree Runner", "1.0.229", "Allbirds"];

test("screen labels static, js and protected from the probes", () => {
  const s = screen({ fields, plain: { kind: "none" }, rendered: { kind: "ok", elements: all }, noJs: { kind: "ok", elements: all, rawHtml: "" } });
  assert.equal(s.kind === "admitted" && s.label, "static");
  const j = screen({ fields, plain: { kind: "none" }, rendered: { kind: "ok", elements: all }, noJs: { kind: "ok", elements: ["Tree Runner", "Allbirds"], rawHtml: '<script>{"v":"1.0.229"}</script>' } });
  assert.equal(j.kind === "admitted" && j.label, "js");
  assert.deepEqual(j.kind === "admitted" && j.embeddedData, ["version"]);
  const p = screen({ fields, plain: { kind: "challenge", marker: "cf-mitigated" }, rendered: { kind: "ok", elements: all }, noJs: { kind: "unavailable" } });
  assert.equal(p.kind === "admitted" && p.label, "protected");
});

test("screen excludes unavailable renders, failed no-JS probes and pages with fewer than three visible fields", () => {
  assert.equal(screen({ fields, plain: { kind: "none" }, rendered: { kind: "unavailable" }, noJs: { kind: "unavailable" } }).kind, "excluded");
  const failedNoJs = screen({ fields, plain: { kind: "none" }, rendered: { kind: "ok", elements: all }, noJs: { kind: "unavailable" } });
  assert.equal(failedNoJs.kind === "excluded" && failedNoJs.reason, "no-js-probe-unavailable");
  const few = screen({ fields, plain: { kind: "none" }, rendered: { kind: "ok", elements: ["Tree Runner only", "Tree Runner"] }, noJs: { kind: "unavailable" } });
  assert.deepEqual(few, { kind: "excluded", reason: "fewer-than-3-visible", visible: ["title"] });
});
