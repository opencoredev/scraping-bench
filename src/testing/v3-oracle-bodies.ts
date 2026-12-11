// One valid response body per oracle request, shaped like each official API, for v3 tests.
import type { PoolSource } from "../v3/pool.ts";

/** One valid response body per request, shaped like each official API. */
export const ORACLE_BODIES: Readonly<Record<PoolSource, { readonly id: string; readonly bodies: readonly unknown[]; readonly names: readonly string[] }>> = {
  shopify: { id: "store.example/floor-stand", bodies: [{ product: { title: "Floor Stand", vendor: "Nanit", options: [{ name: "Color" }], variants: [{ sku: "FS-1" }] } }], names: ["title", "vendor", "options", "sku"] },
  appstore: { id: "123", bodies: [{ results: [{ version: "5.2.1", sellerName: "Acme Inc.", primaryGenreName: "Games", minimumOsVersion: "16.0" }] }], names: ["version", "seller", "genre", "minimum-os"] },
  npm: { id: "@scope/pkg", bodies: [{ "dist-tags": { latest: "1.2.3" }, license: "MIT", description: "A package" }], names: ["version", "description", "license"] },
  steam: { id: "4863540", bodies: [{ "4863540": { success: true, data: { developers: ["Dev Co"], publishers: ["Pub Co"], release_date: { date: "Nov 16, 2004" }, genres: [{ description: "Action" }] } } }], names: ["developer", "publisher", "released", "genres"] },
  github: { id: "owner/repo", bodies: [{ tag_name: "v1.2.3", name: "Release 1.2.3" }, { description: "A repo", language: "Rust", license: { spdx_id: "MIT" } }], names: ["release", "license", "language", "description"] },
  hn: { id: "50416263", bodies: [{ id: 50416263, title: "A story", by: "pg", url: "https://www.example.org/a/b", type: "story" }], names: ["title", "author", "site"] },
  crates: { id: "serde", bodies: [{ crate: { max_stable_version: "1.0.229", description: "A crate" }, versions: [{ num: "1.0.229", license: "MIT OR Apache-2.0" }] }], names: ["version", "description", "license"] },
  mastodon: { id: "mstdn.example/117586866871946367", bodies: [{ url: "https://mstdn.example/@redoctor/117586866871946367", created_at: "2026-11-09T09:22:00.000Z", content: "<p>Hello from a test post on a server</p>", reblog: null, sensitive: false, spoiler_text: "", emojis: [], account: { username: "redoctor", display_name: "Red Doctor" } }], names: ["display-name", "username", "post", "posted"] },
  bluesky: { id: "did:plc:abc/3mztslhuahc2o", bodies: [{ posts: [{ uri: "at://did:plc:abc/app.bsky.feed.post/3mztslhuahc2o", indexedAt: "2026-11-09T10:18:00.000Z", author: { handle: "name.bsky.social", displayName: "Name" }, record: { text: "A post of more than twenty characters", createdAt: "2026-11-09T10:18:00.000Z" } }] }], names: ["display-name", "handle", "post", "posted"] },
  huggingface: { id: "FacebookAI/xlm-roberta-base", bodies: [{ pipeline_tag: "fill-mask", library_name: "transformers", cardData: { license: "mit" } }, { "fill-mask": { label: "Fill-Mask" } }], names: ["task", "library", "license"] },
};
