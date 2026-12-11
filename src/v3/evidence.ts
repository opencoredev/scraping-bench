// Re-checks saved screening rows against their own evidence, so a saved report is never trusted as written.
import { z } from "zod";

/** The evidence an admitted row must carry, re-checked on reprojection instead of trusting the saved label. */
const admittedEvidence = z.object({
  source: z.string(),
  id: z.string(),
  operator: z.string().min(1),
  outcome: z.object({
    kind: z.literal("screened"),
    plain: z.union([z.object({ challenge: z.object({ kind: z.enum(["none", "challenge"]) }) }), z.object({ error: z.string() })]),
    noJs: z.string(),
    observations: z.array(z.object({ field: z.string(), js: z.string().nullable(), noJs: z.string().nullable() })),
    result: z.object({ kind: z.literal("admitted"), label: z.enum(["static", "js", "protected"]), fields: z.array(z.object({ name: z.string() })).length(3) }),
  }),
});

/** Re-derives an admitted row's label from its saved observations; throws when the evidence doesn't support it. */
export function checkAdmitted(raw: unknown): void {
  const row = admittedEvidence.parse(raw);
  const { plain, observations, result } = row.outcome;
  const seen = result.fields.map((f) => observations.find((o) => o.field === f.name));
  if (seen.some((o) => !o || o.js === null)) throw new Error(`${row.source} ${row.id}: an admitted field has no JS-render match`);
  const challenged = "challenge" in plain && plain.challenge.kind === "challenge";
  // A static or js label needs a no-JS render that worked; a failed probe is inconclusive, never evidence.
  if (!challenged && !row.outcome.noJs.startsWith("ok ")) throw new Error(`${row.source} ${row.id}: no-JS probe ${row.outcome.noJs}, so no label can be derived`);
  const label = challenged ? "protected" : seen.every((o) => o?.noJs !== null && o?.noJs !== undefined) ? "static" : "js";
  if (label !== result.label) throw new Error(`${row.source} ${row.id}: saved label ${result.label}, evidence says ${label}`);
}

/** Per-task-operator sources must not repeat an operator: each Mastodon server or Shopify store counts once. */
export function checkOperators(rows: readonly { readonly source: string; readonly operator: string; readonly outcome: { readonly kind: string } }[], perTask: ReadonlySet<string>): void {
  for (const source of perTask) {
    const ops = rows.filter((r) => r.source === source && r.outcome.kind !== "no-key").map((r) => r.operator);
    if (ops.some((o) => o === "")) throw new Error(`${source}: a screened row has no operator`);
    const dup = ops.find((o, i) => ops.indexOf(o) !== i);
    if (dup) throw new Error(`${source}: operator ${dup} appears twice`);
  }
}
