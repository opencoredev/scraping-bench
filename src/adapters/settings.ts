// Harness scrape settings the v3 settings matrix applies on top of a provider's default lane: request location and
// cache. They are independent of each other and of the tuned lane, which bundles cache with content filtering.
// v2 never sets them, so v2 requests are unchanged.
import type { CallContext, ProviderId, ScrapeSettings } from '../core/types.ts';
export type { CacheSetting, LocationSetting, ScrapeSettings } from '../core/types.ts';

export const PROVIDER_DEFAULT_SETTINGS: ScrapeSettings = { location: { kind: 'provider-default' }, cache: { kind: 'provider-default' } };

/** Which settings each adapter can send. A provider not listed for a setting has no documented parameter for it. */
export const SCRAPE_SETTING_SUPPORT = {
  firecrawl: { location: true, cache: true, redirects: false },
  contextdev: { location: true, cache: true, redirects: false },
  tinyfish: { location: false, cache: true, redirects: false },
  string: { location: true, cache: false, redirects: false },
  mrscraper: { location: true, cache: true, redirects: false },
  linkup: { location: false, cache: false, redirects: false },
  browserbase: { location: false, cache: false, redirects: true },
  parallel: { location: false, cache: true, redirects: false },
  spider: { location: true, cache: true, redirects: false },
  scrapfly: { location: true, cache: true, redirects: false },
  jina: { location: true, cache: true, redirects: false },
} as const satisfies Partial<Record<ProviderId, { readonly location: boolean; readonly cache: boolean; readonly redirects: boolean }>>;

/**
 * The settings for this call. They apply only on the default lane: a tuned call with settings is refused rather
 * than merging two configurations.
 */
export function scrapeSettings(ctx: CallContext): ScrapeSettings {
  const settings = ctx.scrapeSettings ?? PROVIDER_DEFAULT_SETTINGS;
  if (ctx.lane === 'tuned' && (settings.location.kind !== 'provider-default' || settings.cache.kind !== 'provider-default' || settings.redirects !== undefined))
    throw new Error('Scrape settings apply only to the default lane');
  return settings;
}

export function requestCountry(ctx: CallContext): 'US' | null {
  const { location } = scrapeSettings(ctx);
  return location.kind === 'country' ? location.country : null;
}

export function cacheOff(ctx: CallContext): boolean {
  return scrapeSettings(ctx).cache.kind === 'off';
}

export function followRedirects(ctx: CallContext): boolean {
  return scrapeSettings(ctx).redirects?.kind === 'follow';
}

type Body = { [key: string]: unknown };
const isBody = (v: unknown): v is Body => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * The request body with the recommended lane's extra fields merged in (`a.b` sets a nested field, creating or
 * extending the object). Without extra fields the body is returned unchanged, so v2 and default-lane requests keep
 * their bytes. An extra field may not replace a value the body already has with a different one.
 */
export function withExtra<T extends Body>(body: T, ctx: CallContext): T {
  const extra = scrapeSettings(ctx).extra;
  if (!extra || Object.keys(extra).length === 0) return body;
  const out: Body = structuredClone(body);
  for (const [path, value] of Object.entries(extra)) {
    const keys = path.split('.');
    const last = keys.pop();
    if (!last) throw new Error(`empty extra field: ${path}`);
    let node = out;
    for (const k of keys) {
      const next = node[k];
      if (next === undefined) node[k] = {};
      else if (!isBody(next)) throw new Error(`extra field ${path} crosses a non-object at ${k}`);
      node = node[k] as Body;
    }
    if (node[last] !== undefined && node[last] !== value) throw new Error(`extra field ${path} would replace ${JSON.stringify(node[last])}`);
    node[last] = value;
  }
  return out as T;
}
