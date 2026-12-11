import type { ExpectedField, FieldVerdict, IdentifierCase, ToolData } from "../core/types.ts";
import { canonicalUrl, gradeField, normalizeIdentifier, normalizeText } from "../grade/index.ts";

/**
 * How raw presence treats a `url-set` field in page text. `set-grade` (v2) grades every URL in the text as the answer
 * set, so precision counts; `membership` (v3) asks only whether each expected URL is among the text's canonical URLs,
 * because a real page also links elsewhere.
 */
export type RawRules = {
  readonly urlPresence: "set-grade" | "membership";
  /**
   * `verbatim` (v2) searches the text as returned. `page-forms` (v3) also searches it with every markdown link reduced
   * to its link text, so `[Apache-2.0](…) OR [MIT](…)` shows `Apache-2.0 OR MIT`, and also reads a date at the start
   * of an ISO timestamp (`2026-04-08T08:33:34Z`) and in the `9 Nov, 2026` form. It only adds ways to find a value
   * the page shows; it never relaxes a comparison.
   */
  readonly pageForms: "verbatim" | "page-forms";
};
export const V2_RAW_RULES: RawRules = { urlPresence: "set-grade", pageForms: "verbatim" };
export const V3_RAW_RULES: RawRules = { urlPresence: "membership", pageForms: "page-forms" };

/** Markdown links and images reduced to their link text: `[text](url)` and `![alt](src)` become `text` and `alt`. */
export function markdownLinkText(text: string): string {
  return text.replace(/!?\[([^\]\n]*)\]\([^)\s]*(?:\s+"[^"\n]*")?\)/gu, "$1");
}

const DATE_PATTERNS = {
  verbatim: /\b\d{4}[-/]\d{1,2}[-/]\d{1,2}\b|\b\d{1,2}\/\d{1,2}\/\d{4}\b|\b[A-Za-z]+ \d{1,2},? \d{4}\b|\b\d{1,2} [A-Za-z]+ \d{4}\b/g,
  "page-forms": /\b\d{4}[-/]\d{1,2}[-/]\d{1,2}(?:\b|(?=T\d))|\b\d{1,2}\/\d{1,2}\/\d{4}\b|\b[A-Za-z]+ \d{1,2},? \d{4}\b|\b\d{1,2} [A-Za-z]+,? \d{4}\b/g,
} as const;

/** Letters, digits, combining marks and `.`, `-`, `_`, `+` continue an identifier; anything else bounds it. */
const IDENTIFIER_CHAR = /[\p{L}\p{N}\p{M}._+-]/u;
const continues = (ch: string | undefined) => ch !== undefined && IDENTIFIER_CHAR.test(ch);

/** Text folded the way the rule folds an identifier, so a folded needle can be searched for in it. */
function foldForRule(text: string, rule: IdentifierCase): string {
  const nfkc = text.normalize("NFKC");
  switch (rule) {
    case "sensitive":
      return nfkc;
    case "insensitive":
      return nfkc.toLowerCase();
    case "spdx":
      return nfkc.split(/(\s+|[()])/u).map((t) => (/^\s*$/u.test(t) ? t : normalizeIdentifier(t, rule))).join("");
    default: {
      const _exhaustive: never = rule;
      return _exhaustive;
    }
  }
}

/**
 * Whether `value` occurs in `text` as a whole identifier: the characters on each side are the start, the end, or a
 * non-identifier character, so `1.2.3` is not found in `1.2.30` or `v1.2.3-beta`. A `.` right after the value counts
 * as a boundary only when it ends a sentence (nothing identifier-like follows it).
 */
export function identifierOccurs(text: string, value: string, rule: IdentifierCase): boolean {
  const needle = normalizeIdentifier(value, rule);
  if (!needle) return false;
  const hay = foldForRule(text, rule);
  for (let i = hay.indexOf(needle); i !== -1; i = hay.indexOf(needle, i + 1)) {
    const end = i + needle.length;
    const after = hay[end] === "." && !continues(hay[end + 1]) ? undefined : hay[end];
    if (!continues(hay[i - 1]) && !continues(after)) return true;
  }
  return false;
}

