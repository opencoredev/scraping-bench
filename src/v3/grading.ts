// v3 grading: screening keys become graded fields, and the gradability gate proves each field's grader accepts the
// key and its preregistered variants and rejects deliberately wrong values and identifier punctuation collisions.
import type { ExpectedField, IdentifierCase } from "../core/types.ts";
import { gradeField, normalizeIdentifier, normalizeText } from "../grade/index.ts";
import { containsValue, V3_RAW_RULES } from "../raw/index.ts";
import type { KeyField } from "./match.ts";
import type { PoolSource } from "./pool.ts";

/**
 * Identifier fields whose case is folded, each with the source's own documentation. Every other identifier field is
 * case-sensitive: Shopify SKUs, Mastodon and HN user names, App Store, crates.io and npm versions, GitHub tags and
 * Hugging Face license tags.
 */
export const CASE_RULES: readonly { readonly source: PoolSource; readonly field: string; readonly rule: Exclude<IdentifierCase, "sensitive">; readonly documentedBy: string }[] = [
  { source: "bluesky", field: "handle", rule: "insensitive", documentedBy: "AT Protocol handle spec: handles are case-insensitive and normalized to lowercase" },
  { source: "github", field: "license", rule: "spdx", documentedBy: "keyed by license.spdx_id; SPDX license expressions annex: ids match case-insensitively, operators case-sensitively" },
  { source: "npm", field: "license", rule: "spdx", documentedBy: "npm documents the license field as an SPDX expression" },
  { source: "crates", field: "license", rule: "spdx", documentedBy: "crates.io documents the license field as an SPDX 2.1 expression" },
];

export const caseRuleFor = (source: PoolSource, field: string): IdentifierCase =>
  CASE_RULES.find((r) => r.source === source && r.field === field)?.rule ?? "sensitive";

/** The expected-field kinds a v3 screening key becomes. */
export type V3Field = Extract<ExpectedField, { readonly kind: KeyField["kind"] }>;

/** Real-world UTC offsets run from -12:00 to +14:00. */
const ZONE_RANGE_MS = { behind: 12 * 3_600_000, ahead: 14 * 3_600_000 } as const;
const isoDayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Every calendar day an instant falls on in some real time zone, in order: its UTC day and one or both neighbours. */
export function zoneDays(instant: string): readonly string[] {
  const t = Date.parse(instant);
  if (Number.isNaN(t)) return [];
  return [...new Set([isoDayOf(t - ZONE_RANGE_MS.behind), isoDayOf(t), isoDayOf(t + ZONE_RANGE_MS.ahead)])];
}

/** The graded form of a screening key: text, date and text-set keep their kinds; identifiers get the case rule. */
export function toExpected(source: PoolSource, field: KeyField): V3Field {
  switch (field.kind) {
    case "text":
      return { kind: "text", name: field.name, accept: [field.value, ...(field.variants ?? [])] };
    case "identifier":
      return { kind: "identifier", name: field.name, accept: [field.value, ...(field.variants ?? [])], caseRule: caseRuleFor(source, field.name), forms: field.forms ?? [] };
    case "date": {
      const otherDays = [...new Set((field.instants ?? []).flatMap(zoneDays))].filter((d) => d !== field.value).sort();
      return { kind: "date", name: field.name, value: field.value, ...(otherDays.length > 0 ? { otherDays } : {}) };
    }
    case "text-set":
      return { kind: "text-set", name: field.name, items: field.items };
    default: {
      const _exhaustive: never = field;
      return _exhaustive;
    }
  }
}

/** Each check grades one answer and states the verdict the grader must give it. */
export type Check = {
  readonly check: "canonical" | "variant" | "wrong" | "collision" | "non-vacuous" | "raw-form" | "raw-wrong";
  readonly answer: unknown;
  readonly mustPass: boolean;
  readonly passed: boolean;
};

/** Changes the last letter or digit to a different one of the same class, so the answer is wrong but close. */
function nudgeLast(value: string): string {
  const chars = [...value];
  for (let i = chars.length - 1; i >= 0; i--) {
    const c = chars[i] ?? "";
    const next = /\d/u.test(c) ? String((Number(c) + 1) % 10) : /[a-y]/u.test(c) || /[A-Y]/u.test(c) ? String.fromCharCode(c.charCodeAt(0) + 1) : /[zZ]/u.test(c) ? (c === "z" ? "a" : "A") : /\p{L}/u.test(c) ? "x" : null;
    if (next !== null) return [...chars.slice(0, i), next, ...chars.slice(i + 1)].join("");
  }
  return `${value}x`;
}

