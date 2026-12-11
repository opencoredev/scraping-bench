import { test } from "node:test";
import assert from "node:assert/strict";
import { buildAllowlist, checkUrl, normalizeForAllowlist } from "./allowlist.ts";

const allowlist = buildAllowlist({ pageUrl: "https://apps.apple.com/us/app/id123", redirectTargets: ["https://apps.apple.com/us/app/some-app/id123"] });

test("normalization ignores scheme, host case, default port, trailing slash and fragment only", () => {
  const same = ["https://apps.apple.com/us/app/id123", "http://APPS.apple.com/us/app/id123/", "https://apps.apple.com:443/us/app/id123#reviews"];
  for (const url of same) assert.equal(normalizeForAllowlist(url), "apps.apple.com/us/app/id123", url);
  assert.notEqual(normalizeForAllowlist("https://apps.apple.com/US/app/id123"), normalizeForAllowlist("https://apps.apple.com/us/app/id123"));
  assert.notEqual(normalizeForAllowlist("https://a.com/p?x=1"), normalizeForAllowlist("https://a.com/p?x=2"));
  assert.notEqual(normalizeForAllowlist("https://a.com:8443/p"), normalizeForAllowlist("https://a.com/p"));
  for (const bad of ["apps.apple.com/us/app/id123", "ftp://a.com/x", "https://user:pw@a.com/x", "not a url"]) assert.equal(normalizeForAllowlist(bad), null, bad);
});

test("the page URL and screening redirect targets pass, dispatching their preregistered spelling", () => {
  assert.deepEqual(checkUrl(allowlist, "http://apps.apple.com/us/app/id123/"), { kind: "allowed", requested: "http://apps.apple.com/us/app/id123/", dispatch: "https://apps.apple.com/us/app/id123" });
  assert.deepEqual(checkUrl(allowlist, "https://apps.apple.com/us/app/some-app/id123"), { kind: "allowed", requested: "https://apps.apple.com/us/app/some-app/id123", dispatch: "https://apps.apple.com/us/app/some-app/id123" });
});

test("the official key API, other pages and non-URLs are rejected", () => {
  for (const url of ["https://itunes.apple.com/lookup?id=123&country=us", "https://apps.apple.com/us/app/id124", "https://apps.apple.com/us/app/id123?see-all=reviews", "https://evil.example/apps.apple.com/us/app/id123"])
    assert.deepEqual(checkUrl(allowlist, url), { kind: "rejected", requested: url, reason: "not-allowlisted" }, url);
  assert.deepEqual(checkUrl(allowlist, "javascript:alert(1)"), { kind: "rejected", requested: "javascript:alert(1)", reason: "not-a-url" });
});

test("a preregistered URL that isn't absolute http(s) is a build error", () => {
  assert.throws(() => buildAllowlist({ pageUrl: "/relative", redirectTargets: [] }));
  assert.equal(buildAllowlist({ pageUrl: "https://a.com/x", redirectTargets: ["https://A.com/x/", "https://a.com/y", "https://a.com/y"] }).entries.length, 2);
});