const SCHEME_URL = /https?:\/\/[^\s<>"\])]+/g;
/**
 * A scheme-less link: the whole token, host plus optional port, then path, query and fragment, so `example.org?x=1`
 * is never cut to `example.org`. The host may not run on into identifier characters, so no prefix of a longer token
 * is taken for a host.
 */
const BARE_URL = /(?<![\p{L}\p{N}@./:-])(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}(?::\d{1,5})?(?![\p{L}\p{N}\p{M}_-])(?:[/?#][^\s<>"\])]*)?/giu;

/** Canonical URLs a text names, with and without a sentence-ending punctuation mark; scheme-less `host[:port][/path][?query]` counts. */
export function canonicalUrlsIn(text: string): ReadonlySet<string> {
  const out = new Set<string>();
  for (const raw of [...(text.match(SCHEME_URL) ?? []), ...(text.match(BARE_URL) ?? [])])
    for (const candidate of [raw, raw.replace(/[.,;:!?'*]+$/u, "")]) {
      const url = canonicalUrl(candidate);
      if (url !== null) out.add(url);
    }
  return out;
}

export function containsValue(
  field: ExpectedField,
  text: string,
  rules: RawRules = V2_RAW_RULES,
): boolean | null {
  if (rules.pageForms === "page-forms") {
    const found = containsIn(field, text, rules);
    if (found !== false) return found;
    const linkText = markdownLinkText(text);
    return linkText === text ? found : containsIn(field, linkText, rules);
  }
  return containsIn(field, text, rules);
}

function containsIn(
  field: ExpectedField,
  text: string,
  rules: RawRules,
): boolean | null {
  switch (field.kind) {
    case "none":
      return null; // Absence of an answer cannot be proved by a bag of text.
    case "text":
      return field.accept.some((v) =>
        ` ${normalizeText(text)} `.includes(` ${normalizeText(v)} `),
      );
    case "text-set":
      if (field.items.some(v => v.includes(" | "))) return null;
      return field.items.every((v) =>
        ` ${normalizeText(text)} `.includes(` ${normalizeText(v)} `),
      );
    case "url-set": {
      if (rules.urlPresence === "membership") {
        const targets = field.urls.map(canonicalUrl);
        const found = canonicalUrlsIn(text);
        return targets.length > 0 && targets.every((t) => t !== null && found.has(t));
      }
      const urls = text.match(/https?:\/\/[^\s<>"\])]+/g) ?? [];
      return gradeField(field, urls).pass;
    }
    case "identifier":
      return [...field.accept, ...field.forms].some((v) => identifierOccurs(text, v, field.caseRule));
    case "number":
      return (
        text.match(
          /(?:\(?[+-]?[\p{Sc}]?\s*\d[\d,]*(?:\.\d+)?(?:\s*(?:billion|million|thousand|[KMB])(?![a-z]))?\)?)/giu,
        ) ?? []
      ).some((v) => gradeField(field, v.trim()).pass);
    case "version":
      return (
        text.match(
          /\bv?\d+(?:\.\d+){0,2}(?:-[\da-z.-]+)?(?:\+[\da-z.-]+)?\b/gi,
        ) ?? []
      ).some((v) => gradeField(field, v).pass);
    case "date":
      return (text.match(DATE_PATTERNS[rules.pageForms]) ?? []).some((v) => gradeField(field, rules.pageForms === "page-forms" ? v.replace(/^(\d{1,2} [A-Za-z]+),/u, "$1") : v).pass);
    default: {
      const exhaustive: never = field;
      return exhaustive;
    }
  }
}
export function rawApplicable(
  expected: readonly ExpectedField[],
  track: ToolData["track"],
): boolean {
  return expected.every(
    (f) => f.kind !== "none" && !(f.kind === "text-set" && f.items.some(v => v.includes(" | "))) && (track !== "map" || f.kind === "url-set"),
  );
}
export function gradeRaw(
  expected: readonly ExpectedField[],
  data: ToolData,
  rules: RawRules = V2_RAW_RULES,
): { applicability: "graded" | "n/a"; fields: FieldVerdict[] } {
  const text =
    data.track === "scrape"
      ? data.markdown
      : data.track === "search"
        ? data.hits
            .map((h) => `${h.title}\n${h.snippet}\n${h.content ?? ""}`)
            .join("\n")
        : data.track === "crawl"
          ? data.pages.map((p) => p.markdown).join("\n")
          : "";
  const urls =
    data.track === "search"
      ? data.hits.map((h) => h.url)
      : data.track === "map"
        ? data.urls
        : data.track === "crawl"
          ? data.pages.map((p) => p.url)
          : null;
  let applicable = rawApplicable(expected, data.track);
  const fields = expected.map((field) => {
    const pass =
      field.kind === "url-set" && urls
        ? gradeField(
            data.track === "search" ? { ...field, minPrecision: 0 } : field,
            urls,
          ).pass
        : data.track === "map"
          ? null
          : containsValue(field, text, rules);
    if (pass === null) applicable = false;
    return {
      name: field.name,
      pass: pass ?? false,
      got: null,
      note:
        pass === null
          ? "n/a: raw output cannot establish this field"
          : "raw evidence check",
    };
  });
  return { applicability: applicable ? "graded" : "n/a", fields };
}
export { canonicalUrl };
