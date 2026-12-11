// Screens one resolved candidate: robots-checked plain GET, then a no-JS and a JS render of the same final URL, then the
// typed field match and the difficulty label. Shared by the phase 1a checkpoint and the phase 1b screen.
import type { Browser } from "playwright-core";
import { plainGet, render } from "./browse.ts";
import { detectChallenge, screen, shownAs, type Challenge, type Screened } from "./match.ts";
import { checkFinalUrl, type Candidate, type PageCheck, type SourceId } from "./sources.ts";

export type Plain = { readonly status: number; readonly challenge: Challenge; readonly finalUrl: string } | { readonly error: string };

/** What happened to one screened candidate (one with a key). */
export type ScreenOutcome =
  | { readonly kind: "robots-disallowed"; readonly url: string }
  | { readonly kind: "off-entity-page"; readonly reason: Extract<PageCheck, { kind: "off-page" }>["reason"]; readonly finalUrl: string }
  | {
      readonly kind: "screened";
      readonly plain: Plain;
      readonly noJs: string;
      readonly js: string;
      readonly keyFields: readonly string[];
      readonly observations: readonly { readonly field: string; readonly js: string | null; readonly noJs: string | null }[];
      readonly result: Screened;
    };

export type Row = {
  readonly source: SourceId;
  readonly id: string;
  readonly operator: string;
  readonly stack: string;
  readonly pageUrl: string;
  readonly outcome: { readonly kind: "no-key" } | ScreenOutcome;
  readonly keyEvidence: Candidate["keyEvidence"];
};

export async function screenCandidate(browser: Browser, c: Candidate): Promise<ScreenOutcome> {
  const { source } = c;
  let plainChallenge: Challenge = { kind: "none" };
  let plain: Plain;
  try {
    const r = await plainGet(c.pageUrl);
    if ("robotsDisallowed" in r) return { kind: "robots-disallowed", url: r.robotsDisallowed };
    const page = checkFinalUrl({ source, pageUrl: c.pageUrl, finalUrl: r.finalUrl });
    if (page.kind === "off-page") return { kind: "off-entity-page", reason: page.reason, finalUrl: r.finalUrl };
    plainChallenge = detectChallenge(r);
    plain = { status: r.status, challenge: plainChallenge, finalUrl: r.finalUrl };
  } catch (e) {
    plain = { error: e instanceof Error ? e.message : "error" };
  }
  // Render the robots-checked final URL of the plain GET, so the browser starts past every redirect already vetted.
  const target = "finalUrl" in plain ? plain.finalUrl : c.pageUrl;
  const noJs = await render(browser, target, false);
  const js = await render(browser, target, true);
  // A render that lands off the entity page (an age check or another store page) excludes the candidate, never bypassed.
  const offRender = [noJs, js].flatMap((r) => {
    if (r.kind !== "ok") return [];
    const page = checkFinalUrl({ source, pageUrl: c.pageUrl, finalUrl: r.finalUrl });
    return page.kind === "off-page" ? [{ reason: page.reason, finalUrl: r.finalUrl }] : [];
  })[0];
  if (offRender) return { kind: "off-entity-page", ...offRender };
  const result = screen({
    fields: c.fields,
    plain: plainChallenge,
    rendered: js.kind === "ok" ? { kind: "ok", elements: js.elements } : { kind: "unavailable" },
    noJs: noJs.kind === "ok" ? { kind: "ok", elements: noJs.elements, rawHtml: noJs.html } : { kind: "unavailable" },
  });
  return {
    kind: "screened",
    plain,
    noJs: noJs.kind === "ok" ? `ok ${noJs.status} ${noJs.elements.length} elements` : noJs.why,
    js: js.kind === "ok" ? `ok ${js.status} ${js.elements.length} elements` : js.why,
    keyFields: c.fields.map((f) => f.name),
    // Per-field evidence: the element text that matched in each render, or null.
    observations: c.fields.map((f) => ({
      field: f.name,
      js: js.kind === "ok" ? shownAs(f, js.elements) : null,
      noJs: noJs.kind === "ok" ? shownAs(f, noJs.elements) : null,
    })),
    result,
  };
}

/** One line of progress for a screened candidate. */
export function describeOutcome(o: ScreenOutcome): string {
  switch (o.kind) {
    case "robots-disallowed":
      return `robots-disallowed ${o.url}`;
    case "off-entity-page":
      return `off-entity-page ${o.reason}`;
    case "screened":
      return o.result.kind === "admitted" ? o.result.label : o.result.reason;
    default: {
      const _exhaustive: never = o;
      return _exhaustive;
    }
  }
}
