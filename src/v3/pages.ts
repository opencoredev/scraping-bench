// The harness's own look at a task page inside a window: a reference render with JavaScript on, compared with the
// live key by typed agreement (`shownAs`, the screening comparison), and the label probes (plain GET and the no-JS
// render) repeated from screening. Rendered DOMs and extracted values are stored privately; hashes are public.
import type { Browser } from "playwright-core";
import { plainGet as robotsPlainGet, render as robotsRender, type Render } from "./browse.ts";
import { detectChallenge, shownAs, type Challenge, type KeyField, type Label } from "./match.ts";
import type { Storage } from "../run/storage.ts";

export type PlainResult = { readonly kind: "ok"; readonly status: number; readonly challenge: Challenge; readonly finalUrl: string } | { readonly kind: "unavailable"; readonly why: string };

/** How the harness reaches a page. The live one is browse.ts: robots-checked, paced Chromium renders and plain GETs. */
export interface PageAccess {
  render(url: string, javaScript: boolean): Promise<Render>;
  plainGet(url: string): Promise<PlainResult>;
}

export function browserPages(browser: Browser): PageAccess {
  return {
    render: (url, javaScript) => robotsRender(browser, url, javaScript),
    plainGet: async (url) => {
      try {
        const r = await robotsPlainGet(url);
        if ("robotsDisallowed" in r) return { kind: "unavailable", why: `robots-disallowed:${r.robotsDisallowed}` };
        return { kind: "ok", status: r.status, challenge: detectChallenge(r), finalUrl: r.finalUrl };
      } catch (e) {
        return { kind: "unavailable", why: e instanceof Error ? (e.message.split("\n")[0] ?? "error") : "error" };
      }
    },
  };
}

/** One field's typed agreement: the element text that shows the live value, or null. */
export type Agreement = { readonly field: string; readonly shown: string | null };

export type Reference =
  | { readonly kind: "agree"; readonly render: Extract<Render, { kind: "ok" }>; readonly fields: readonly Agreement[] }
  | { readonly kind: "disagree"; readonly render: Extract<Render, { kind: "ok" }>; readonly fields: readonly Agreement[] }
  | { readonly kind: "unavailable"; readonly why: string };

/** Typed agreement on a loaded render: every keyed field must be shown as a visible element's complete text. */
export function compare(render: Extract<Render, { kind: "ok" }>, key: readonly KeyField[]): Reference {
  const fields = key.map((f) => ({ field: f.name, shown: shownAs(f, render.elements) }));
  return { kind: fields.every((f) => f.shown !== null) ? "agree" : "disagree", render, fields };
}

/** The reference render with the plan's retry: a failed or challenged render is retried once after `retryMs`. */
export async function referenceRender({ pages, url, key, retryMs, sleep }: { pages: PageAccess; url: string; key: readonly KeyField[]; retryMs: number; sleep: (ms: number) => Promise<void> }): Promise<{ readonly reference: Reference; readonly tries: 1 | 2 }> {
  const first = await pages.render(url, true);
  if (first.kind === "ok") return { reference: compare(first, key), tries: 1 };
  await sleep(retryMs);
  const second = await pages.render(url, true);
  return { reference: second.kind === "ok" ? compare(second, key) : { kind: "unavailable", why: second.why }, tries: 2 };
}

export type Probe = {
  readonly plain: string;
  readonly noJs: string;
  /** The label the probes give, or null when they are inconclusive (a failed plain GET or no-JS render). */
  readonly label: Label | null;
};

/**
 * The screening label rule on live probes: `protected` if the plain GET is a challenge, `static` if every field is
 * shown without JavaScript, else `js`. A failed probe is inconclusive, never evidence of a label.
 */
export function probeLabel({ plain, noJs, key }: { plain: PlainResult; noJs: Render; key: readonly KeyField[] }): Label | null {
  if (plain.kind === "unavailable") return null;
  if (plain.challenge.kind === "challenge") return "protected";
  if (noJs.kind !== "ok") return null;
  return key.every((f) => shownAs(f, noJs.elements) !== null) ? "static" : "js";
}

export async function probe({ pages, url, key }: { pages: PageAccess; url: string; key: readonly KeyField[] }): Promise<Probe & { readonly noJsRender: Render }> {
  const plain = await pages.plainGet(url);
  const noJs = await pages.render(url, false);
  return {
    plain: plain.kind === "ok" ? `ok ${plain.status}${plain.challenge.kind === "challenge" ? ` challenge:${plain.challenge.marker}` : ""}` : plain.why,
    noJs: noJs.kind === "ok" ? `ok ${noJs.status} ${noJs.elements.length} elements` : noJs.why,
    label: probeLabel({ plain, noJs, key }),
    noJsRender: noJs,
  };
}

/** Stores a render's DOM, text and extracted values privately; returns the hash and path for the public record. */
export async function storeRender(storage: Storage, value: { readonly phase: string; readonly mode: "js" | "no-js"; readonly render: Render; readonly fields: readonly Agreement[] }) {
  return storage.privateBody({ at: new Date().toISOString(), ...value });
}
