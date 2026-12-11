// Live keys: re-fetches an entity's key from its official API by entity id, with the parsers sources.ts built the
// screening keys with. Paced per source (plan: Oracle quotas), honoring `backoff` and `Retry-After`. Every request
// and its complete response body go to results/raw-private/<runId>/oracle/ (0700/0600); public records hold only
// the sanitized request and the response's SHA-256.
import { createHash, randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleepMs } from "node:timers/promises";
import { z } from "zod";
import { redact } from "../adapters/http.ts";
import type { Storage } from "../run/storage.ts";
import type { KeyField } from "./match.ts";
import type { PoolSource } from "./pool.ts";
import {
  API_UA, appStoreFields, BROWSER_UA, bsFeed, crateDoc, cratesFields, ghRelease, ghRepo, gitHubFields, hfModel, hfTasks, hnFields, hnItem,
  huggingFaceFields, lookup, mastodonFields, mStatus, npmDoc, npmFields, blueskyFields, shopifyFields, shopifyProduct, steamDetails, steamFields, waitTurn,
} from "./sources.ts";

/**
 * Minimum gap between requests to one host, which is also the minimum gap between identical requests and the
 * spacing of the per-provider fetches inside a window. From the plan's table; crates.io, Mastodon, Bluesky and
 * Hugging Face are not in it and get 1 request per second (crates.io's crawler policy asks for that).
 */
export const ORACLE_INTERVAL_MS: Readonly<Record<PoolSource, number>> = {
  shopify: 2_000, appstore: 3_000, steam: 2_000, npm: 1_000, hn: 1_000, github: 1_000, crates: 1_000, mastodon: 1_000, bluesky: 1_000, huggingface: 1_000,
};
/** One retry after 5 seconds; oracle APIs are free and not the system under test. */
export const ORACLE_RETRY_MS = 5_000;
/** A `backoff` or `Retry-After` longer than this fails the fetch instead of stalling the window. */
const MAX_PAUSE_MS = 10 * 60_000;

export type OracleRequest = {
  readonly method: "GET";
  readonly url: string;
  /** Every header sent. Public records keep only Accept and User-Agent. */
  readonly headers: Readonly<Record<string, string>>;
  /** `gh`: sent through the GitHub CLI's existing authentication, so no credential passes through this process. */
  readonly via: "http" | "gh";
};
export type OracleResponse = { readonly status: number; readonly headers: Readonly<Record<string, string>>; readonly body: string };
export type OracleTransport = (request: OracleRequest) => Promise<OracleResponse>;

const json = (ua: string) => ({ accept: "application/json", "user-agent": ua });
const http = (url: string, ua = API_UA): OracleRequest => ({ method: "GET", url, headers: json(ua), via: "http" });
const gh = (path: string): OracleRequest => ({ method: "GET", url: `https://api.github.com/${path}`, headers: { accept: "application/vnd.github+json", "user-agent": "gh-cli" }, via: "gh" });

/** Splits `left/right` at the first (or last) slash. */
function split(id: string, at: "first" | "last"): readonly [string, string] {
  const i = at === "first" ? id.indexOf("/") : id.lastIndexOf("/");
  if (i <= 0 || i === id.length - 1) throw new Error(`entity id ${id} has no two parts`);
  return [id.slice(0, i), id.slice(i + 1)];
}

