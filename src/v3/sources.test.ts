// Display forms per source, checked with element texts observed on real pages on 2026-11-09 and near misses that must fail.
import { test } from "node:test";
import assert from "node:assert/strict";
import { isShownAsElement, type KeyField } from "./match.ts";
import { gradeField } from "../grade/index.ts";
import { toExpected } from "./grading.ts";
import {
  appStoreFields, blueskyFields, blueskyTimestamp, checkFinalUrl, cratesFields, gitHubFields, hnFields, huggingFaceFields,
  mastodonFields, mastodonTimestamp, npmFields, steamFields,
} from "./sources.ts";

const field = (fields: readonly KeyField[], name: string): KeyField => {
  const f = fields.find((x) => x.name === name);
  assert.ok(f, `no ${name} field`);
  return f;
};
const shown = (f: KeyField, ...elements: string[]) => isShownAsElement(f, elements);

test("crates.io: the version is shown as v<version>, never inside a longer version", () => {
  const fields = cratesFields({
    crate: { max_stable_version: "0.1.13", description: "Unmaintained, consider using web-time instead - A partial replacement for std::time::Instant that works on WASM to." },
    versions: [{ num: "0.1.13", license: "BSD-3-Clause" }],
  });
  const version = field(fields, "version");
  assert.equal(shown(version, "v0.1.13"), true);
  assert.equal(shown(version, "v0.1.130"), false);
  assert.equal(shown(version, "v0.1.1"), false);
  assert.equal(shown(version, "instant\nv0.1.13"), false);
  assert.equal(shown(version, 'instant = "0.1.13"'), false);
  assert.equal(shown(version, "pkg:cargo/instant@0.1.13"), false);
  assert.equal(shown(field(fields, "license"), "BSD-3-Clause"), true);
  assert.equal(shown(field(fields, "license"), "License:\nBSD-3-Clause"), false);
  const legacy = field(cratesFields({ crate: { max_stable_version: "1.0.6", description: null }, versions: [{ num: "1.0.6", license: "Unlicense/MIT" }] }), "license");
  assert.equal(shown(legacy, "Unlicense OR MIT"), true);
  assert.equal(shown(legacy, "Unlicense/MIT"), true);
  assert.equal(shown(legacy, "Unlicense AND MIT"), false);
  assert.equal(shown(legacy, "MIT OR Unlicense"), false);
  assert.equal(shown(legacy, "Dual-licensed under MIT or the UNLICENSE."), false);
  assert.equal(shown(field(fields, "description"), "Unmaintained, consider using web-time instead - A partial replacement for std::time::Instant that works on WASM to."), true);
  assert.equal(shown(field(fields, "description"), "instant\nv0.1.13\nUnmaintained, consider using web-time instead - A partial replacement for std::time::Instant that works on WASM to."), false);
});

test("App Store: version as `Version <v>`, minimum OS as `Requires iOS <v> or later.`, and no version date", () => {
  const fields = appStoreFields({ version: "26.42.3", sellerName: "Walmart", primaryGenreName: "Shopping", minimumOsVersion: "16.0" });
  assert.deepEqual(fields.map((f) => f.name), ["version", "seller", "genre", "minimum-os"]);
  const version = field(fields, "version");
  assert.equal(shown(version, "Version 26.42.3"), true);
  assert.equal(shown(version, "Version 26.42.30"), false);
  assert.equal(shown(version, "Version 26.42.3 beta"), false);
  assert.equal(shown(version, "Version 26.42.3\n2d ago"), false);
  assert.equal(shown(version, "version 26.42.3"), false);
  assert.equal(shown(field(fields, "seller"), "Walmart"), true);
  assert.equal(shown(field(fields, "seller"), "Seller\nWalmart"), false);
  assert.equal(shown(field(fields, "seller"), "MyWalmart"), false);
  assert.equal(shown(field(fields, "genre"), "Shopping"), true);
  assert.equal(shown(field(fields, "genre"), "#2\nShopping"), false);
  const os = field(fields, "minimum-os");
  assert.equal(shown(os, "Requires iOS 16.0 or later."), true);
  assert.equal(shown(os, "Requires iOS 16.0.1 or later."), false);
  assert.equal(shown(os, "Requires iPadOS 16.0 or later."), false);
  assert.equal(shown(os, "Compatibility\nRequires iOS 16.0 or later."), false);
});

