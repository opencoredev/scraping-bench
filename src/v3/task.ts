// A v3 task as the harness receives it, and the bounds that make the derived model allowance a real upper bound.
// Phase 2b builds these from the frozen core and supplies each attempt's live key separately.
import { z } from "zod";
import type { ExpectedField } from "../core/types.ts";

/** Every field kind the grader knows. Adding a kind to ExpectedField fails to compile until it is listed here. */
export const FIELD_KINDS = ["text", "number", "version", "date", "url-set", "text-set", "identifier", "none"] as const satisfies readonly ExpectedField["kind"][];
type MissingKind = Exclude<ExpectedField["kind"], (typeof FIELD_KINDS)[number]>;
const allKindsListed: [MissingKind] extends [never] ? true : never = true;
void allKindsListed;

/** Bounds checked when a task enters the harness. The worst-case task in allowance.ts sits exactly on them. */
export const V3_TASK_BOUNDS = {
  instructionBytes: 2_000,
  urlBytes: 2_048,
  redirectTargets: 4,
  fieldNameLength: 64,
  idBytes: 200,
} as const;

const bytes = (max: number) => z.string().min(1).refine((s) => Buffer.byteLength(s, "utf8") <= max, `at most ${max} UTF-8 bytes`);
// Canonical form keeps the serialized size bounded: href is ASCII with quotes, control characters and non-ASCII
// percent-encoded, so no URL byte costs more than a backslash does in the allowance derivation.
const pageUrl = bytes(V3_TASK_BOUNDS.urlBytes)
  .pipe(z.url({ protocol: /^https?$/ }))
  .refine((u) => new URL(u).href === u, "URL must be in canonical form (new URL(u).href)");
// Instructions are prose. C0 control characters would escape to six bytes in the prompt, beyond the derived bound.
const instruction = bytes(V3_TASK_BOUNDS.instructionBytes).refine((s) => !/[\u0000-\u001f\u007f]/.test(s), "no control characters");
const fieldSpec = z.object({ name: z.string().regex(new RegExp(`^[a-z][a-z0-9_]{0,${V3_TASK_BOUNDS.fieldNameLength - 1}}$`)), kind: z.enum(FIELD_KINDS) });

export const v3TaskSchema = z.object({
  id: bytes(V3_TASK_BOUNDS.idBytes),
  /** The task source (`appstore`, `mastodon`, …), reported like v2's family. */
  family: z.string().min(1),
  /** The operator cluster for the bootstrap. */
  site: z.string().min(1),
  instruction,
  /** The preregistered page URL the provider scrapes. */
  pageUrl,
  /** Final URLs recorded at screening for redirects; the scrape allowlist also accepts these. */
  redirectTargets: z.array(pageUrl).max(V3_TASK_BOUNDS.redirectTargets),
  /** Exactly 3 fields per task, by name and grader kind. Values come from the live key, never from the task. */
  fields: z.tuple([fieldSpec, fieldSpec, fieldSpec]).refine((f) => new Set(f.map((x) => x.name)).size === 3, "field names are unique"),
});

export type V3Task = z.infer<typeof v3TaskSchema>;
export type FieldSpec = V3Task["fields"][number];

/** One live key: one expected value per task field, in the task's order. */
export type LiveKey = readonly [ExpectedField, ExpectedField, ExpectedField];

export function parseV3Task(input: unknown): V3Task {
  return v3TaskSchema.parse(input);
}

/** The key must answer exactly the task's fields, by name and kind, in order. A mismatch is a harness bug. */
export function assertKeyMatches(task: V3Task, key: LiveKey): void {
  task.fields.forEach((field, i) => {
    const expected = key[i];
    if (!expected || expected.name !== field.name || expected.kind !== field.kind) throw new Error(`Live key does not match field ${i} of ${task.id}`);
  });
}
