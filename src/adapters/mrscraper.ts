import type { Adapter, CallContext } from '../core/types.ts';
import { operation, queryUrl, secret } from './http.ts';
import { pricing } from './pricing.ts';
import { cacheOff, requestCountry } from './settings.ts';
// v3 settings matrix: geoCode is the request country; maxAge 0 forces a fresh scrape (already the default). Empty for v2.
const v3Settings = (ctx: CallContext) => { const country = requestCountry(ctx); return { ...(cacheOff(ctx) ? { maxAge: 0 } : {}), ...(country ? { geoCode: country.toLowerCase() } : {}) }; };
export const mrscraper: Adapter = {
  id: 'mrscraper', displayName: 'MrScraper', cohort: 'scraping-infra', apiVersion: 'Scraper API GET / Scrape Markdown; docs 2026-12-15',
  scrape: ({ url }, ctx) => operation(ctx, async s => {
    // Default lane omits browserRendering: plain fetch that switches to a browser when blocked. Tuned always renders.
    const query = { url, markdown: true, html: false, ...(ctx.lane === 'tuned' ? { browserRendering: true } : {}), ...v3Settings(ctx) };
    // The body is the Markdown itself; errors (401, 502) are JSON and fail inside s.response. Accept stays */* as in the
    // docs: a markdown Accept reaches the target, and sites that serve Markdown then fail with 422.
    const response = await s.response(queryUrl('https://api.mrscraper.com/', query), { headers: { 'x-api-token': secret('MRSCRAPER_API_TOKEN'), Accept: '*/*' } });
    const tokens = Number(response.headers.get('token_usage') ?? NaN);
    if (Number.isFinite(tokens)) s.reported(tokens, pricing.mrscraper.token);
    return { track: 'scrape', markdown: await response.text(), finalUrl: response.headers.get('mrscraper-resolved-url') };
  }),
};