test("npm: version, description and license are each their own element", () => {
  const fields = npmFields({ "dist-tags": { latest: "2.3.1" }, license: "MIT", description: "JavaScript image cropper." });
  assert.equal(shown(field(fields, "version"), "2.3.1"), true);
  assert.equal(shown(field(fields, "version"), "2.3.1 •"), false);
  assert.equal(shown(field(fields, "version"), "Version\n\n2.3.1"), false);
  assert.equal(shown(field(fields, "version"), "2.3.10"), false);
  assert.equal(shown(field(fields, "description"), "JavaScript image cropper."), true);
  assert.equal(shown(field(fields, "license"), "MIT"), true);
  assert.equal(shown(field(fields, "license"), "MIT-0"), false);
  assert.equal(npmFields({ "dist-tags": { latest: "1.0.0" }, license: { type: "MIT" } }).some((f) => f.name === "license"), false);
});

test("Steam: developer, publisher, `Nov 8, 2026` release date and each genre as its own link", () => {
  const fields = steamFields({ developers: ["Toydium"], publishers: ["Game & Co. Inc."], release_date: { date: "Nov 8, 2026" }, genres: [{ description: "Casual" }, { description: "Indie" }] });
  assert.equal(shown(field(fields, "developer"), "Toydium"), true);
  assert.equal(shown(field(fields, "developer"), "DEVELOPER:\nToydium"), false);
  assert.equal(shown(field(fields, "publisher"), "Game & Co. Inc."), true);
  assert.equal(shown(field(fields, "publisher"), "Game & Co."), false);
  const released = field(fields, "released");
  assert.equal(shown(released, "Nov 8, 2026"), true);
  assert.equal(shown(released, "Nov 18, 2026"), false);
  assert.equal(shown(released, "RELEASE DATE:\nNov 8, 2026"), false);
  assert.equal(shown(released, "Available: Nov 8, 2026"), false);
  assert.equal(shown(field(fields, "genres"), "Casual", "Indie", "Casual, Indie"), true);
  assert.equal(shown(field(fields, "genres"), "Casual Games", "Casual, Indie"), false);
});

test("Steam: an age check or a redirect to another store page is off the entity page", () => {
  const pageUrl = "https://store.steampowered.com/app/4459600/";
  assert.deepEqual(checkFinalUrl({ source: "steam", pageUrl, finalUrl: "https://store.steampowered.com/app/4459600/PICK_A_BOO/" }), { kind: "on-page" });
  assert.deepEqual(checkFinalUrl({ source: "steam", pageUrl, finalUrl: "https://store.steampowered.com/agecheck/app/4459600/" }), { kind: "off-page", reason: "age-gate" });
  assert.deepEqual(checkFinalUrl({ source: "steam", pageUrl, finalUrl: "https://store.steampowered.com/hardware/steamcontroller" }), { kind: "off-page", reason: "redirected" });
  assert.deepEqual(checkFinalUrl({ source: "steam", pageUrl, finalUrl: "https://store.steampowered.com/app/44596001/" }), { kind: "off-page", reason: "redirected" });
  assert.deepEqual(checkFinalUrl({ source: "appstore", pageUrl: "https://apps.apple.com/us/app/id338137227", finalUrl: "https://apps.apple.com/us/app/walmart-shopping-savings/id338137227" }), { kind: "on-page" });
});

