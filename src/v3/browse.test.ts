import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { launchBrowser, plainGet, render } from "./browse.ts";
import { raiseHostGap } from "./sources.ts";

/** Answers only its own routes, so stray requests to the port can't be mistaken for the browser's. */
function site(opts: { robotsStatus?: number } = {}) {
  const fetched: string[] = [];
  const arrivals: { readonly path: string; readonly at: number }[] = [];
  const server = createServer((req, res) => {
    const path = req.url ?? "";
    fetched.push(`${req.headers.host ?? ""}${path}`);
    arrivals.push({ path, at: Date.now() });
    const html = (body: string) => res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><body>${body}</body>`);
    const port = (server.address() as AddressInfo).port;
    if (path === "/robots.txt") {
      if (opts.robotsStatus) return res.writeHead(opts.robotsStatus).end();
      return res.writeHead(200, { "content-type": "text/plain" }).end("User-agent: *\nDisallow: /private\n");
    }
    // Cross-site frames: localhost and 127.0.0.1 are different sites served by the same process.
    if (path === "/with-frame") return html(`<div>Version 1.2.3</div><iframe src="http://localhost:${port}/private/frame"></iframe>`);
    if (path === "/with-nav-frame") return html(`<div>Version 1.2.3</div><iframe src="http://localhost:${port}/frame-nav"></iframe>`);
    if (path === "/frame-nav") return html(`<p>frame</p><script>setTimeout(() => location.href = "/private/frame-later", 50)</script>`);
    if (path === "/paced") return res.writeHead(302, { location: "/ok" }).end();
    if (path === "/start") return res.writeHead(302, { location: "/hop" }).end();
    if (path === "/hop") return res.writeHead(302, { location: "/private/page" }).end();
    if (path === "/js-nav") return html(`<div>Allowed</div><script>setTimeout(() => location.href = "/private/later", 50)</script>`);
    if (path === "/ok") return html("<div>Version 1.2.3</div>");
    if (path === "/popup") return html(`<div>Version 1.2.3</div><script>window.open("/private/popup")</script>`);
    if (path.startsWith("/private")) return html("<div>Secret 9.9.9</div>");
    res.writeHead(404).end();
  });
  return new Promise<{ base: string; fetched: string[]; arrivals: typeof arrivals; close: () => Promise<void> }>((resolve) =>
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as AddressInfo;
      resolve({ base: `http://127.0.0.1:${port}`, fetched, arrivals, close: () => new Promise((r) => server.close(() => r())) });
    }),
  );
}

test("renders never send a disallowed document request, across redirect hops and later navigations", async () => {
  const s = await site();
  const browser = await launchBrowser();
  try {
    const multihop = await render(browser, `${s.base}/start`, true);
    assert.deepEqual(multihop, { kind: "unavailable", why: `robots-disallowed:${s.base}/private/page` });
    const later = await render(browser, `${s.base}/js-nav`, true);
    assert.deepEqual(later, { kind: "unavailable", why: `robots-disallowed:${s.base}/private/later` });
    const ok = await render(browser, `${s.base}/ok`, true);
    assert.equal(ok.kind === "ok" && ok.elements.includes("Version 1.2.3"), true);
    assert.equal(s.fetched.some((p) => p.includes("/private")), false);
  } finally {
    await browser.close();
    await s.close();
  }
});

test("document requests to one host are spaced by its gap, even when the first is held up before dispatch", async () => {
  const s = await site();
  const browser = await launchBrowser();
  const gapMs = 1500;
  raiseHostGap(new URL(s.base).host, gapMs);
  // Holding the first robots answer for 1.4 s stands in for slow setup: a turn claimed before that wait would let the
  // redirect go out right after the first request. robots allows everything, so no robots.txt fetch is involved.
  let calls = 0;
  const slowFirst = async () => {
    if (calls++ === 0) await new Promise((r) => setTimeout(r, 1400));
    return true;
  };
  try {
    const r = await render(browser, `${s.base}/paced`, true, slowFirst);
    assert.equal(r.kind === "ok" && r.finalUrl, `${s.base}/ok`);
    const docs = s.arrivals.filter((a) => a.path === "/paced" || a.path === "/ok");
    assert.deepEqual(docs.map((a) => a.path), ["/paced", "/ok"]);
    const [first, second] = docs;
    assert.ok(first && second);
    assert.ok(second.at - first.at >= gapMs - 50, `requests ${second.at - first.at} ms apart, gap ${gapMs}`);
    // A second render of the same host waits for the gap after the last request of the first.
    const again = await render(browser, `${s.base}/ok`, true, async () => true);
    assert.equal(again.kind, "ok");
    const third = s.arrivals.filter((a) => a.path === "/ok")[1];
    assert.ok(third && third.at - second.at >= gapMs - 50, `next render ${third ? third.at - second.at : "?"} ms after the previous request`);
  } finally {
    await browser.close();
    await s.close();
  }
});

test("cross-site iframes are checked too: a disallowed frame request is never sent, and the page still renders", async () => {
  const s = await site();
  const port = new URL(s.base).port;
  // a-site.test and b-site.test are separate sites resolved to the local server; robots here mirrors its robots.txt.
  const browser = await launchBrowser(["--host-resolver-rules=MAP *.test 127.0.0.1"]);
  const robots = async (u: string) => !new URL(u).pathname.startsWith("/private");
  try {
    const direct = await render(browser, `http://a-site.test:${port}/with-frame`, true, robots);
    assert.deepEqual(direct.kind === "ok" && direct.blockedSubframes, [`http://localhost:${port}/private/frame`]);
    const later = await render(browser, `http://a-site.test:${port}/with-nav-frame`, true, robots);
    assert.deepEqual(later.kind === "ok" && later.blockedSubframes, [`http://localhost:${port}/private/frame-later`]);
    assert.equal(s.fetched.some((p) => p.includes("/private")), false);
  } finally {
    await browser.close();
    await s.close();
  }
});

test("a page can't open a popup that requests a disallowed document", async () => {
  const s = await site();
  const browser = await launchBrowser();
  try {
    const r = await render(browser, `${s.base}/popup`, true);
    assert.equal(r.kind, "ok");
    assert.equal(s.fetched.some((p) => p.includes("/private")), false);
  } finally {
    await browser.close();
    await s.close();
  }
});

test("a failed robots.txt fetch disallows the whole origin", async () => {
  const s = await site({ robotsStatus: 503 });
  const browser = await launchBrowser();
  try {
    assert.deepEqual(await render(browser, `${s.base}/ok`, true), { kind: "unavailable", why: `robots-disallowed:${s.base}/ok` });
    assert.deepEqual(await plainGet(`${s.base}/ok`), { robotsDisallowed: `${s.base}/ok` });
    assert.equal(s.fetched.some((p) => p.endsWith("/ok")), false);
  } finally {
    await browser.close();
    await s.close();
  }
});

test("the plain GET stops at the first disallowed redirect hop without requesting it", async () => {
  const s = await site();
  try {
    assert.deepEqual(await plainGet(`${s.base}/start`), { robotsDisallowed: `${s.base}/private/page` });
    assert.equal(s.fetched.some((p) => p.includes("/private")), false);
  } finally {
    await s.close();
  }
});
