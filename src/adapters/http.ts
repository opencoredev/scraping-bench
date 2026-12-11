import { mkdir, writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';
import { pricing } from './pricing.ts';
import type { Billing, CallContext, ErrorClass, ToolData, ToolOutcome } from '../core/types.ts';

export const checkedAt = '2026-10-17';
export class ApiError extends Error {
  readonly category: ErrorClass;
  readonly status: number | null;
  constructor(category: ErrorClass, message: string, status: number | null = null) { super(message); this.category = category; this.status = status; }
}
export function classify(message: string, status: number | null = null): ErrorClass {
  if (status === 429) return 'rate-limited';
  if (/bot[_ -]?block|anti.?bot|captcha|challenge|blocked|malicious.url|SCRAPE_ACCES_DENIED/i.test(message)) return 'blocked';
  if (/timeout|timed.out|deadline/i.test(message)) return 'timeout';
  if (/empty[_ -]?content/i.test(message)) return 'empty';
  if (status !== null && status >= 500) return 'http-5xx';
  if (status !== null && status >= 400) return 'http-4xx';
  return 'other';
}
export function secret(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new ApiError('unsupported', `Missing ${name}`);
  return value;
}
export function bearer(name: string): Record<string, string> { return { Authorization: `Bearer ${secret(name)}` }; }
export function queryUrl(base: string, query: Record<string, string | number | boolean>): string {
  const url = new URL(base);
  for (const [key, value] of Object.entries(query)) url.searchParams.set(key, String(value));
  return url.href;
}
export function scopeRegex(scope: string): string {
  const path = scope.startsWith('http') ? new URL(scope).pathname : scope;
  return `^${path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`;
}
export function pageFailure(status: number | null | undefined, code = ''): ApiError | null {
  return ((status !== null && status !== undefined && status >= 400) || code)
    ? new ApiError(classify(code, status ?? null), code || 'Target HTTP error', status ?? null) : null;
}
export function assertPageStatus(status: number | null | undefined, code = ''): void {
  const failure = pageFailure(status, code);
  if (failure) throw failure;
}
export function first<T>(items: readonly T[], message = 'No page content'): T {
  const value = items[0];
  if (value === undefined) throw new ApiError('empty', message);
  return value;
}
const errorEnvelope = z.object({
  code: z.string().optional(), error_code: z.string().optional(), message: z.string().optional(),
  error: z.union([z.string(), z.object({ code: z.string().optional(), message: z.string().optional() })]).optional(),
}).passthrough();
function errorMessage(raw: string): string {
  try {
    const parsed = errorEnvelope.safeParse(JSON.parse(raw));
    if (!parsed.success) return 'Provider request failed';
    const d = parsed.data;
    return [d.code, d.error_code, d.message, typeof d.error === 'string' ? d.error : d.error?.code ?? d.error?.message].filter(Boolean).join(': ') || 'Provider request failed';
  } catch { return 'Provider request failed'; }
}
/**
 * Whether a provider's own failed API response refuses the call for credits, quota, payment or plan: HTTP 402, or a
 * 403 or 429 whose body (JSON or plain text, read privately) says so. A plain rate limit is not one. Target-page
 * statuses a provider relays inside a successful response never reach this.
 */
export function billingRefusalResponse(status: number, body: string): boolean {
  if (status === 402) return true;
  return (status === 403 || status === 429) && /credit|quota|payment|billing|insufficient|top.?up|upgrade your plan/i.test(body);
}
export function redact(message: string): string {
  let result = message;
  for (const [name, value] of Object.entries(process.env)) {
    if (/KEY|TOKEN|SECRET|PASSWORD/.test(name) && value && value.length > 3) {
      result = result.split(JSON.stringify(value).slice(1, -1)).join('[REDACTED]').split(value).join('[REDACTED]');
    }
  }
  return result.replace(/Bearer\s+[^\s"'<>\\]+/gi, 'Bearer [REDACTED]');
}
export type ResponseEvent = { readonly origin: string; readonly path: string; readonly status: number; readonly headers: Readonly<Record<string, string>>; readonly errorBody?: string };
// Used only by smoke tooling; native error bodies are redacted before retention.
// Never includes request headers, query strings, or request bodies.
export const responseEvents: ResponseEvent[] = [];
const safeHeaders = ['x-credits-used', 'x-credits-remaining', 'x-scrapfly-api-cost', 'x-scrapfly-remaining-api-credit', 'x-billed-request-type', 'x-request-cost', 'x-usage-tokens', 'x-ratelimit-remaining', 'x-ratelimit-remaining-requests', 'x-free-requests-remaining', 'x-free-allowance-remaining'];

// The shared Billing contract cannot represent unknown cost. Keep the distinction
// in memory so the runner retains its configured reservation instead of refunding it.
const uncertainBillings = new WeakSet<Billing>();
export function billingUncertain(billing: Billing): boolean { return uncertainBillings.has(billing); }
export function reserveUnknownBilling(billing: Billing, upperUsd: number): Billing {
  const estimate: Billing = { ...billing, basis: 'list-price', usd: Math.max(billing.usd, upperUsd) };
  uncertainBillings.add(estimate);
  return estimate;
}
export class Session {
  billing: Billing = reserveUnknownBilling({ usd: 0, basis: 'list-price', credits: null }, 0);
  status: number | null = null;
  /** The provider API's own failing status and billing verdict, kept apart from any target-page status. */
  providerStatus: number | null = null;
  billingRefusal = false;
  errorBody: string | undefined;
  headers = new Headers();
  readonly signal: AbortSignal;
  private readonly onRefusal: ((status: number) => void) | undefined;
  constructor(signal: AbortSignal, onRefusal?: (status: number) => void) { this.signal = signal; this.onRefusal = onRefusal; }
  /** Records the provider's billing refusal once and tells the caller at once, before anything else can fail. */
  private refuse(status: number): void {
    if (this.billingRefusal) return;
    this.billingRefusal = true;
    this.onRefusal?.(status);
  }
  estimate(usd: number, credits: number | null = null): void { this.billing = { usd, basis: 'list-price', credits }; }
  reported(credits: number, usdPerCredit: number): void { this.billing = { credits, usd: credits * usdPerCredit, basis: 'reported' }; }
  reportedUsd(usd: number): void { this.billing = { usd, basis: 'reported', credits: null }; }
  async response(url: string, options: { readonly headers?: Record<string, string>; readonly body?: unknown; readonly method?: string } = {}): Promise<Response> {
    this.signal.throwIfAborted();
    const response = await fetch(url, {
      method: options.method ?? (options.body === undefined ? 'GET' : 'POST'),
      headers: { Accept: 'application/json', ...(options.body === undefined ? {} : { 'Content-Type': 'application/json' }), ...options.headers },
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
      signal: this.signal, redirect: 'error',
    });
    this.status = response.status;
    this.headers = response.headers;
    // A 402 needs no body to be a refusal: it is recorded as soon as the headers arrive, so a failed body read or an
    // abort can't lose it.
    if (!response.ok) this.providerStatus = response.status;
    if (response.status === 402) this.refuse(402);
    const headers: Record<string, string> = {};
    for (const name of safeHeaders) { const value = response.headers.get(name); if (value !== null) headers[name] = value; }
    const used = response.headers.get('x-credits-used');
    if (new URL(url).origin === 'https://api.context.dev' && used !== null && Number.isFinite(Number(used))) this.reported(Number(used), pricing.contextdev.credit);
    const scrapfly = response.headers.get('x-scrapfly-api-cost');
    if (new URL(url).origin === 'https://api.scrapfly.io' && scrapfly !== null && Number.isFinite(Number(scrapfly))) this.reported(Number(scrapfly), pricing.scrapfly.credit);
    const errorBody = response.ok ? undefined : redact(await response.text());
    this.errorBody = errorBody;
    if (!response.ok && billingRefusalResponse(response.status, errorBody ?? '')) this.refuse(response.status);
    if (process.env.WEB_BENCH_SMOKE === '1') {
      const u = new URL(url);
      responseEvents.push({ origin: u.origin, path: u.pathname, status: response.status, headers, ...(errorBody === undefined ? {} : { errorBody }) });
    }
    if (!response.ok) {
      const message = errorMessage(errorBody ?? '');
      throw new ApiError(classify(message, response.status), redact(message), response.status);
    }
    return response;
  }
  async json<T>(url: string, schema: z.ZodType<T>, options: Parameters<Session['response']>[1] = {}): Promise<T> {
    const response = await this.response(url, options);
    const raw: unknown = await response.json();
    if (process.env.WEB_BENCH_SMOKE === '1') {
      await mkdir(new URL('../../tmp/responses/', import.meta.url), { recursive: true });
      const name = `${Date.now()}-${new URL(url).hostname}-${new URL(url).pathname.replace(/[^a-zA-Z0-9]/g, '_')}.json`;
      await writeFile(new URL(`../../tmp/responses/${name}`, import.meta.url), redact(JSON.stringify(raw)), { mode: 0o600 });
    }
    const result = schema.safeParse(raw);
    if (!result.success) throw new ApiError('other', `Response schema mismatch: ${result.error.issues.map(i => i.path.join('.')).join(', ')}`, response.status);
    return result.data;
  }
  async poll(): Promise<void> { await delay(2000, undefined, { signal: this.signal }); }
  next(url: string, base: string): string {
    const next = new URL(url, base);
    if (next.origin !== new URL(base).origin) throw new ApiError('other', 'Refused cross-origin pagination URL');
    return next.href;
  }
}
function hasContent(data: ToolData): boolean {
  switch (data.track) {
    case 'scrape': return Boolean(data.markdown.trim());
    case 'search': return data.hits.length > 0;
    case 'map': return data.urls.length > 0;
    case 'crawl': return data.pages.some(page => page.markdown.trim());
  }
}
/**
 * The transport's own code for a failed fetch (`UND_ERR_CONNECT_TIMEOUT`, `ECONNRESET`, `ENOTFOUND`, ...), which
 * Node keeps on `error.cause`. Without it every transport failure reads only "fetch failed", and a client-side
 * connect timeout can't be told from a provider outage. Only the code is kept, never the cause's message.
 */
export function transportCode(error: unknown): string | null {
  const cause: unknown = error instanceof Error ? error.cause : undefined;
  if (typeof cause !== 'object' || cause === null || !('code' in cause)) return null;
  const code: unknown = cause.code;
  return typeof code === 'string' && /^[A-Z0-9_]{1,64}$/.test(code) ? code : null;
}
function failureMessage(error: unknown): string {
  if (!(error instanceof Error)) return 'Unknown provider failure';
  const code = error instanceof TypeError ? transportCode(error) : null;
  return `${redact(error.message).slice(0, 400)}${code ? ` (${code})` : ''}`;
}
export async function operation(ctx: CallContext, work: (session: Session) => Promise<ToolData>): Promise<ToolOutcome> {
  const start = performance.now();
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(new DOMException('Deadline exceeded', 'TimeoutError')), Math.max(1, ctx.timeoutMs));
  const signal = AbortSignal.any([ctx.signal, deadline.signal]);
  const session = new Session(signal, ctx.onBillingRefusal);
  try {
    signal.throwIfAborted();
    const data = await work(session);
    signal.throwIfAborted();
    if (!hasContent(data)) throw new ApiError('empty', 'Provider returned blank content', session.status);
    return { kind: 'ok', data, ms: performance.now() - start, billing: session.billing };
  } catch (error) {
    if (signal.aborted) session.billing = reserveUnknownBilling(session.billing, 0);
    const category = signal.aborted ? 'timeout' : error instanceof ApiError ? error.category : error instanceof TypeError ? 'network' : 'other';
    const message = signal.aborted ? (ctx.signal.aborted ? 'Caller cancelled' : 'Deadline exceeded') : failureMessage(error);
    return { kind: 'error', error: category, message, status: error instanceof ApiError ? error.status ?? session.status : session.status, ...(session.errorBody === undefined ? {} : { nativeErrorBody: session.errorBody }), ms: performance.now() - start, billing: session.billing, ...(session.providerStatus === null ? {} : { providerStatus: session.providerStatus, billingRefusal: session.billingRefusal }) };
  } finally { clearTimeout(timer); }
}
export const nullableText = z.string().nullish().transform(value => value ?? null);
export const text = z.string().nullish().transform(value => value ?? '');
export const money = z.number().nonnegative().finite();