test("GitHub: the release shown by a name that contains the tag, the license as `<SPDX> license`", () => {
  const named = gitHubFields({ tag_name: "2026.10.30", name: "Release 2026.10.30" }, { description: "x", language: "PowerShell", license: { spdx_id: "MIT" } });
  const release = field(named, "release");
  assert.equal(shown(release, "Release 2026.10.30"), true);
  assert.equal(shown(release, "2026.10.30"), true);
  assert.equal(shown(release, "v2026.10.30"), true);
  assert.equal(shown(release, "Release 2026.10.30\nLatest"), false);
  assert.equal(shown(release, "Release 2026.10.3"), false);
  assert.equal(shown(release, "Release 2026.10.300"), false);
  const prefixed = field(gitHubFields({ tag_name: "v0.19.1", name: "restic 0.19.1" }, { description: null, language: null, license: null }), "release");
  assert.equal(shown(prefixed, "restic 0.19.1"), true);
  assert.equal(shown(prefixed, "v0.19.1"), true);
  assert.equal(shown(prefixed, "restic 0.19.10"), false);
  // A name that does not contain the tag is not a form of it.
  const unrelated = field(gitHubFields({ tag_name: "v2.0.0", name: "Spring update" }, { description: null, language: null, license: null }), "release");
  assert.equal(shown(unrelated, "Spring update"), false);
  const bsd = field(gitHubFields({ tag_name: "v1", name: null }, { description: null, language: null, license: { spdx_id: "BSD-2-Clause" } }), "license");
  assert.equal(shown(bsd, "BSD-2-Clause license"), true);
  assert.equal(shown(bsd, "BSD-3-Clause license"), false);
  assert.equal(shown(bsd, "BSD-2-Clause license\nCode of conduct"), false);
  assert.equal(shown(field(named, "license"), "MIT license"), true);
  assert.equal(gitHubFields({ tag_name: "v1", name: null }, { description: null, language: null, license: { spdx_id: "NOASSERTION" } }).some((f) => f.name === "license"), false);
  assert.equal(shown(field(named, "language"), "PowerShell"), true);
  assert.equal(shown(field(named, "language"), "PowerShell\n99.8%"), false);
});

test("Hacker News: the site as the bare host or as host plus first path segment", () => {
  const gh = hnFields({ id: 1, type: "story", title: "GitHub Down Again?", by: "ridowk", url: "https://github.com/torvalds/linux/issues/1" });
  assert.equal(shown(field(gh, "site"), "github.com/torvalds"), true);
  assert.equal(shown(field(gh, "site"), "github.com"), true);
  assert.equal(shown(field(gh, "site"), "(github.com/torvalds)"), false);
  assert.equal(shown(field(gh, "site"), "github.com/torvalds/linux"), false);
  assert.equal(shown(field(gh, "site"), "github.com/torvald"), false);
  const ars = hnFields({ id: 2, type: "story", title: "t", by: "throw0101d", url: "https://www.arstechnica.com/" });
  assert.equal(shown(field(ars, "site"), "arstechnica.com"), true);
  assert.equal(shown(field(ars, "author"), "throw0101d"), true);
  assert.equal(shown(field(ars, "author"), "throw0101d 1 day ago | prev | next [–]"), false);
});

