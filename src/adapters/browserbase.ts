import { z } from 'zod';
import type { Adapter } from '../core/types.ts';
import { ApiError, assertPageStatus, nullableText, operation, secret, text } from './http.ts';
import { pricing } from './pricing.ts';
import { followRedirects, withExtra } from './settings.ts';

const fetched = z.object({ statusCode: z.number(), content: z.string(), headers: z.record(z.string(), z.union([z.string(), z.array(z.string())])).optional() });

/**
 * Fetch follows no redirect unless `allowRedirects` is set (default false), so a redirecting page comes back as its
 * 3xx status with blank content. That is the page's answer, not an empty page: report the status and, when the
 * response carries an absolute http(s) `Location`, where it points, so the agent can request the target itself.
 */
export function redirectFailure(d: z.infer<typeof fetched>, url: string): ApiError | null {
  if (d.statusCode < 300 || d.statusCode >= 400) return null;
  const header = Object.entries(d.headers ?? {}).find(([name]) => name.toLowerCase() === 'location')?.[1];
  const raw = Array.isArray(header) ? header[0] : header;
  let target: string | null = null;
  try {
    const resolved = raw ? new URL(raw, url) : null;
    target = resolved && (resolved.protocol === 'https:' || resolved.protocol === 'http:') ? resolved.href : null;
  } catch { target = null; }
  return new ApiError('other', `redirect-not-followed: the page answered HTTP ${d.statusCode}${target ? ` with Location ${target}` : ' with no usable Location'}; Fetch does not follow redirects by default`, d.statusCode);
}

export const browserbase: Adapter = {
  id: 'browserbase', displayName: 'Browserbase Fetch/Search', cohort: 'browser-infra', apiVersion: 'v1; docs 2026-10-17',
  scrape: ({ url }, ctx) => operation(ctx, async s => {
    const d = await s.json('https://api.browserbase.com/v1/fetch', fetched, { headers: { 'X-BB-API-Key': secret('BROWSERBASE_API_KEY') }, body: withExtra({ url, format: 'markdown', ...(ctx.lane === 'tuned' || followRedirects(ctx) ? { allowRedirects: true } : {}) }, ctx) });
    s.estimate(pricing.browserbase.scrape); assertPageStatus(d.statusCode);
    // v2 keeps its original behavior (a blank 3xx is empty, a 3xx with a body is that body); only v3 opts in.
    const redirect = ctx.reportUnfollowedRedirects ? redirectFailure(d, url) : null;
    if (redirect) throw redirect;
    return { track: 'scrape', markdown: d.content, finalUrl: null };
  }),
  search: ({ query, limit }, ctx) => operation(ctx, async s => {
    const d = await s.json('https://api.browserbase.com/v1/search', z.object({ results: z.array(z.object({ url: z.string(), title: text, publishedDate: nullableText })) }), { headers: { 'X-BB-API-Key': secret('BROWSERBASE_API_KEY') }, body: { query, numResults: Math.min(25, limit) } });
    s.estimate(pricing.browserbase.search);
    return { track: 'search', hits: d.results.map(r => ({ url: r.url, title: r.title, snippet: '', content: null, publishedAt: r.publishedDate })) };
  }),
};
