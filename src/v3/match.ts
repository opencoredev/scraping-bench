// Typed field presence, challenge detection and difficulty labels for v3 screening.
// Presence is decided per field kind against a page's visible text, never by a raw substring.

/**
 * `forms` are the source's preregistered display strings for a field: each is the complete text of one element that
 * shows the value, such as crates.io's `v1.0.229` or the App Store's `Version 586.0.0`. They are built from the key
 * when the key is built and never match a longer text. `variants` (identifiers and text) are alternative answers the
 * source's own page shows as the value, such as Bluesky's server-rendered post text with its link card's URL. A
 * date's `instants` are the timestamps it is the UTC day of: a page shows an instant in the viewer's time zone, so
 * its calendar day in any real zone is also right. Variants and instants never enter the key's hash.
 */
export type KeyField =
  | { readonly kind: "text"; readonly name: string; readonly value: string; readonly variants?: readonly string[]; readonly forms?: readonly string[] }
  | { readonly kind: "identifier"; readonly name: string; readonly value: string; readonly variants?: readonly string[]; readonly forms?: readonly string[] }
  | { readonly kind: "date"; readonly name: string; readonly value: string; readonly instants?: readonly string[]; readonly forms?: readonly string[] }
  | { readonly kind: "text-set"; readonly name: string; readonly items: readonly [string, ...string[]] };

export type Label = "static" | "js" | "protected";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"] as const;

/** Case-folded, NFKC, curly quotes straightened, whitespace collapsed. Punctuation is kept. */
export function foldText(value: string): string {
  return value
    .normalize("NFKC")
    .replace(/[‘’]/gu, "'")
    .replace(/[“”]/gu, '"')
    .replace(/[ \s]+/gu, " ")
    .trim()
    .toLocaleLowerCase("en-US");
}

const WORD = /[\p{L}\p{N}]/u;

/** `needle` occurs in `haystack` with no letter or digit touching either end. */
export function hasBoundedText(haystack: string, needle: string): boolean {
  if (!needle) return false;
  for (let i = haystack.indexOf(needle); i !== -1; i = haystack.indexOf(needle, i + 1)) {
    const before = haystack[i - 1];
    const after = haystack[i + needle.length];
    const startOk = before === undefined || !WORD.test(before) || !WORD.test(needle[0] ?? "");
    const endOk = after === undefined || !WORD.test(after) || !WORD.test(needle.at(-1) ?? "");
    if (startOk && endOk) return true;
  }
  return false;
}

const IDENT_CHAR = /[A-Za-z0-9._+-]/;

/** Exact, case-preserving identifier match bounded by non-identifier characters, so 1.2.3 never matches 1.2.30. */
export function hasIdentifier(haystack: string, value: string): boolean {
  if (!value) return false;
  for (let i = haystack.indexOf(value); i !== -1; i = haystack.indexOf(value, i + 1)) {
    const before = haystack[i - 1];
    let after = haystack[i + value.length];
    // A sentence-ending period after the identifier is not part of it.
    if (after === "." && !IDENT_CHAR.test(haystack[i + value.length + 1] ?? " ")) after = undefined;
    if ((before === undefined || !IDENT_CHAR.test(before)) && (after === undefined || !IDENT_CHAR.test(after))) return true;
  }
  return false;
}

/** Common display forms of an ISO day (YYYY-MM-DD). */
export function dateForms(iso: string): string[] {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return [];
  const [, y, mo, d] = m;
  const month = MONTHS[Number(mo) - 1];
  if (!month || !y || !d) return [];
  const short = month.slice(0, 3);
  const day = String(Number(d));
  return [
    iso,
    `${month} ${day}, ${y}`,
    `${short} ${day}, ${y}`,
    `${day} ${month} ${y}`,
    `${day} ${short} ${y}`,
    `${day} ${short}, ${y}`,
    `${short} ${day} ${y}`,
    `${Number(mo)}/${day}/${y}`,
  ].map(foldText);
}

/**
 * Visible-element presence: some visible element's complete text equals the field value under the field's type.
 * A value that only appears inside a longer element (README prose, a sentence, another item's row) does not count.
 */
/** The element text that shows the field (for a text set, each item's element joined by " | "), or null. */
export function shownAs(field: KeyField, elementTexts: readonly string[]): string | null {
  const find = (forms: readonly string[], fold: (t: string) => string) => elementTexts.find((t) => forms.includes(fold(t))) ?? null;
  switch (field.kind) {
    case "text":
      return find([field.value, ...(field.forms ?? [])].map(foldText), foldText);
    case "identifier":
      return find(identifierForms(field), (t) => t.normalize("NFKC").trim());
    case "date":
      return find([...dateForms(field.value), ...(field.forms ?? []).map(foldText)], foldText);
    case "text-set": {
      const hits = field.items.map((item) => find([foldText(item)], foldText));
      return hits.every((h) => h !== null) ? hits.join(" | ") : null;
    }
    default: {
      const _exhaustive: never = field;
      return _exhaustive;
    }
  }
}