test("Mastodon: `@user` and `@user@server`, the detailed timestamp, and plain posts only", () => {
  assert.equal(mastodonTimestamp("2026-11-09T12:14:33.000Z"), "Nov 09, 2026, 12:14 PM");
  assert.equal(mastodonTimestamp("2026-11-09T13:19:59.000Z"), "Nov 09, 2026, 01:19 PM");
  assert.equal(mastodonTimestamp("2026-11-09T00:05:00.000Z"), "Nov 09, 2026, 12:05 AM");
  const status = {
    url: "https://23.illuminati.org/@flexorlabs/117585947054808175", created_at: "2026-11-09T10:12:41.000Z", reblog: null,
    sensitive: false, spoiler_text: "", emojis: [],
    content: "<p>Feet feel dead after hours of sitting? Kick your shoes off,</p><p>then scrunch them, ten times.</p>",
    account: { username: "flexorlabs", display_name: "Flexor Labs" },
  };
  const fields = mastodonFields(status, "23.illuminati.org");
  const username = field(fields, "username");
  assert.equal(shown(username, "@flexorlabs@23.illuminati.org"), true);
  assert.equal(shown(username, "@flexorlabs"), true);
  assert.equal(shown(username, "@flexorlabs@23.illuminati.org.evil"), false);
  assert.equal(shown(username, "Flexor Labs\n@flexorlabs@23.illuminati.org"), false);
  // Paragraphs become separate lines in the element's text; the whole status text still has to match.
  assert.equal(shown(field(fields, "post"), "Feet feel dead after hours of sitting? Kick your shoes off,\n\nthen scrunch them, ten times."), true);
  assert.equal(shown(field(fields, "post"), "Feet feel dead after hours of sitting? Kick your shoes off,"), false);
  const posted = field(fields, "posted");
  assert.equal(shown(posted, "Nov 09, 2026, 10:12 AM"), true);
  assert.equal(shown(posted, "Nov 09, 2026, 10:13 AM"), false);
  assert.equal(shown(posted, "Nov 09, 2026, 10:12 AM\n·"), false);
  assert.equal(shown(field(fields, "display-name"), "Flexor Labs"), true);
  // Links, hashtags and emoji shortcodes are rewritten by the client, so those values are not keyed.
  const linked = mastodonFields({ ...status, content: '<p>Video <a href="https://www.youtube.com/x"><span class="invisible">https://www.</span>youtube.com/x</a> <a href="/tags/music">#music</a></p>' }, "gardenstate.social");
  assert.equal(linked.some((f) => f.name === "post"), false);
  const emoji = mastodonFields({ ...status, emojis: [{ shortcode: "blobcat" }], account: { username: "a", display_name: "Ann :blobcat:" } }, "x.social");
  assert.deepEqual(emoji.map((f) => f.name), ["username", "posted"]);
});

test("Bluesky: `@handle` and the expanded-post timestamp", () => {
  assert.equal(blueskyTimestamp("2026-11-09T10:18:05.757Z"), "10:18 AM · Nov 9, 2026");
  assert.equal(blueskyTimestamp("2026-10-22T14:41:32.828Z"), "2:41 PM · Oct 22, 2026");
  const fields = blueskyFields({
    uri: "at://did:plc:quna2f4yibcqbobigh3cdodu/app.bsky.feed.post/3mzuc5aotis2a", indexedAt: "2026-11-09T06:25:28.672Z",
    author: { handle: "scinews.bsky.social", displayName: "Science News" },
    record: { text: "From genetic causality to cardiovascular benefit: Translational lessons from Lp(a)HORIZON\n\ndoi.org/10.59717/j.x...", createdAt: "2026-11-09T06:25:15.663Z" },
  });
  const handle = field(fields, "handle");
  assert.equal(shown(handle, "@scinews.bsky.social"), true);
  assert.equal(shown(handle, "@scinews.bsky.social.evil"), false);
  assert.equal(shown(handle, "Science News\n@scinews.bsky.social"), false);
  const posted = field(fields, "posted");
  // The page's own text uses a narrow no-break space before AM/PM.
  assert.equal(shown(posted, "6:25\u202fAM · Nov 9, 2026"), true);
  assert.equal(shown(posted, "6:25 AM · Nov 9, 2026"), true);
  assert.equal(shown(posted, "6:26 AM · Nov 9, 2026"), false);
  assert.equal(shown(posted, "6:25 AM · Nov 9, 2026\nEverybody can reply"), false);
  assert.equal(shown(field(fields, "post"), "From genetic causality to cardiovascular benefit: Translational lessons from Lp(a)HORIZON\n\ndoi.org/10.59717/j.x..."), true);
  assert.equal(shown(field(fields, "post"), "From genetic causality to cardiovascular benefit: Translational lessons from Lp(a)HORIZON\n\ndoi.org/10.59717/j.x...\nTranslate"), false);
  // A timestamp on another UTC day than the key is not a form of it.
  const late = blueskyFields({ uri: "at://x/app.bsky.feed.post/y", indexedAt: "2026-11-10T00:01:00.000Z", author: { handle: "a.bsky.social" }, record: { text: "hello there everyone, twenty+", createdAt: "2026-11-09T23:59:00.000Z" } });
  assert.equal(shown(field(late, "posted"), "12:01 AM · Nov 10, 2026"), false);
  assert.equal(shown(field(late, "posted"), "11:59 PM · Nov 9, 2026"), true);
});

