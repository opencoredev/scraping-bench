// v3 candidate discovery and answer keys. Each source walks a fixed public list in a fixed order;
// keys come from the official API for the same entity. No candidate is added by hand.
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { z } from "zod";
import { decodeHTML } from "entities";
import { hasIdentifier, type KeyField } from "./match.ts";

export const API_UA = "web-bench research leodoesdev@gmail.com";
export const BROWSER_UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36";

export type SourceId =
  | "shopify" | "appstore" | "stackexchange" | "npm" | "steam" | "github" | "hn" | "crates" | "mastodon" | "bluesky" | "huggingface";

export type Candidate = {
  readonly source: SourceId;
  /** Organisation that runs the site: the bootstrap cluster. */
  readonly operator: string;
  /** Rendering and protection stack: the platform-sensitivity cluster. */
  readonly stack: string;
  readonly id: string;
  readonly pageUrl: string;
  readonly fields: readonly KeyField[];
  readonly keyEvidence: readonly { readonly url: string; readonly sha256: string; readonly at: string }[];
};

export type Frame = { readonly url: string; readonly sha256: string; readonly at: string; readonly entries: number };

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
export const seededOrder = <T>(seed: string, items: readonly T[], id: (t: T) => string): T[] =>
  [...items].sort((a, b) => (sha(seed + id(a)) < sha(seed + id(b)) ? -1 : 1));

const lastByHost = new Map<string, number>();
const pendingByHost = new Map<string, Promise<void>>();
const minGapByHost = new Map<string, number>();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Raises a host's minimum request gap, for example to its robots.txt `Crawl-delay`. Never lowers it. */
export function raiseHostGap(host: string, gapMs: number): void {
  minGapByHost.set(host, Math.max(minGapByHost.get(host) ?? 0, gapMs));
}

/** Waits until this host's last request is at least `gapMs` (or the host's raised minimum) old, then claims the slot. */
export async function waitTurn(host: string, gapMs = 1100) {
  const gap = Math.max(gapMs, minGapByHost.get(host) ?? 0);
  for (;;) {
    const wait = (lastByHost.get(host) ?? 0) + gap - Date.now();
    if (wait <= 0) break;
    await sleep(wait);
  }
  lastByHost.set(host, Date.now());
}

/** One request at a time per host, at least `gapMs` apart. */
export async function politeFetch(url: string, init: { readonly ua?: string; readonly gapMs?: number; readonly accept?: string; readonly timeoutMs?: number; readonly redirect?: "follow" | "manual" } = {}) {
  const host = new URL(url).host;
  const previous = pendingByHost.get(host) ?? Promise.resolve();
  const request = previous.then(async () => {
    await waitTurn(host, init.gapMs ?? 1100);
    const res = await fetch(url, {
      headers: { "user-agent": init.ua ?? API_UA, accept: init.accept ?? "application/json" },
      redirect: init.redirect ?? "follow",
      signal: AbortSignal.timeout(init.timeoutMs ?? 20_000),
    });
    const body = await res.text();
    return { status: res.status, headers: res.headers, body, finalUrl: res.url, at: new Date().toISOString() };
  });
  // A failed request must release its successor without swallowing the caller's error.
  const tail = request.then(() => {}, () => {});
  pendingByHost.set(host, tail);
  try {
    return await request;
  } finally {
    if (pendingByHost.get(host) === tail) pendingByHost.delete(host);
  }
}

type Evidence = { url: string; sha256: string; at: string };

async function getJson<T>(url: string, schema: z.ZodType<T>, evidence: Evidence[], opts: { ua?: string; gapMs?: number } = {}): Promise<T> {
  const r = await politeFetch(url, opts);
  if (r.status !== 200) throw new Error(`HTTP ${r.status} from ${url}`);
  evidence.push({ url, sha256: sha(r.body), at: r.at });
  return schema.parse(JSON.parse(r.body));
}

