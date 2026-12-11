import { test } from "node:test";
import assert from "node:assert/strict";
import { checkAdmitted, checkOperators } from "./evidence.ts";

const row = (label: string, noJs: (string | null)[], challenge: "none" | "challenge" = "none", operator = "crates", js: (string | null)[] = ["v0", "v1", "v2"]) => ({
  source: "crates", id: "serde", operator,
  outcome: {
    kind: "screened",
    plain: { status: 200, challenge: { kind: challenge } },
    noJs: "ok 200 40 elements",
    observations: ["a", "b", "c"].map((field, i) => ({ field, js: js[i] ?? null, noJs: noJs[i] ?? null })),
    result: { kind: "admitted", label, fields: [{ name: "a" }, { name: "b" }, { name: "c" }] },
  },
});

test("an admitted label must follow from its saved observations", () => {
  assert.doesNotThrow(() => checkAdmitted(row("static", ["x", "y", "z"])));
  assert.doesNotThrow(() => checkAdmitted(row("js", ["x", null, "z"])));
  assert.doesNotThrow(() => checkAdmitted(row("protected", [null, null, null], "challenge")));
  assert.throws(() => checkAdmitted(row("static", ["x", null, "z"])), /evidence says js/);
  assert.throws(() => checkAdmitted(row("js", ["x", "y", "z"])), /evidence says static/);
  assert.throws(() => checkAdmitted(row("js", [null, null, null], "challenge")), /evidence says protected/);
});

test("admitted rows need an operator and a JS match for every chosen field", () => {
  assert.throws(() => checkAdmitted(row("static", ["x", "y", "z"], "none", "")));
  assert.throws(() => checkAdmitted(row("js", ["x", null, "z"], "none", "crates", ["v0", null, "v2"])), /no JS-render match/);
});

test("a static or js label needs a working no-JS probe", () => {
  const failed = row("js", ["x", null, "z"]);
  assert.throws(() => checkAdmitted({ ...failed, outcome: { ...failed.outcome, noJs: "http:503" } }), /no-JS probe/);
});

test("Shopify stores and Mastodon servers each count once", () => {
  const r = (operator: string) => ({ source: "mastodon", operator, outcome: { kind: "screened" } });
  const perTask = new Set(["mastodon", "shopify"]);
  assert.doesNotThrow(() => checkOperators([r("a.social"), r("b.social")], perTask));
  assert.throws(() => checkOperators([r("a.social"), r("a.social")], perTask), /appears twice/);
  assert.throws(() => checkOperators([r("")], perTask), /no operator/);
  assert.doesNotThrow(() => checkOperators([{ source: "mastodon", operator: "", outcome: { kind: "no-key" } }], perTask));
});