test("Hugging Face: the task by its /api/tasks label, and a license of `other` by its name", () => {
  // Labels as served by https://huggingface.co/api/tasks on 2026-11-09.
  const labels = new Map([
    ["fill-mask", "Fill-Mask"], ["sentence-similarity", "Sentence Similarity"],
    ["zero-shot-image-classification", "Zero-Shot Image Classification"], ["image-text-to-video", "Image-Text-to-Video"],
  ]);
  const hf = (m: Parameters<typeof huggingFaceFields>[0]) => huggingFaceFields(m, labels);
  const bert = hf({ pipeline_tag: "fill-mask", library_name: "transformers", cardData: { license: "apache-2.0" } });
  assert.equal(shown(field(bert, "task"), "Fill-Mask"), true);
  assert.equal(shown(field(bert, "task"), "Fill-Mask\nExamples"), false);
  assert.equal(shown(field(bert, "task"), "'fill-mask'"), false);
  assert.equal(shown(field(hf({ pipeline_tag: "sentence-similarity" }), "task"), "Sentence Similarity"), true);
  assert.equal(shown(field(hf({ pipeline_tag: "zero-shot-image-classification" }), "task"), "Zero-Shot Image Classification"), true);
  assert.equal(shown(field(hf({ pipeline_tag: "zero-shot-image-classification" }), "task"), "Zero-Shot Image Classification\nTransformers"), false);
  assert.equal(shown(field(hf({ pipeline_tag: "image-text-to-video" }), "task"), "Image-Text-to-Video"), true);
  assert.equal(shown(field(hf({ pipeline_tag: "image-text-to-video" }), "task"), "Image-Text-to-Text"), false);
  // A tag with no label has no display form beyond its spaced value.
  assert.equal(shown(field(huggingFaceFields({ pipeline_tag: "new-task" }, new Map()), "task"), "New-Task"), false);
  assert.equal(shown(field(bert, "library"), "Transformers"), true);
  assert.equal(shown(field(bert, "library"), "Transformers.js"), false);
  assert.equal(shown(field(bert, "license"), "apache-2.0"), true);
  assert.equal(shown(field(bert, "license"), "License:\napache-2.0"), false);
  const other = hf({ pipeline_tag: "image-text-to-video", cardData: { license: "other", license_name: "minimax-h3-community-license-agreement" } });
  assert.equal(shown(field(other, "license"), "minimax-h3-community-license-agreement"), true);
  assert.equal(shown(field(other, "license"), "other"), false);
});

test("Bluesky: delayed indexing never widens the accepted publication dates", () => {
  // Created April 8, indexed November 9: only days around the creation instant may pass.
  const fields = blueskyFields({ uri: "at://x/app.bsky.feed.post/y", indexedAt: "2026-11-09T12:00:00.000Z", author: { handle: "a.bsky.social" }, record: { text: "hello there everyone, twenty+", createdAt: "2026-04-08T12:00:00.000Z" } });
  const posted = fields.find((f) => f.name === "posted");
  assert.ok(posted);
  const expected = toExpected("bluesky", posted);
  assert.equal(gradeField(expected, "2026-04-08").pass, true);
  for (const wrong of ["2026-11-09", "2026-11-10", "2026-11-08"]) assert.equal(gradeField(expected, wrong).pass, false, wrong);
});