/** ISO day in UTC. Display strings such as Steam's "Nov 16, 2004" are read as UTC, not server local time. */
export const isoDay = (value: string) => {
  if (/^\d{4}-\d{2}-\d{2}/.test(value)) {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
  }
  const d = new Date(`${value} UTC`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
};
const htmlToText = (html: string) => decodeHTML(html.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();

/** Display forms are built from the trimmed key value, so a form can never disagree with the value it shows. */
type FormsOf = (value: string) => readonly string[];
const withForms = (forms: readonly string[]) => (forms.length > 0 ? { forms } : {});
const text = (name: string, value: string | null | undefined, forms?: FormsOf, variants?: FormsOf): KeyField[] => {
  const v = value?.trim();
  if (!v) return [];
  const vs = (variants?.(v) ?? []).filter((x) => x !== v);
  return [{ kind: "text", name, value: v, ...(vs.length > 0 ? { variants: vs } : {}), ...withForms(forms?.(v) ?? []) }];
};
const ident = (name: string, value: string | null | undefined, opts: { readonly variants?: FormsOf; readonly forms?: FormsOf } = {}): KeyField[] => {
  const v = value?.trim();
  if (!v) return [];
  const variants = opts.variants?.(v) ?? [];
  return [{ kind: "identifier", name, value: v, ...(variants.length > 0 ? { variants } : {}), ...withForms(opts.forms?.(v) ?? []) }];
};
/**
 * `forms` are complete timestamp strings for the same UTC day; a form on another day is dropped. `instants` are the
 * timestamps of an event a page shows in the viewer's time zone (a post's publication), so the grader also accepts
 * their calendar day in any real zone; a calendar date such as a release day has none.
 */
const date = (name: string, value: string | null | undefined, forms: readonly (readonly [day: string | null, form: string | null])[] = [], instants: readonly (string | null | undefined)[] = []): KeyField[] => {
  const d = value ? isoDay(value) : null;
  if (!d) return [];
  const sameDay = forms.flatMap(([day, form]) => (day === d && form ? [form] : []));
  const stamps = instants.flatMap((t) => (t && !Number.isNaN(Date.parse(t)) ? [t] : []));
  return [{ kind: "date", name, value: d, ...(stamps.length > 0 ? { instants: stamps } : {}), ...withForms(sameDay) }];
};
const textSet = (name: string, items: readonly string[]): KeyField[] => {
  const [first, ...rest] = items.map((s) => s.trim()).filter(Boolean);
  return first ? [{ kind: "text-set", name, items: [first, ...rest] }] : [];
};

const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;
const pad2 = (n: number) => String(n).padStart(2, "0");
const clock = (d: Date, padHour: boolean) => {
  const h = d.getUTCHours();
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${padHour ? pad2(h12) : h12}:${pad2(d.getUTCMinutes())} ${h < 12 ? "AM" : "PM"}`;
};
const utc = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
};
/** Mastodon's detailed-status timestamp in an en-US, UTC browser: `Nov 09, 2026, 12:14 PM`. */
export function mastodonTimestamp(iso: string): string | null {
  const d = utc(iso);
  return d ? `${MONTHS_SHORT[d.getUTCMonth()]} ${pad2(d.getUTCDate())}, ${d.getUTCFullYear()}, ${clock(d, true)}` : null;
}
/** Bluesky's expanded-post timestamp in an en-US, UTC browser: `10:18 AM · Nov 9, 2026`. */
export function blueskyTimestamp(iso: string): string | null {
  const d = utc(iso);
  return d ? `${clock(d, false)} · ${MONTHS_SHORT[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}` : null;
}

export type PageCheck = { readonly kind: "on-page" } | { readonly kind: "off-page"; readonly reason: "age-gate" | "redirected" };

/**
 * Whether a final URL is still the candidate's own page. Steam sends mature apps to an age check, which is excluded,
 * never bypassed, and sends some app ids (hardware, bundles) to other store pages. Other sources may redirect freely.
 */
export function checkFinalUrl(input: { readonly source: SourceId; readonly pageUrl: string; readonly finalUrl: string }): PageCheck {
  if (input.source !== "steam") return { kind: "on-page" };
  const id = /^\/app\/(\d+)/.exec(new URL(input.pageUrl).pathname)?.[1];
  const path = new URL(input.finalUrl).pathname;
  if (path.startsWith("/agecheck/")) return { kind: "off-page", reason: "age-gate" };
  return id && (path === `/app/${id}` || path.startsWith(`/app/${id}/`)) ? { kind: "on-page" } : { kind: "off-page", reason: "redirected" };
}

const execFileP = promisify(execFile);

export type Discovery = {
  readonly frame: Frame;
  /** Candidates in frame order; `resolve` fetches the key for one. */
  readonly ordered: readonly { readonly id: string; readonly resolve: () => Promise<Candidate | null> }[];
};

async function frameOf(url: string, opts: { ua?: string } = {}): Promise<{ body: string; frame: Omit<Frame, "entries"> }> {
  let r = await politeFetch(url, { ...opts, timeoutMs: 60_000 });
  // Up to three spaced retries for a transient gateway error; list APIs are free and not under test.
  for (const waitMs of [5_000, 30_000, 120_000]) {
    if (r.status < 500) break;
    await sleep(waitMs);
    r = await politeFetch(url, { ...opts, timeoutMs: 60_000 });
  }
  if (r.status !== 200) throw new Error(`frame ${url}: HTTP ${r.status}`);
  return { body: r.body, frame: { url, sha256: sha(r.body), at: r.at } };
}

// --- Shopify: Tranco rank order, a domain is a store if /products.json returns Shopify product JSON.
const shopifyProducts = z.object({ products: z.array(z.object({ handle: z.string(), variants: z.array(z.unknown()) })) });
export const shopifyProduct = z.object({
  product: z.object({
    title: z.string(),
    vendor: z.string(),
    options: z.array(z.object({ name: z.string() })),
    variants: z.array(z.object({ sku: z.string().nullable().optional() })),
  }),
});
/** Title, vendor, option names (Shopify's placeholder `Title` option is not one) and the first variant's SKU. */
export const shopifyFields = (p: z.infer<typeof shopifyProduct>): KeyField[] => {
  const options = p.product.options.map((o) => o.name).filter((n) => n !== "Title");
  return [...text("title", p.product.title), ...text("vendor", p.product.vendor), ...textSet("options", options), ...ident("sku", p.product.variants[0]?.sku)];
};
/** A store's operator: the host its `/products.json` finally answered from, without `www.`. */
export const storeHost = (finalUrl: string) => new URL(finalUrl).hostname.toLowerCase().replace(/^www\./, "");

export type ShopifyProbe = {
  readonly probed: number;
  /** Probe outcomes by kind (`store`, `http-404`, `not-json`, `not-shopify-json`, `error-TimeoutError`, ...). */
  readonly outcomes: Readonly<Record<string, number>>;
  /** Stores found, in Tranco rank order, with the host that answered. */
  readonly stores: readonly { readonly rank: number; readonly domain: string; readonly host: string }[];
};

export async function discoverShopify(seed: string, opts: { want: number; maxDomains: number; trancoId: string }): Promise<Discovery & { probed: number; probe: ShopifyProbe }> {
  const listUrl = `https://tranco-list.eu/download/${opts.trancoId}/${opts.maxDomains}`;
  const { body, frame } = await frameOf(listUrl);
  const domains = body.split("\n").map((l) => l.trim().split(",")[1]).filter((d): d is string => Boolean(d));
  const hosts = new Map<string, string>();
  const outcomes: Record<string, number> = {};
  const tally = (kind: string) => {
    outcomes[kind] = (outcomes[kind] ?? 0) + 1;
  };
  let probed = 0;
  const queue = [...domains];
  const worker = async () => {
    for (;;) {
      if (hosts.size >= opts.want) return;
      const domain = queue.shift();
      if (!domain) return;
      probed++;
      try {
        const r = await politeFetch(`https://${domain}/products.json?limit=1`, { ua: BROWSER_UA, timeoutMs: 10_000 });
        if (r.status !== 200) {
          tally(`http-${r.status}`);
          continue;
        }
        let json: unknown;
        try {
          json = JSON.parse(r.body);
        } catch {
          tally("not-json");
          continue;
        }
        if (!shopifyProducts.safeParse(json).success) {
          tally("not-shopify-json");
          continue;
        }
        tally("store");
        hosts.set(domain, storeHost(r.finalUrl));
      } catch (e) {
        tally(`error-${e instanceof Error ? e.name : "unknown"}`);
      }
    }
  };
  await Promise.all(Array.from({ length: 8 }, worker));
  // Keep rank order among the stores found, independent of worker timing.
  const found = domains.flatMap((domain, i) => {
    const host = hosts.get(domain);
    return host ? [{ rank: i + 1, domain, host }] : [];
  }).slice(0, opts.want);
  return {
    probed,
    probe: { probed, outcomes, stores: found },
    frame: { ...frame, entries: domains.length },
    ordered: found.map(({ domain, host }) => ({
      id: domain,
      resolve: async () => {
        const evidence: Evidence[] = [];
        const list = await getJson(`https://${domain}/products.json?limit=250`, shopifyProducts, evidence, { ua: BROWSER_UA });
        const [pick] = seededOrder(seed, list.products, (p) => p.handle);
        if (!pick) return null;
        const p = await getJson(`https://${domain}/products/${pick.handle}.json`, shopifyProduct, evidence, { ua: BROWSER_UA });
        return {
          source: "shopify",
          operator: host,
          stack: "shopify",
          id: `${domain}/${pick.handle}`,
          pageUrl: `https://${domain}/products/${pick.handle}`,
          fields: shopifyFields(p),
          keyEvidence: evidence,
        };
      },
    })),
  };
}

// --- App Store: Apple's US top-free RSS, keyed by the iTunes lookup API.
const appRss = z.object({ feed: z.object({ results: z.array(z.object({ id: z.string() })) }) });
export const lookup = z.object({
  results: z.array(z.object({ version: z.string(), sellerName: z.string(), primaryGenreName: z.string(), minimumOsVersion: z.string().optional() })),
});
/**
 * The page shows the version as `Version 26.42.3` and the minimum OS as `Requires iOS 16.0 or later.`. The current
 * version's date is not keyed: the page shows it relative to now (`2d ago`), never as a date.
 */
export const appStoreFields = (app: z.infer<typeof lookup>["results"][number]): KeyField[] => [
  ...ident("version", app.version, { forms: (v) => [`Version ${v}`] }),
  ...text("seller", app.sellerName),
  ...text("genre", app.primaryGenreName),
  ...ident("minimum-os", app.minimumOsVersion, { forms: (v) => [`Requires iOS ${v} or later.`] }),
];
export async function discoverAppStore(seed: string): Promise<Discovery> {
  const feeds = ["top-free", "top-paid"].map((f) => `https://rss.marketingtools.apple.com/api/v2/us/apps/${f}/100/apps.json`);
  const parts = [];
  for (const url of feeds) parts.push(await frameOf(url, { ua: BROWSER_UA }));
  const ids = [...new Set(parts.flatMap((p) => appRss.parse(JSON.parse(p.body)).feed.results.map((r) => r.id)))];
  return {
    frame: { url: feeds.join(" + "), sha256: sha(parts.map((p) => p.frame.sha256).join("")), at: parts.at(-1)?.frame.at ?? "", entries: ids.length },
    ordered: seededOrder(seed, ids, (id) => id).map((id) => ({
      id,
      resolve: async () => {
        const evidence: Evidence[] = [];
        const [app] = (await getJson(`https://itunes.apple.com/lookup?id=${id}&country=us`, lookup, evidence, { gapMs: 3000 })).results;
        if (!app) return null;
        return {
          source: "appstore", operator: "apple", stack: "appstore", id,
          pageUrl: `https://apps.apple.com/us/app/id${id}`,
          fields: appStoreFields(app),
          keyEvidence: evidence,
        };
      },
    })),
  };
}

// --- Stack Exchange network: top-voted questions with an accepted answer.
const seQuestions = z.object({
  items: z.array(z.object({
    question_id: z.number(), link: z.string(), title: z.string(), tags: z.array(z.string()),
    creation_date: z.number(), accepted_answer_id: z.number().optional(), owner: z.object({ display_name: z.string().optional() }),
  })),
  backoff: z.number().optional(),
});
export async function discoverStackExchange(seed: string, sites: readonly string[]): Promise<Discovery> {
  const items: { site: string; q: z.infer<typeof seQuestions>["items"][number] }[] = [];
  const frames: string[] = [];
  let at = "";
  for (const site of sites) {
    for (let page = 1; page <= 5; page++) {
      const { body, frame } = await frameOf(`https://api.stackexchange.com/2.3/questions?order=desc&sort=votes&site=${site}&pagesize=100&page=${page}`);
      frames.push(frame.sha256);
      at = frame.at;
      const parsed = seQuestions.parse(JSON.parse(body));
      if (parsed.backoff) await sleep(parsed.backoff * 1000);
      for (const q of parsed.items) if (q.accepted_answer_id) items.push({ site, q });
    }
  }
  return {
    frame: { url: `stackexchange questions sort=votes pages 1-5 on ${sites.join(",")}`, sha256: sha(frames.join("")), at, entries: items.length },
    ordered: seededOrder(seed, items, (i) => `${i.site}/${i.q.question_id}`).map(({ site, q }) => ({
      id: `${site}/${q.question_id}`,
      // The frame response already is the API key for these fields; no second call.
      resolve: async () => ({
        source: "stackexchange", operator: "stackexchange", stack: "stackexchange", id: `${site}/${q.question_id}`,
        pageUrl: q.link,
        fields: [...text("title", decodeHTML(q.title)), ...textSet("tags", q.tags), ...text("asker", q.owner.display_name ? decodeHTML(q.owner.display_name) : null), ...date("asked", new Date(q.creation_date * 1000).toISOString())],
        keyEvidence: [{ url: `https://api.stackexchange.com/2.3/questions?sort=votes&site=${site}`, sha256: sha(JSON.stringify(q)), at }],
      }),
    })),
  };
}

// --- npm: registry search by popularity, keyed by the registry document.
const npmSearch = z.object({ objects: z.array(z.object({ package: z.object({ name: z.string() }) })) });
export const npmDoc = z.object({ "dist-tags": z.object({ latest: z.string() }), license: z.unknown().optional(), description: z.string().optional() });
/** npm shows each value as its own element: the version in the sidebar, the license, the description. */
export const npmFields = (doc: z.infer<typeof npmDoc>): KeyField[] => [
  ...ident("version", doc["dist-tags"].latest),
  ...text("description", doc.description),
  ...ident("license", typeof doc.license === "string" ? doc.license : null),
];
export async function discoverNpm(seed: string): Promise<Discovery> {
  const { body, frame } = await frameOf("https://registry.npmjs.org/-/v1/search?text=keywords:javascript&popularity=1.0&quality=0.0&maintenance=0.0&size=250");
  const names = npmSearch.parse(JSON.parse(body)).objects.map((o) => o.package.name);
  return {
    frame: { ...frame, entries: names.length },
    ordered: seededOrder(seed, names, (n) => n).map((name) => ({
      id: name,
      resolve: async () => {
        const evidence: Evidence[] = [];
        const doc = await getJson(`https://registry.npmjs.org/${name.replace("/", "%2F")}`, npmDoc, evidence);
        return {
          source: "npm", operator: "npm", stack: "npm", id: name, pageUrl: `https://www.npmjs.com/package/${name}`,
          fields: npmFields(doc),
          keyEvidence: evidence,
        };
      },
    })),
  };
}

// --- Steam: featured top sellers and new releases, keyed by appdetails (US).
const steamFeatured = z.object({ top_sellers: z.object({ items: z.array(z.object({ id: z.number() })) }), new_releases: z.object({ items: z.array(z.object({ id: z.number() })) }) });
export const steamDetails = z.record(z.string(), z.object({
  success: z.boolean(),
  data: z.object({
    developers: z.array(z.string()).optional(), publishers: z.array(z.string()).optional(),
    release_date: z.object({ date: z.string() }).optional(), genres: z.array(z.object({ description: z.string() })).optional(),
  }).optional(),
}));
type SteamData = NonNullable<z.infer<typeof steamDetails>[string]["data"]>;
/** Steam shows developer, publisher and the release date (`Nov 8, 2026`) as their own elements, and each genre as a link. */
export const steamFields = (data: SteamData): KeyField[] => [
  ...text("developer", data.developers?.[0]),
  ...text("publisher", data.publishers?.[0]),
  ...date("released", data.release_date?.date),
  ...textSet("genres", (data.genres ?? []).map((g) => g.description)),
];
export async function discoverSteam(seed: string): Promise<Discovery> {
  const { body, frame } = await frameOf("https://store.steampowered.com/api/featuredcategories?cc=us&l=english");
  const f = steamFeatured.parse(JSON.parse(body));
  const ids = [...new Set([...f.top_sellers.items, ...f.new_releases.items].map((i) => String(i.id)))];
  return {
    frame: { ...frame, entries: ids.length },
    ordered: seededOrder(seed, ids, (id) => id).map((id) => ({
      id,
      resolve: async () => {
        const evidence: Evidence[] = [];
        const d = (await getJson(`https://store.steampowered.com/api/appdetails?appids=${id}&cc=us&l=english`, steamDetails, evidence, { gapMs: 2000 }))[id];
        if (!d?.success || !d.data) return null;
        return {
          source: "steam", operator: "valve", stack: "steam", id, pageUrl: `https://store.steampowered.com/app/${id}/`,
          fields: steamFields(d.data),
          keyEvidence: evidence,
        };
      },
    })),
  };
}

// --- GitHub: most-starred repositories with a release, keyed by the REST API through the local gh token.
async function gh<T>(path: string, schema: z.ZodType<T>, evidence: Evidence[]): Promise<T | null> {
  try {
    const { stdout } = await execFileP("gh", ["api", path], { timeout: 30_000, maxBuffer: 20_000_000 });
    evidence.push({ url: `https://api.github.com/${path}`, sha256: sha(stdout), at: new Date().toISOString() });
    return schema.parse(JSON.parse(stdout));
  } catch {
    return null;
  }
}
const ghSearch = z.object({ items: z.array(z.object({ full_name: z.string() })) });
export const ghRepo = z.object({ description: z.string().nullable(), language: z.string().nullable(), license: z.object({ spdx_id: z.string().nullable() }).nullable() });
export const ghRelease = z.object({ tag_name: z.string(), name: z.string().nullable() });
const tagVariants = (tag: string) => (/^v\d/.test(tag) ? [tag.slice(1)] : /^\d/.test(tag) ? [`v${tag}`] : []);
/**
 * The repo sidebar shows the latest release by its name, which is often not the bare tag (`Release 2026.10.30`,
 * `restic 0.19.1`); that name is a form only when it contains the tag or a variant as a bounded identifier. The license
 * is keyed by its SPDX id and shown as `MIT license`; `NOASSERTION` (shown as `View license`) is not keyed.
 */
export const gitHubFields = (rel: z.infer<typeof ghRelease>, repo: z.infer<typeof ghRepo>): KeyField[] => {
  const spdx = repo.license?.spdx_id;
  return [
    ...ident("release", rel.tag_name, {
      variants: tagVariants,
      forms: (tag) => {
        const name = rel.name?.trim();
        return name && name !== tag && [tag, ...tagVariants(tag)].some((v) => hasIdentifier(name, v)) ? [name] : [];
      },
    }),
    ...ident("license", spdx === "NOASSERTION" ? null : spdx, { forms: (id) => [`${id} license`] }),
    ...text("language", repo.language),
    ...text("description", repo.description),
  ];
};
export async function discoverGitHub(seed: string): Promise<Discovery> {
  const ev: Evidence[] = [];
  const names: string[] = [];
  for (let page = 1; page <= 10; page++) {
    const s = await gh(`search/repositories?q=stars:%3E1000&sort=stars&order=desc&per_page=100&page=${page}`, ghSearch, ev);
    if (!s) throw new Error(`GitHub search page ${page} failed`);
    names.push(...s.items.map((i) => i.full_name));
    await sleep(2500); // search API: 30 requests a minute when authenticated
  }
  return {
    frame: { url: "github search stars:>1000 sort=stars pages 1-10", sha256: sha(ev.map((e) => e.sha256).join("")), at: ev.at(-1)?.at ?? "", entries: names.length },
    ordered: seededOrder(seed, names, (n) => n).map((name) => ({
      id: name,
      resolve: async () => {
        const evidence: Evidence[] = [];
        const rel = await gh(`repos/${name}/releases/latest`, ghRelease, evidence);
        const repo = await gh(`repos/${name}`, ghRepo, evidence);
        if (!rel || !repo) return null;
        return {
          source: "github", operator: "github", stack: "github", id: name, pageUrl: `https://github.com/${name}`,
          fields: gitHubFields(rel, repo),
          keyEvidence: evidence,
        };
      },
    })),
  };
}

// --- Hacker News: best stories with a URL.
export const hnItem = z.object({ id: z.number(), title: z.string().optional(), by: z.string().optional(), url: z.string().optional(), type: z.string() });
/** HN shows the site as the bare host, or, for hosts such as github.com, the host and first path segment (`github.com/torvalds`). */
export const hnFields = (item: z.infer<typeof hnItem> & { readonly url: string }): KeyField[] => {
  const url = new URL(item.url);
  const first = url.pathname.split("/")[1];
  return [
    ...text("title", item.title),
    ...ident("author", item.by),
    ...text("site", url.hostname.replace(/^www\./, ""), (host) => (first ? [`${host}/${first}`] : [])),
  ];
};
export async function discoverHn(seed: string): Promise<Discovery> {
  const { body, frame } = await frameOf("https://hacker-news.firebaseio.com/v0/beststories.json");
  const ids = z.array(z.number()).parse(JSON.parse(body)).map(String);
  return {
    frame: { ...frame, entries: ids.length },
    ordered: seededOrder(seed, ids, (id) => id).map((id) => ({
      id,
      resolve: async () => {
        const evidence: Evidence[] = [];
        const item = await getJson(`https://hacker-news.firebaseio.com/v0/item/${id}.json`, hnItem, evidence);
        const url = item.url;
        if (!url) return null;
        return {
          source: "hn", operator: "ycombinator", stack: "hn", id, pageUrl: `https://news.ycombinator.com/item?id=${id}`,
          fields: hnFields({ ...item, url }),
          keyEvidence: evidence,
        };
      },
    })),
  };
}

// --- crates.io: most-downloaded crates.
const cratesList = z.object({ crates: z.array(z.object({ id: z.string() })) });
export const crateDoc = z.object({ crate: z.object({ max_stable_version: z.string().nullable(), description: z.string().nullable() }), versions: z.array(z.object({ num: z.string(), license: z.string().nullable() })) });
/**
 * crates.io shows the version as `v1.0.229` under the crate name and a legacy slash license (`Unlicense/MIT`) as an SPDX
 * expression (`Unlicense OR MIT`). The release date is only relative (`about 1 month ago`), so it is not keyed.
 */
export const cratesFields = (c: z.infer<typeof crateDoc>): KeyField[] => [
  ...ident("version", c.crate.max_stable_version, { forms: (v) => [`v${v}`] }),
  ...text("description", c.crate.description),
  ...ident("license", c.versions.find((x) => x.num === c.crate.max_stable_version)?.license, {
    forms: (l) => (l.includes("/") ? [l.split("/").map((part) => part.trim()).join(" OR ")] : []),
  }),
];
export async function discoverCrates(seed: string): Promise<Discovery> {
  const urls = [1, 2, 3, 4].map((page) => `https://crates.io/api/v1/crates?sort=downloads&per_page=100&page=${page}`);
  const parts = [];
  for (const url of urls) parts.push(await frameOf(url));
  const ids = parts.flatMap((p) => cratesList.parse(JSON.parse(p.body)).crates.map((c) => c.id));
  return {
    frame: { url: "crates.io /crates sort=downloads pages 1-4", sha256: sha(parts.map((p) => p.frame.sha256).join("")), at: parts.at(-1)?.frame.at ?? "", entries: ids.length },
    ordered: seededOrder(seed, ids, (id) => id).map((id) => ({
      id,
      resolve: async () => {
        const evidence: Evidence[] = [];
        const c = await getJson(`https://crates.io/api/v1/crates/${id}`, crateDoc, evidence);
        return {
          source: "crates", operator: "rust-foundation", stack: "crates", id, pageUrl: `https://crates.io/crates/${id}`,
          fields: cratesFields(c),
          keyEvidence: evidence,
        };
      },
    })),
  };
}

// --- Mastodon: English servers from joinmastodon.org, newest public local status on each.
const mServers = z.array(z.object({ domain: z.string() }));
export const mStatus = z.object({
  url: z.string().nullable(), created_at: z.string(), content: z.string(), reblog: z.unknown().nullable(),
  sensitive: z.boolean(), spoiler_text: z.string(), emojis: z.array(z.unknown()),
  account: z.object({ username: z.string(), display_name: z.string() }),
});
const mStatuses = z.array(mStatus);
/** Markup other than paragraphs and line breaks (links, mentions, hashtags) is reflowed by the web client. */
const isPlainContent = (html: string) => !/<(?!\/?(?:p|br)\b)[^>]*>/i.test(html);
const SHORTCODE = /:[A-Za-z0-9_]+:/;
/**
 * Mastodon shows the username as `@name` and `@name@server`, and the time as `Nov 09, 2026, 12:14 PM`. The post is keyed
 * only when it is plain paragraphs with no custom emoji, and the display name only without emoji shortcodes, because
 * the client turns links, hashtags and shortcodes into other text or images.
 */
export const mastodonFields = (s: z.infer<typeof mStatus>, server: string): KeyField[] => [
  ...text("display-name", SHORTCODE.test(s.account.display_name) ? null : s.account.display_name),
  ...ident("username", s.account.username, { forms: (u) => [`@${u}`, `@${u}@${server}`] }),
  ...text("post", isPlainContent(s.content) && s.emojis.length === 0 ? htmlToText(s.content) : null),
  ...date("posted", s.created_at, [[isoDay(s.created_at), mastodonTimestamp(s.created_at)]], [s.created_at]),
];
export async function discoverMastodon(seed: string): Promise<Discovery> {
  const { body, frame } = await frameOf("https://api.joinmastodon.org/servers?language=en");
  const domains = mServers.parse(JSON.parse(body)).map((s) => s.domain);
  return {
    frame: { ...frame, entries: domains.length },
    ordered: seededOrder(seed, domains, (d) => d).map((domain) => ({
      id: domain,
      resolve: async () => {
        const evidence: Evidence[] = [];
        let statuses;
        try {
          statuses = await getJson(`https://${domain}/api/v1/timelines/public?local=true&limit=20`, mStatuses, evidence);
        } catch {
          return null; // Public timeline needs login or the server is down: rejected by the recipe.
        }
        // Statuses marked sensitive or behind a content warning are skipped (plan: Mastodon).
        const s = statuses.find((x) => x.url && !x.reblog && !x.sensitive && !x.spoiler_text && htmlToText(x.content).length >= 20 && htmlToText(x.content).length <= 280);
        if (!s?.url) return null;
        return {
          source: "mastodon", operator: domain, stack: "mastodon", id: `${domain}/${s.url.split("/").pop()}`, pageUrl: s.url,
          fields: mastodonFields(s, new URL(s.url).host),
          keyEvidence: evidence,
        };
      },
    })),
  };
}

// --- Bluesky: accounts from fixed searches, newest original post.
const bsActors = z.object({ actors: z.array(z.object({ did: z.string(), handle: z.string() })) });
export const bsFeed = z.object({
  feed: z.array(z.object({
    post: z.object({
      uri: z.string(), indexedAt: z.string().optional(),
      author: z.object({ handle: z.string(), displayName: z.string().optional() }),
      record: z.object({
        text: z.string().optional(),
        createdAt: z.string().optional(),
        embed: z.object({ $type: z.string(), external: z.object({ uri: z.string() }).optional() }).optional(),
      }),
    }),
    reason: z.unknown().optional(),
  })),
});
type BlueskyPost = z.infer<typeof bsFeed>["feed"][number]["post"];
/**
 * The post text as bsky.app's server-rendered page shows it (`<p id="bsky_post_text">`): with an external link card
 * whose URL the text doesn't already contain, the server appends a newline and that URL. Pages served without
 * JavaScript carry this form, so it is an accepted variant; the JS client shows the card separately.
 */
export function blueskyServerText(record: BlueskyPost["record"]): string | null {
  const text = record.text?.trim();
  const uri = record.embed?.$type === "app.bsky.embed.external" ? record.embed.external?.uri : undefined;
  return text && uri && !text.includes(uri) ? `${text}\n${uri}` : null;
}
/** Bluesky shows the handle as `@name.bsky.social` and the time as `10:18 AM · Nov 9, 2026`, from either timestamp the app may use. */
export const blueskyFields = (post: BlueskyPost): KeyField[] => {
  const stamps = [post.record.createdAt, post.indexedAt].flatMap((t) => (t ? [[isoDay(t), blueskyTimestamp(t)] as const] : []));
  const server = blueskyServerText(post.record);
  return [
    ...text("display-name", post.author.displayName),
    ...ident("handle", post.author.handle, { forms: (h) => [`@${h}`] }),
    ...text("post", post.record.text, undefined, () => (server ? [server] : [])),
    // Accepted days come from the publication instant only. indexedAt can be months later (delayed indexing), so it
    // may supply a display form for screening but never widens the dates an answer may give.
    ...date("posted", post.record.createdAt, stamps, [post.record.createdAt]),
  ];
};
export const BLUESKY_QUERIES = ["news", "science", "music", "sports", "tech", "art", "books", "politics", "games", "food"] as const;
export async function discoverBluesky(seed: string): Promise<Discovery> {
  const actors = new Map<string, string>();
  const shas: string[] = [];
  let at = "";
  for (const q of BLUESKY_QUERIES) {
    const { body, frame } = await frameOf(`https://public.api.bsky.app/xrpc/app.bsky.actor.searchActors?q=${q}&limit=25`);
    shas.push(frame.sha256);
    at = frame.at;
    for (const a of bsActors.parse(JSON.parse(body)).actors) actors.set(a.did, a.handle);
  }
  const dids = [...actors.keys()];
  return {
    frame: { url: `bluesky searchActors ${BLUESKY_QUERIES.join(",")}`, sha256: sha(shas.join("")), at, entries: dids.length },
    ordered: seededOrder(seed, dids, (d) => d).map((did) => ({
      id: did,
      resolve: async () => {
        const evidence: Evidence[] = [];
        const f = await getJson(`https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?actor=${did}&limit=20&filter=posts_no_replies`, bsFeed, evidence);
        const item = f.feed.find((x) => !x.reason && (x.post.record.text ?? "").length >= 20);
        if (!item) return null;
        const rkey = item.post.uri.split("/").pop() ?? "";
        return {
          source: "bluesky", operator: "bluesky", stack: "bluesky", id: `${did}/${rkey}`,
          pageUrl: `https://bsky.app/profile/${item.post.author.handle}/post/${rkey}`,
          fields: blueskyFields(item.post),
          keyEvidence: evidence,
        };
      },
    })),
  };
}

// --- Hugging Face: most-downloaded models.
const hfList = z.array(z.object({ id: z.string() }));
export const hfModel = z.object({
  pipeline_tag: z.string().optional(), library_name: z.string().optional(),
  cardData: z.object({ license: z.unknown().optional(), license_name: z.unknown().optional() }).optional(),
});
export const hfTasks = z.record(z.string(), z.object({ label: z.string() }));
export type HuggingFaceTaskLabels = ReadonlyMap<string, string>;
/**
 * The model page shows the task by its label from `/api/tasks` (`Fill-Mask`, `Zero-Shot Image Classification`), and a
 * license of `other` by its `license_name`.
 */
export const huggingFaceFields = (m: z.infer<typeof hfModel>, taskLabels: HuggingFaceTaskLabels): KeyField[] => {
  const license = typeof m.cardData?.license === "string" ? m.cardData.license : null;
  const licenseName = typeof m.cardData?.license_name === "string" ? m.cardData.license_name : null;
  const tag = m.pipeline_tag?.trim();
  const label = tag ? taskLabels.get(tag) : undefined;
  return [
    ...text("task", tag?.replace(/-/g, " "), () => (label ? [label] : [])),
    ...text("library", m.library_name),
    ...ident("license", license === "other" ? licenseName : license),
  ];
};
export async function discoverHuggingFace(seed: string): Promise<Discovery> {
  const { body, frame } = await frameOf("https://huggingface.co/api/models?sort=downloads&direction=-1&limit=200");
  const ids = hfList.parse(JSON.parse(body)).map((m) => m.id);
  // Task labels are fetched once; every key built from them cites this response.
  const taskEvidence: Evidence[] = [];
  const taskLabels: HuggingFaceTaskLabels = new Map(
    Object.entries(await getJson("https://huggingface.co/api/tasks", hfTasks, taskEvidence)).map(([tag, t]) => [tag, t.label]),
  );
  return {
    frame: { ...frame, entries: ids.length },
    ordered: seededOrder(seed, ids, (id) => id).map((id) => ({
      id,
      resolve: async () => {
        const evidence: Evidence[] = [...taskEvidence];
        const m = await getJson(`https://huggingface.co/api/models/${id}`, hfModel, evidence);
        return {
          source: "huggingface", operator: "huggingface", stack: "huggingface", id, pageUrl: `https://huggingface.co/${id}`,
          fields: huggingFaceFields(m, taskLabels),
          keyEvidence: evidence,
        };
      },
    })),
  };
}