/** The official API requests that key one entity, by the entity id the screen recorded. */
export function oracleRequests(source: PoolSource, entityId: string): readonly [OracleRequest, ...OracleRequest[]] {
  switch (source) {
    case "shopify": {
      const [domain, handle] = split(entityId, "first");
      return [http(`https://${domain}/products/${handle}.json`, BROWSER_UA)];
    }
    case "appstore":
      return [http(`https://itunes.apple.com/lookup?id=${encodeURIComponent(entityId)}&country=us`)];
    case "npm":
      return [http(`https://registry.npmjs.org/${entityId.replace("/", "%2F")}`)];
    case "steam":
      return [http(`https://store.steampowered.com/api/appdetails?appids=${encodeURIComponent(entityId)}&cc=us&l=english`)];
    case "github":
      return [gh(`repos/${entityId}/releases/latest`), gh(`repos/${entityId}`)];
    case "hn":
      return [http(`https://hacker-news.firebaseio.com/v0/item/${encodeURIComponent(entityId)}.json`)];
    case "crates":
      return [http(`https://crates.io/api/v1/crates/${encodeURIComponent(entityId)}`)];
    case "mastodon": {
      const [domain, status] = split(entityId, "first");
      return [http(`https://${domain}/api/v1/statuses/${encodeURIComponent(status)}`)];
    }
    case "bluesky": {
      const [did, rkey] = split(entityId, "last");
      return [http(`https://public.api.bsky.app/xrpc/app.bsky.feed.getPosts?uris=${encodeURIComponent(`at://${did}/app.bsky.feed.post/${rkey}`)}`)];
    }
    case "huggingface":
      return [http(`https://huggingface.co/api/models/${entityId}`), http("https://huggingface.co/api/tasks")];
    default: {
      const _exhaustive: never = source;
      return _exhaustive;
    }
  }
}

const bsPosts = z.object({ posts: z.array(bsFeed.shape.feed.element.shape.post) });
const parse = <T>(schema: z.ZodType<T>, body: string | undefined): T => schema.parse(JSON.parse(body ?? ""));

/** Every key field the source's parser gives for the responses, in the source's priority order. */
export function parseOracle(source: PoolSource, entityId: string, bodies: readonly string[]): KeyField[] {
  const [a, b] = bodies;
  switch (source) {
    case "shopify":
      return shopifyFields(parse(shopifyProduct, a));
    case "appstore": {
      const [app] = parse(lookup, a).results;
      if (!app) throw new Error("lookup returned no app");
      return appStoreFields(app);
    }
    case "npm":
      return npmFields(parse(npmDoc, a));
    case "steam": {
      const d = parse(steamDetails, a)[entityId];
      if (!d?.success || !d.data) throw new Error("appdetails unsuccessful");
      return steamFields(d.data);
    }
    case "github":
      return gitHubFields(parse(ghRelease, a), parse(ghRepo, b));
    case "hn": {
      const item = parse(hnItem, a);
      if (!item.url) throw new Error("item has no URL");
      return hnFields({ ...item, url: item.url });
    }
    case "crates":
      return cratesFields(parse(crateDoc, a));
    case "mastodon": {
      const s = parse(mStatus, a);
      return mastodonFields(s, new URL(s.url ?? `https://${split(entityId, "first")[0]}`).host);
    }
    case "bluesky": {
      const [post] = parse(bsPosts, a).posts;
      if (!post) throw new Error("post not found");
      return blueskyFields(post);
    }
    case "huggingface":
      return huggingFaceFields(parse(hfModel, a), new Map(Object.entries(parse(hfTasks, b)).map(([tag, t]) => [tag, t.label])));
    default: {
      const _exhaustive: never = source;
      return _exhaustive;
    }
  }
}

/** The values stability compares: every keyed field's value (a set's items sorted), never its display forms. */
export const keyValues = (key: readonly KeyField[]) => key.map((f) => (f.kind === "text-set" ? { name: f.name, items: [...f.items].sort() } : { name: f.name, value: f.value }));
export const keySha256 = (key: readonly KeyField[]) => createHash("sha256").update(JSON.stringify(keyValues(key))).digest("hex");

// ---------- Transport ----------

const execFileP = (file: string, args: readonly string[]) =>
  new Promise<{ stdout: string; failed: boolean }>((resolve, reject) =>
    execFile(file, [...args], { timeout: 30_000, maxBuffer: 20_000_000 }, (error, stdout) => {
      if (error && !stdout) reject(error);
      else resolve({ stdout, failed: error !== null });
    }),
  );

/** Splits `gh api --include` output into status line, headers and body. */
export function parseIncluded(stdout: string): OracleResponse {
  const m = /\r?\n\r?\n/.exec(stdout);
  const head = m ? stdout.slice(0, m.index) : stdout;
  const body = m ? stdout.slice(m.index + m[0].length) : "";
  const [statusLine = "", ...lines] = head.split(/\r?\n/);
  const status = Number(/^HTTP\/[\d.]+\s+(\d{3})/.exec(statusLine)?.[1] ?? 0);
  const headers: Record<string, string> = {};
  for (const line of lines) {
    const i = line.indexOf(":");
    if (i > 0) headers[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
  }
  return { status, headers, body };
}

/**
 * Plain fetch for public APIs; the GitHub CLI, with its existing authentication, for GitHub. Live requests also take
 * the shared per-host gate the page renders use, so a Shopify store or Mastodon server that serves both the page and
 * the API never sees the harness closer than its gap.
 */
export const liveTransport: OracleTransport = async (request) => {
  await waitTurn(new URL(request.url).host);
  if (request.via === "gh") {
    const path = new URL(request.url).pathname.slice(1);
    const { stdout } = await execFileP("gh", ["api", "--include", path]);
    return parseIncluded(stdout);
  }
  const res = await fetch(request.url, { headers: { ...request.headers }, redirect: "follow", signal: AbortSignal.timeout(20_000) });
  return { status: res.status, headers: Object.fromEntries(res.headers.entries()), body: await res.text() };
};

// ---------- Pacing ----------

export type Clock = { readonly now: () => number; readonly sleep: (ms: number) => Promise<void> };
export const realClock: Clock = { now: () => Date.now(), sleep: (ms) => sleepMs(ms) };

/** When a response asks the client to wait: `Retry-After` (seconds or a date), a JSON `backoff`, or GitHub's reset. */
export function pauseUntil(response: OracleResponse, now: number): number | null {
  const waits: number[] = [];
  const retryAfter = response.headers["retry-after"];
  if (retryAfter !== undefined) {
    const seconds = Number(retryAfter);
    const at = Number.isFinite(seconds) ? now + seconds * 1000 : Date.parse(retryAfter);
    if (Number.isFinite(at)) waits.push(at);
  }
  if (response.headers["x-ratelimit-remaining"] === "0") {
    const reset = Number(response.headers["x-ratelimit-reset"]);
    if (Number.isFinite(reset)) waits.push(reset * 1000);
  }
  try {
    const body: unknown = JSON.parse(response.body);
    const backoff = z.object({ backoff: z.number().nonnegative() }).safeParse(body);
    if (backoff.success) waits.push(now + backoff.data.backoff * 1000);
  } catch {
    // Not JSON: no body-level backoff.
  }
  return waits.length ? Math.max(...waits) : null;
}

/** Per-host and per-identical-request gaps, plus pauses a response asked for. */
export class OraclePacer {
  private readonly lastHost = new Map<string, number>();
  private readonly lastRequest = new Map<string, number>();
  private readonly pausedUntil = new Map<string, number>();
  private chain: Promise<unknown> = Promise.resolve();
  private readonly clock: Clock;
  constructor(clock: Clock = realClock) {
    this.clock = clock;
  }

  /** Waits for this request's turn and claims it. Requests are serialized, so turns never interleave. */
  turn(request: OracleRequest, gapMs: number): Promise<void> {
    const next = this.chain.then(async () => {
      const host = new URL(request.url).host;
      const key = `${request.method} ${request.url}`;
      for (;;) {
        const ready = Math.max((this.lastHost.get(host) ?? -Infinity) + gapMs, (this.lastRequest.get(key) ?? -Infinity) + gapMs, this.pausedUntil.get(host) ?? -Infinity);
        const wait = ready - this.clock.now();
        if (wait <= 0) break;
        await this.clock.sleep(wait);
      }
      const now = this.clock.now();
      this.lastHost.set(host, now);
      this.lastRequest.set(key, now);
    });
    this.chain = next.catch(() => undefined);
    return next;
  }

  pause(request: OracleRequest, until: number): void {
    const host = new URL(request.url).host;
    this.pausedUntil.set(host, Math.max(this.pausedUntil.get(host) ?? 0, until));
  }

  pausedFor(request: OracleRequest): number {
    return Math.max(0, (this.pausedUntil.get(new URL(request.url).host) ?? 0) - this.clock.now());
  }
}

// ---------- Records ----------

/** Query parameters that carry credentials in some API (Stack Exchange's `key`, OAuth tokens). */
const CREDENTIAL_PARAMS = /^(?:key|api_key|apikey|access_token|token|client_secret|auth|password)$/i;
const PUBLIC_HEADERS = new Set(["accept", "user-agent"]);

/** The public form of a request: credential parameters replaced, every header but Accept and User-Agent dropped. */
export function sanitizeRequest(request: OracleRequest): { readonly method: "GET"; readonly url: string; readonly headers: Readonly<Record<string, string>>; readonly via: OracleRequest["via"] } {
  const url = new URL(request.url);
  for (const name of [...url.searchParams.keys()]) if (CREDENTIAL_PARAMS.test(name)) url.searchParams.set(name, "[redacted]");
  const headers = Object.fromEntries(Object.entries(request.headers).filter(([k]) => PUBLIC_HEADERS.has(k.toLowerCase())).map(([k, v]) => [k.toLowerCase(), redact(v)]));
  return { method: request.method, url: redact(url.toString()), headers, via: request.via };
}

const KEPT_RESPONSE_HEADERS = ["retry-after", "x-ratelimit-remaining", "x-ratelimit-reset", "content-type"] as const;

export type OraclePhase = "open" | "before" | "after" | "close";

/** Why a request failed in transport. Public records carry only this code; the exception text stays private. */
export type TransportFailure = "timeout" | "network";
/**
 * Why a key fetch failed: a fixed code, never text from the response or the exception, so nothing the API sent
 * (which can echo a credential) reaches a public record. The detail goes to the private oracle directory, redacted.
 */
export type OracleFailure = TransportFailure | `http-${number}` | "parse-error" | "schema-mismatch" | "field-missing" | "backoff-exceeded";

/** A transport exception's code: a timeout (fetch's AbortSignal.timeout, or `gh` killed at its limit) or anything else. */
export function transportFailure(e: unknown): TransportFailure {
  if (!(e instanceof Error)) return "network";
  if (e.name === "TimeoutError" || e.name === "AbortError") return "timeout";
  if ("killed" in e && e.killed === true) return "timeout";
  if ("code" in e && (e.code === "ETIMEDOUT" || e.code === "UND_ERR_CONNECT_TIMEOUT")) return "timeout";
  return "network";
}

/** A parser exception's code: invalid JSON is `parse-error`; a body of the wrong shape is `schema-mismatch`. */
export const parseFailure = (e: unknown): "parse-error" | "schema-mismatch" => (e instanceof SyntaxError ? "parse-error" : "schema-mismatch");

/** An exception's text for the private record only, passed through redact(). */
const privateText = (e: unknown) => redact(e instanceof Error ? `${e.name}: ${e.message}` : String(e));

export type RequestRecord = {
  readonly request: ReturnType<typeof sanitizeRequest>;
  readonly startedAt: string;
  readonly finishedAt: string;
  readonly status: number | null;
  readonly error: TransportFailure | null;
  readonly responseSha256: string | null;
  readonly privatePath: string;
  readonly quota: Readonly<Record<string, string>>;
};

export type OracleFetch =
  | { readonly kind: "ok"; readonly at: string; readonly key: readonly [KeyField, KeyField, KeyField]; readonly keySha256: string; readonly requests: readonly RequestRecord[] }
  | {
      readonly kind: "failed";
      readonly at: string;
      readonly reason: OracleFailure;
      /** Redacted exception or parser text. Written only to the private oracle directory, never to a public file. */
      readonly privateDetail: string | null;
      readonly requests: readonly RequestRecord[];
    };

export type OracleContext = { readonly windowId: string; readonly taskId: string; readonly phase: OraclePhase };

/**
 * Fetches live keys for one run. Private copies go to `<private run dir>/oracle/`; public records to `oracle.jsonl`;
 * full keys, needed later for the stale-content tag, to the private `oracle-keys.jsonl`.
 */
type OracleArgs = {
  readonly storage: Storage;
  readonly transport: OracleTransport;
  readonly clock?: Clock;
  readonly intervalMs?: Readonly<Record<PoolSource, number>>;
  readonly retryMs?: number;
};

export class Oracle {
  private readonly pacer: OraclePacer;
  private readonly args: OracleArgs;
  constructor(args: OracleArgs) {
    this.args = args;
    this.pacer = new OraclePacer(args.clock ?? realClock);
  }

  intervalFor(source: PoolSource): number {
    return (this.args.intervalMs ?? ORACLE_INTERVAL_MS)[source];
  }

  private get clock(): Clock {
    return this.args.clock ?? realClock;
  }

  private async send(source: PoolSource, request: OracleRequest): Promise<{ readonly record: RequestRecord; readonly response: OracleResponse | null; readonly detail: string | null }> {
    await this.pacer.turn(request, this.intervalFor(source));
    const startedAt = new Date().toISOString();
    let response: OracleResponse | null = null;
    let error: TransportFailure | null = null;
    let detail: string | null = null;
    try {
      response = await this.args.transport(request);
    } catch (e) {
      error = transportFailure(e);
      detail = privateText(e);
    }
    const finishedAt = new Date().toISOString();
    const until = response ? pauseUntil(response, this.clock.now()) : null;
    if (until !== null) this.pacer.pause(request, until);
    const dir = join(this.args.storage.privateDirectory, "oracle");
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const name = `${randomUUID()}.json`;
    await writeFile(join(dir, name), JSON.stringify({ request, startedAt, finishedAt, response, error: error === null ? null : { code: error, detail } }), { mode: 0o600 });
    const quota = Object.fromEntries(KEPT_RESPONSE_HEADERS.flatMap((h) => (response?.headers[h] === undefined ? [] : [[h, response.headers[h] ?? ""]])));
    let backoff: number | null = null;
    try {
      backoff = z.object({ backoff: z.number() }).safeParse(JSON.parse(response?.body ?? "")).data?.backoff ?? null;
    } catch {
      backoff = null;
    }
    return {
      detail,
      record: {
        request: sanitizeRequest(request),
        startedAt,
        finishedAt,
        status: response?.status ?? null,
        error,
        responseSha256: response ? createHash("sha256").update(response.body).digest("hex") : null,
        privatePath: `raw-private/${this.args.storage.runId}/oracle/${name}`,
        quota: backoff === null ? quota : { ...quota, backoff: String(backoff) },
      },
      response,
    };
  }

  /** One key fetch: every request for the entity, then the parser, then the task's three fields by name. */
  async fetchOnce({ source, entityId, keyNames }: { source: PoolSource; entityId: string; keyNames: readonly [string, string, string] }): Promise<OracleFetch> {
    const requests: RequestRecord[] = [];
    const bodies: string[] = [];
    for (const request of oracleRequests(source, entityId)) {
      if (this.pacer.pausedFor(request) > MAX_PAUSE_MS) return { kind: "failed", at: new Date().toISOString(), reason: "backoff-exceeded", privateDetail: null, requests };
      const { record, response, detail } = await this.send(source, request);
      requests.push(record);
      if (!response) return { kind: "failed", at: record.finishedAt, reason: record.error ?? "network", privateDetail: detail, requests };
      if (response.status !== 200) return { kind: "failed", at: record.finishedAt, reason: `http-${response.status}`, privateDetail: null, requests };
      bodies.push(response.body);
    }
    const at = requests.at(-1)?.finishedAt ?? new Date().toISOString();
    let fields: KeyField[];
    try {
      fields = parseOracle(source, entityId, bodies);
    } catch (e) {
      return { kind: "failed", at, reason: parseFailure(e), privateDetail: privateText(e), requests };
    }
    const picked = keyNames.map((n) => fields.find((f) => f.name === n));
    const [a, b, c] = picked;
    if (!a || !b || !c) return { kind: "failed", at, reason: "field-missing", privateDetail: `missing: ${keyNames.filter((_, i) => !picked[i]).join(", ")}`, requests };
    const key = [a, b, c] as const;
    return { kind: "ok", at, key, keySha256: keySha256(key), requests };
  }

  /** A fetch with the plan's one retry after 5 seconds. Both attempts are recorded. */
  async fetch(input: { source: PoolSource; entityId: string; keyNames: readonly [string, string, string]; context: OracleContext }): Promise<OracleFetch & { readonly attempts: 1 | 2 }> {
    const first = await this.fetchOnce(input);
    await this.record(input.context, first, 1);
    if (first.kind === "ok") return { ...first, attempts: 1 };
    await this.clock.sleep(this.args.retryMs ?? ORACLE_RETRY_MS);
    const second = await this.fetchOnce(input);
    await this.record(input.context, second, 2);
    return { ...second, attempts: 2 };
  }

  /** A per-provider fetch skipped because the last one is younger than the interval: recorded as skipped, never as a check. */
  async skipped(context: OracleContext, sinceLastMs: number): Promise<void> {
    await this.args.storage.jsonl("oracle.jsonl", { kind: "oracle-skipped", ...context, at: new Date().toISOString(), sinceLastMs: Math.round(sinceLastMs) });
  }

  private async record(context: OracleContext, f: OracleFetch, attempt: 1 | 2): Promise<void> {
    await this.args.storage.jsonl("oracle.jsonl", {
      kind: "oracle-fetch",
      ...context,
      attempt,
      at: f.at,
      outcome: f.kind,
      ...(f.kind === "ok" ? { keySha256: f.keySha256 } : { reason: f.reason }),
      requests: f.requests,
    });
    if (f.kind === "ok") {
      const path = join(this.args.storage.privateDirectory, "oracle-keys.jsonl");
      await writeFile(path, `${JSON.stringify({ ...context, attempt, at: f.at, keySha256: f.keySha256, key: f.key })}\n`, { flag: "a", mode: 0o600 });
    } else if (f.privateDetail !== null) {
      const dir = join(this.args.storage.privateDirectory, "oracle");
      await mkdir(dir, { recursive: true, mode: 0o700 });
      await writeFile(join(dir, "failures.jsonl"), `${JSON.stringify({ ...context, attempt, at: f.at, reason: f.reason, detail: redact(f.privateDetail) })}\n`, { flag: "a", mode: 0o600 });
    }
  }
}