const nextDay = (iso: string) => new Date(Date.parse(`${iso}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/** Deliberately wrong answers for a field: one per field, and for a set also one with an extra item. */
export function wrongAnswers(field: V3Field): readonly { readonly answer: unknown; readonly rawShouldFail: boolean }[] {
  switch (field.kind) {
    case "text":
      return [{ answer: nudgeLast(field.accept[0]), rawShouldFail: true }];
    case "identifier":
      return [{ answer: nudgeLast(field.accept[0]), rawShouldFail: true }];
    case "date": {
      // The day after the latest accepted day, so a key that also accepts an instant's next day is still tested.
      const latest = [field.value, ...(field.otherDays ?? [])].sort().at(-1) ?? field.value;
      return [{ answer: nextDay(latest), rawShouldFail: true }];
    }
    case "text-set": {
      const items = field.items;
      const missing = items.length > 1 ? items.slice(0, -1) : [nudgeLast(items[0] ?? "")];
      return [
        { answer: missing, rawShouldFail: true },
        { answer: [...items, "Unlisted"], rawShouldFail: false }, // raw presence needs no precision
      ];
    }
    default: {
      const _exhaustive: never = field;
      return _exhaustive;
    }
  }
}

const SEPARATORS = [".", "-", "_"] as const;

/**
 * Punctuation collisions of an identifier: each separator swapped for each other one or dropped, plus a trailing digit
 * when the value ends in one (`1.2.3` vs `1.2.30`). Collisions equal to an accepted value under the rule are skipped.
 */
export function collisions(field: Extract<V3Field, { kind: "identifier" }>): readonly string[] {
  const accepted = new Set(field.accept.map((a) => normalizeIdentifier(a, field.caseRule)));
  const out = new Set<string>();
  for (const value of field.accept) {
    [...value].forEach((ch, i) => {
      if (!SEPARATORS.some((s) => s === ch)) return;
      for (const replacement of [...SEPARATORS.filter((s) => s !== ch), ""]) out.add(value.slice(0, i) + replacement + value.slice(i + 1));
    });
    if (/\d$/u.test(value)) out.add(`${value}0`);
  }
  return [...out].filter((c) => !accepted.has(normalizeIdentifier(c, field.caseRule)));
}

/** What a page text showing the field looks like: its display forms, else the value itself. */
function shownTexts(key: KeyField): readonly string[] {
  switch (key.kind) {
    case "text":
    case "identifier":
    case "date":
      return key.forms?.length ? key.forms : [key.value];
    case "text-set":
      return [key.items.join("\n")];
    default: {
      const _exhaustive: never = key;
      return _exhaustive;
    }
  }
}

const asRawText = (answer: unknown) => (Array.isArray(answer) ? answer.join("\n") : String(answer));

export type FieldGate = {
  readonly name: string;
  readonly kind: V3Field["kind"];
  readonly caseRule: IdentifierCase | null;
  readonly checks: readonly Check[];
  readonly pass: boolean;
  /** Display forms the agent's grader would reject if copied verbatim. Information for the instruction, not a failure. */
  readonly formsNotAccepted: readonly string[];
};

/** Runs every gradability check for one screening key under the v3 grader and raw presence rules. */
export function gateField(source: PoolSource, key: KeyField): FieldGate {
  const field = toExpected(source, key);
  const checks: Check[] = [];
  const grade = (check: Check["check"], answer: unknown, mustPass: boolean) => checks.push({ check, answer, mustPass, passed: gradeField(field, answer).pass });
  const raw = (check: Check["check"], text: string, mustPass: boolean) => checks.push({ check, answer: text, mustPass, passed: containsValue(field, text, V3_RAW_RULES) === true });

  switch (field.kind) {
    case "text":
      grade("canonical", field.accept[0], true);
      for (const v of field.accept.slice(1)) grade("variant", v, true);
      checks.push({ check: "non-vacuous", answer: field.accept[0], mustPass: true, passed: normalizeText(field.accept[0]) !== "" });
      break;
    case "identifier":
      grade("canonical", field.accept[0], true);
      for (const v of field.accept.slice(1)) grade("variant", v, true);
      checks.push({ check: "non-vacuous", answer: field.accept[0], mustPass: true, passed: field.accept.every((a) => normalizeIdentifier(a, field.caseRule) !== "") });
      for (const c of collisions(field)) grade("collision", c, false);
      break;
    case "date":
      grade("canonical", field.value, true);
      for (const d of field.otherDays ?? []) grade("variant", d, true);
      break;
    case "text-set":
      grade("canonical", [...field.items], true);
      checks.push({ check: "non-vacuous", answer: field.items, mustPass: true, passed: field.items.every((i) => normalizeText(i) !== "") });
      break;
    default: {
      const _exhaustive: never = field;
      return _exhaustive;
    }
  }
  for (const w of wrongAnswers(field)) {
    grade("wrong", w.answer, false);
    if (w.rawShouldFail) raw("raw-wrong", asRawText(w.answer), false);
  }
  for (const text of shownTexts(key)) raw("raw-form", text, true);
  const formsNotAccepted = (key.kind === "text-set" ? [] : (key.forms ?? [])).filter((f) => !gradeField(field, f).pass);
  return {
    name: field.name,
    kind: field.kind,
    caseRule: field.kind === "identifier" ? field.caseRule : null,
    checks,
    pass: checks.every((c) => c.passed === c.mustPass),
    formsNotAccepted,
  };
}
