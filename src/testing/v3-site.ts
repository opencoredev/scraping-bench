// A local fake oracle API and page server for v3 window tests. It answers only routes under a random prefix (other
// processes on a shared host probe localhost ports), and maps each real oracle or page URL to a mutable entry, so a
// test can change a key, a page or a challenge between fetches.
import { createServer, type Server } from "node:http";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import type { Render } from "../v3/browse.ts";
import { detectChallenge } from "../v3/match.ts";
import type { OracleRequest, OracleResponse, OracleTransport } from "../v3/oracle.ts";
import type { PageAccess, PlainResult } from "../v3/pages.ts";

export type FakeOracleEntry = { status: number; body: string; headers?: Record<string, string> };
export type FakePage = {
  /** Element texts with JavaScript on. */
  js: string[];
  /** Element texts with JavaScript off. */
  noJs: string[];
  /** The plain GET and every render answer with a Cloudflare interstitial. */
  challenge?: boolean;
  /** Renders fail outright (a timeout, a crash). */
  down?: boolean;
};

const CHALLENGE = "<html><head><title>Just a moment...</title></head><body>_cf_chl_opt</body></html>";
const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");

export type FakeSite = {
  readonly base: string;
  readonly oracle: Map<string, FakeOracleEntry>;
  readonly pages: Map<string, FakePage>;
  /** Real URLs the oracle was asked for, in order. */
  readonly oracleHits: string[];
  /** Page requests: `${mode} ${url}`. */
  readonly pageHits: string[];
  /** Requests outside the prefix, answered 404. */
  readonly strays: () => number;
  readonly transport: OracleTransport;
  readonly pageAccess: PageAccess;
  close(): Promise<void>;
};

export async function fakeSite(): Promise<FakeSite> {
  const prefix = `/${randomUUID()}`;
  const oracle = new Map<string, FakeOracleEntry>();
  const pages = new Map<string, FakePage>();
  const oracleHits: string[] = [];
  const pageHits: string[] = [];
  let strays = 0;
  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://local");
    if (req.method !== "GET" || !url.pathname.startsWith(`${prefix}/`)) {
      strays++;
      req.resume();
      res.writeHead(404).end();
      return;
    }
    const target = url.searchParams.get("u") ?? "";
    if (url.pathname === `${prefix}/oracle`) {
      oracleHits.push(target);
      const entry = oracle.get(target);
      if (!entry) return res.writeHead(404, { "content-type": "application/json" }).end("{}");
      return res.writeHead(entry.status, { "content-type": "application/json", ...entry.headers }).end(entry.body);
    }
    if (url.pathname === `${prefix}/page`) {
      const mode = url.searchParams.get("mode") ?? "plain";
      pageHits.push(`${mode} ${target}`);
      const page = pages.get(target);
      if (!page) return res.writeHead(404).end();
      if (page.challenge) return res.writeHead(403, { "content-type": "text/html" }).end(CHALLENGE);
      const texts = mode === "js" ? page.js : page.noJs;
      return res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><body>${texts.map((t) => `<div>${escape(t)}</div>`).join("")}</body>`);
    }
    strays++;
    res.writeHead(404).end();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("no address");
  const base = `http://127.0.0.1:${address.port}${prefix}`;

  const transport: OracleTransport = async (request: OracleRequest): Promise<OracleResponse> => {
    const res = await fetch(`${base}/oracle?u=${encodeURIComponent(request.url)}`);
    return { status: res.status, headers: Object.fromEntries(res.headers.entries()), body: await res.text() };
  };
  const get = async (url: string, mode: "plain" | "js" | "nojs") => {
    const res = await fetch(`${base}/page?mode=${mode}&u=${encodeURIComponent(url)}`);
    return { status: res.status, headers: res.headers, body: await res.text() };
  };
  const elements = (html: string) => [...html.matchAll(/<div>([^<]*)<\/div>/g)].map((m) => (m[1] ?? "").replace(/&lt;/g, "<").replace(/&amp;/g, "&"));
  const pageAccess: PageAccess = {
    render: async (url, javaScript): Promise<Render> => {
      if (pages.get(url)?.down) return { kind: "unavailable", why: "net::ERR_TIMED_OUT" };
      const r = await get(url, javaScript ? "js" : "nojs");
      const challenge = detectChallenge(r);
      if (challenge.kind === "challenge") return { kind: "unavailable", why: `challenge:${challenge.marker}` };
      if (r.status >= 400) return { kind: "unavailable", why: `http:${r.status}` };
      const els = elements(r.body);
      return { kind: "ok", status: r.status, elements: els, html: r.body, text: els.join("\n"), finalUrl: url, blockedSubframes: [] };
    },
    plainGet: async (url): Promise<PlainResult> => {
      const r = await get(url, "plain");
      return { kind: "ok", status: r.status, challenge: detectChallenge(r), finalUrl: url };
    },
  };
  return {
    base,
    oracle,
    pages,
    oracleHits,
    pageHits,
    strays: () => strays,
    transport,
    pageAccess,
    close: async () => {
      server.closeAllConnections();
      server.close();
      await once(server, "close");
    },
  };
}