export function isShownAsElement(field: KeyField, elementTexts: readonly string[]): boolean {
  return shownAs(field, elementTexts) !== null;
}

/** Exact strings an identifier may be shown as: the value, its accepted variants and its display forms, NFKC. */
function identifierForms(field: Extract<KeyField, { kind: "identifier" }>): string[] {
  return [field.value, ...(field.variants ?? []), ...(field.forms ?? [])].map((f) => f.normalize("NFKC"));
}

/** Bounded presence anywhere in a text. Used only for the embedded-data diagnostic on raw HTML. */
export function isPresent(field: KeyField, visibleText: string): boolean {
  switch (field.kind) {
    case "text": {
      const text = foldText(visibleText);
      return [field.value, ...(field.forms ?? [])].some((form) => hasBoundedText(text, foldText(form)));
    }
    case "identifier":
      return identifierForms(field).some((v) => hasIdentifier(visibleText.normalize("NFKC"), v));
    case "date": {
      const text = foldText(visibleText);
      return [...dateForms(field.value), ...(field.forms ?? []).map(foldText)].some((form) => hasBoundedText(text, form));
    }
    case "text-set": {
      const text = foldText(visibleText);
      return field.items.every((item) => hasBoundedText(text, foldText(item)));
    }
    default: {
      const _exhaustive: never = field;
      return _exhaustive;
    }
  }
}

export type Challenge = { readonly kind: "none" } | { readonly kind: "challenge"; readonly marker: string };

const INTERSTITIALS: readonly (readonly [string, RegExp])[] = [
  ["cloudflare-just-a-moment", /<title>\s*Just a moment\.\.\.\s*<\/title>/i],
  ["cloudflare-chl", /_cf_chl_opt|\/cdn-cgi\/challenge-platform\//i],
  ["cloudflare-attention", /Attention Required! \| Cloudflare/i],
  ["datadome", /captcha-delivery\.com/i],
  ["perimeterx", /px-captcha|_pxCaptcha/i],
  ["akamai-access-denied", /<title>\s*Access Denied\s*<\/title>[\s\S]*Reference #/i],
];

/** A response is a challenge if a vendor interstitial marker is present, whatever its status. */
export function detectChallenge(response: { readonly status: number; readonly headers: Headers; readonly body: string }): Challenge {
  if (response.headers.get("cf-mitigated")?.toLowerCase() === "challenge") return { kind: "challenge", marker: "cf-mitigated" };
  for (const [marker, pattern] of INTERSTITIALS) if (pattern.test(response.body)) return { kind: "challenge", marker };
  return { kind: "none" };
}

export type Screened =
  | { readonly kind: "admitted"; readonly label: Label; readonly fields: readonly [KeyField, KeyField, KeyField]; readonly embeddedData: readonly string[] }
  | { readonly kind: "excluded"; readonly reason: "reference-unavailable" | "no-js-probe-unavailable" | "fewer-than-3-visible"; readonly visible: readonly string[] };

type Probe = { readonly kind: "ok"; readonly elements: readonly string[] } | { readonly kind: "unavailable" };

/**
 * Picks the first three key fields (in source priority order) shown as visible elements in the JS render, then labels
 * the task: protected if the plain GET was a challenge, static if all three are shown without JavaScript, else js.
 * A failed no-JS probe is inconclusive, never evidence that JavaScript is needed.
 */
export function screen(input: {
  readonly fields: readonly KeyField[];
  readonly plain: Challenge;
  readonly rendered: Probe;
  readonly noJs: (Probe & { readonly kind: "ok"; readonly rawHtml: string }) | { readonly kind: "unavailable" };
}): Screened {
  if (input.rendered.kind === "unavailable") return { kind: "excluded", reason: "reference-unavailable", visible: [] };
  const elements = input.rendered.elements;
  const visible = input.fields.filter((f) => isShownAsElement(f, elements));
  const [a, b, c] = visible;
  if (!a || !b || !c) return { kind: "excluded", reason: "fewer-than-3-visible", visible: visible.map((f) => f.name) };
  const chosen = [a, b, c] as const;
  if (input.plain.kind === "challenge") return { kind: "admitted", label: "protected", fields: chosen, embeddedData: [] };
  const noJs = input.noJs;
  if (noJs.kind === "unavailable") return { kind: "excluded", reason: "no-js-probe-unavailable", visible: visible.map((f) => f.name) };
  const missingNoJs = chosen.filter((f) => !isShownAsElement(f, noJs.elements));
  const embeddedData = missingNoJs.filter((f) => isPresent(f, noJs.rawHtml)).map((f) => f.name);
  return { kind: "admitted", label: missingNoJs.length === 0 ? "static" : "js", fields: chosen, embeddedData };
}
