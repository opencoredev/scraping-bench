// v2.1 expansion task and outcome contracts. Separate from the frozen v2 four-track
// task set: these tasks never enter tasks/*.json or the legacy scoreboard.
import { z } from 'zod';
import { outcomeSchema } from '../core/schema.ts';
import { runProviderSchema } from '../run/result.ts';
import { versionKey } from './version.ts';

const why = z.string().min(1);
const nonEmptyStrings = z.tuple([z.string().min(1)], z.string().min(1));

/** Whether anyone has fetched the target and confirmed the assertions hold there. */
export const liveStatusSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('unverified'), reason: z.string() }),
  z.object({ kind: z.literal('verified'), checkedAt: z.iso.datetime(), via: z.string() }),
  /** Served by the local harness or a checked-in fixture; never a live third-party page. */
  z.object({ kind: z.literal('fixture'), path: z.string() }),
]);
export const volatilitySchema = z.enum(['geolocation', 'stock', 'price', 'personalization', 'catalog-rotation']);

export const textAssertionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('phrase'), text: z.string().min(3), why }),
  z.object({ kind: z.literal('any-phrase'), texts: nonEmptyStrings, why }),
  z.object({ kind: z.literal('pattern'), source: z.string().min(1), flags: z.string(), why }),
]);
export type TextAssertion = z.infer<typeof textAssertionSchema>;

const base = { id: z.string().min(1), site: z.string().min(1), url: z.url(), instruction: z.string().min(1), live: liveStatusSchema };

export const retailerSchema = z.enum(['saks', 'gucci', 'nordstrom', 'walmart', 'homedepot', 'lowes', 'amazon']);
const hardenedSchema = z.object({
  ...base,
  kind: z.literal('hardened'),
  retailer: retailerSchema,
  pageType: z.enum(['product', 'content']),
  /** Every assertion must hold on main content, after link targets, URLs and nav-only lines are removed. */
  assertions: z.tuple([textAssertionSchema], textAssertionSchema),
  minContentChars: z.number().int().positive(),
  volatility: z.array(volatilitySchema),
  /** Known permanent moves of the task URL. Any other final URL is a soft block (homepage, search, geo or challenge redirect). */
  acceptedFinalUrls: z.array(z.url()).default([]),
});

export const jsonValueSchema: z.ZodType<JsonValue> = z.lazy(() =>
  z.union([z.string(), z.number(), z.boolean(), z.null(), z.array(jsonValueSchema), z.record(z.string(), jsonValueSchema)]));
export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };
export const jsonTypeSchema = z.enum(['string', 'number', 'boolean', 'null', 'array', 'object']);
export const jsonAssertionSchema = z.object({
  path: z.array(z.union([z.string(), z.number().int().nonnegative()])),
  type: jsonTypeSchema,
  check: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('present') }),
    z.object({ kind: z.literal('equals'), value: jsonValueSchema }),
    z.object({ kind: z.literal('pattern'), source: z.string().min(1) }),
    z.object({ kind: z.literal('min-length'), value: z.number().int().nonnegative() }),
  ]),
  why,
});
export type JsonAssertion = z.infer<typeof jsonAssertionSchema>;
const apiFetchSchema = z.object({
  ...base,
  kind: z.literal('api-fetch'),
  shape: z.enum(['rest-object', 'rest-array', 'rest-error', 'graphql']),
  /** The HTTP status the endpoint answers with. A 404 error body is still JSON that must survive intact. */
  expectStatus: z.number().int(),
  assertions: z.tuple([jsonAssertionSchema], jsonAssertionSchema),
});

const markdownStructureSchema = z.object({
  ...base,
  kind: z.literal('markdown-structure'),
  expectedH1: z.string().min(1),
  documentTitle: z.string().min(1),
  /** Phrases that belong to the main content; used for signal density, not pass/fail. */
  signals: nonEmptyStrings,
  evidence: z.string().nullable(),
});

/**
 * A public client-rendered page: the requested field is absent from the initial HTML (and its same-origin
 * scripts) and appears only after the page's JavaScript runs. The key comes from the site's own API.
 */
const renderedFieldSchema = z.object({
  ...base,
  kind: z.literal('rendered-field'),
  field: z.string().regex(/^[a-z][A-Za-z]*$/),
  /** Accepted spellings of the value; raw presence matches any, an agent answer must equal one after text normalization. */
  accept: nonEmptyStrings,
  keySource: z.object({ url: z.url(), checkedAt: z.iso.datetime(), value: z.string().min(1) }),
  initialHtml: z.object({ checkedAt: z.iso.datetime(), sha256: z.string().regex(/^[0-9a-f]{64}$/), bytes: z.number().int().nonnegative(), scriptsChecked: z.number().int().nonnegative(), acceptedValuesAbsent: z.literal(true) }),
  browser: z.string().min(1),
});

const tableExpectation = z.object({ kind: z.literal('table'), header: nonEmptyStrings, rows: z.tuple([z.array(z.string())], z.array(z.string())) });
const codeExpectation = z.object({ kind: z.literal('code'), language: z.string().nullable(), code: z.string().min(1) });
export const fidelityExpectationSchema = z.discriminatedUnion('kind', [tableExpectation, codeExpectation]);
export type FidelityExpectation = z.infer<typeof fidelityExpectationSchema>;
const tableCodeSchema = z.object({ ...base, kind: z.literal('table-code'), expect: z.tuple([fidelityExpectationSchema], fidelityExpectationSchema) });

const pdfSchema = z.object({ ...base, kind: z.literal('pdf'), phrases: nonEmptyStrings });

export const registryRefSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('pypi'), name: z.string().min(1) }),
  z.object({ kind: z.literal('npm'), name: z.string().min(1) }),
  z.object({ kind: z.literal('github-release'), repo: z.string().regex(/^[\w.-]+\/[\w.-]+$/) }),
]);
export type RegistryRef = z.infer<typeof registryRefSchema>;
const driftSchema = z.object({
  ...base,
  kind: z.literal('drift'),
  registry: registryRefSchema,
  /** The answer key frozen with the v2 task. Never rewritten; drift is reported beside it. */
  frozen: z.object({ version: z.string().min(1), frozenAt: z.string().min(1), taskRef: z.string().min(1) }),
  evidence: z.string().nullable(),
}).superRefine((t, ctx) => {
  if (versionKey(t.registry.kind, t.frozen.version) === null) ctx.addIssue({ code: 'custom', path: ['frozen', 'version'], message: `${t.frozen.version} is not a ${t.registry.kind} version` });
});

/**
 * HMAC key for rotation tokens. `demo` is committed and public, for the offline sample only.
 * `campaign` names an env var that both the rotation origin and the verifier read; the manifest
 * keeps only the key's SHA-256.
 */
export const rotationKeySchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('demo'), seed: z.string().min(8) }),
  z.object({ kind: z.literal('campaign'), env: z.string().regex(/^[A-Z][A-Z0-9_]*$/), sha256: z.string().regex(/^[0-9a-f]{64}$/) }),
]);
export type RotationKey = z.infer<typeof rotationKeySchema>;
const rotationTiming = { periodSeconds: z.number().int().positive(), graceWindows: z.number().int().nonnegative() };
const freshnessSchema = z.object({
  ...base,
  kind: z.literal('freshness'),
  rotation: z.union([
    z.object({ key: rotationKeySchema, ...rotationTiming }),
    // Manifests written before SCB-15 carry the committed seed directly: that is the demo key.
    z.object({ seed: z.string().min(8), ...rotationTiming }).transform(({ seed, ...timing }) => ({ key: { kind: 'demo' as const, seed }, ...timing })),
  ]),
});

export const expansionTaskSchema = z.discriminatedUnion('kind', [hardenedSchema, apiFetchSchema, markdownStructureSchema, renderedFieldSchema, tableCodeSchema, pdfSchema, driftSchema, freshnessSchema]);
export type ExpansionTask = z.infer<typeof expansionTaskSchema>;
export type ExpansionKind = ExpansionTask['kind'];
export type TaskOf<K extends ExpansionKind> = Extract<ExpansionTask, { kind: K }>;

// ---------- Report cohort ----------

export const laneSchema = z.enum(['default', 'tuned']);
/** How an outcome is graded: the raw body, or an agent's extraction with a named model. Changing the model changes the experiment. */
export const evaluationSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('raw') }),
  z.object({ kind: z.literal('agent'), model: z.string().min(1) }),
]);
export type Evaluation = z.infer<typeof evaluationSchema>;
/** One experiment: task x provider x lane x evaluation. Timestamps, outcomes and statuses are observations of an attempt, not identity. */
export const unitSchema = z.object({ taskId: z.string().min(1), provider: runProviderSchema, lane: laneSchema, evaluation: evaluationSchema });
export type Unit = z.infer<typeof unitSchema>;
export const unitKey = (u: Unit): string => JSON.stringify([u.taskId, u.provider, u.lane, u.evaluation.kind === 'agent' ? `agent:${u.evaluation.model}` : 'raw']);
/** `expected` lists every unit the report must account for; `submitted-only` can never claim complete coverage. */
export const cohortSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('submitted-only') }),
  z.object({ kind: z.literal('expected'), units: z.array(unitSchema) }),
]);
export type Cohort = z.infer<typeof cohortSchema>;
export function cohortIssues(cohort: Cohort, taskIds: ReadonlySet<string>): string[] {
  if (cohort.kind === 'submitted-only') return [];
  const seen = new Set<string>();
  return cohort.units.flatMap(u => {
    const key = unitKey(u);
    const issues = [...(taskIds.has(u.taskId) ? [] : [`Cohort unit ${key} names an unknown task`]), ...(seen.has(key) ? [`Duplicate cohort unit ${key}`] : [])];
    seen.add(key);
    return issues;
  });
}

export const manifestSchema = z.object({
  formatVersion: z.literal(1),
  version: z.literal('v2.1'),
  tasks: z.array(expansionTaskSchema),
  // Manifests written before SCB-15 have no cohort; they report submitted rows only.
  cohort: cohortSchema.default({ kind: 'submitted-only' }),
}).superRefine((m, ctx) => {
  if (new Set(m.tasks.map(t => t.id)).size !== m.tasks.length) ctx.addIssue({ code: 'custom', message: 'Duplicate task ids' });
  for (const message of cohortIssues(m.cohort, new Set(m.tasks.map(t => t.id)))) ctx.addIssue({ code: 'custom', path: ['cohort'], message });
});
export type Manifest = z.infer<typeof manifestSchema>;

// ---------- Outcome rows ----------

/**
 * Time to first byte or first streamed content event, measured by the caller's clock.
 * Completion time is outcome.ms; it is never copied here.
 */
export const firstByteSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('measured'), ms: z.number().nonnegative(), event: z.enum(['first-byte', 'first-content-event']) }),
  z.object({ kind: z.literal('unavailable'), reason: z.string().min(1) }),
]);
/** How the provider fetched the page. Internal HTTP-to-browser escalation that the API hides is `unknown`. */
export const executionPathSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('observed'), path: z.enum(['http', 'browser']), how: z.string().min(1) }),
  z.object({ kind: z.literal('provider-reported'), path: z.enum(['http', 'browser']), field: z.string().min(1) }),
  z.object({ kind: z.literal('unknown') }),
]);
/** Target-page status, distinct from the scraping provider's own HTTP response status. */
export const sourceStatusSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('observed'), status: z.number().int().min(100).max(599), how: z.string().min(1) }),
  /** The scraping API's own report of the target's status (a response header or field); evidence, not an independent observation. */
  z.object({ kind: z.literal('provider-reported'), status: z.number().int().min(100).max(599), field: z.string().min(1) }),
  z.object({ kind: z.literal('unavailable'), reason: z.string().min(1) }),
]);
/**
 * Whose bytes an error outcome's native body holds. A provider can report the target's status while
 * the body is its own error envelope, so only an explicit `target` origin lets an error body be graded.
 */
export const bodyOriginSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('target'), how: z.string().min(1) }),
  z.object({ kind: z.literal('provider') }),
  z.object({ kind: z.literal('unknown') }),
]);
// Legacy rows omit sourceStatus; omission means unavailable, never an inferred HTTP 200.
export const telemetrySchema = z.object({ firstByte: firstByteSchema, executionPath: executionPathSchema, sourceStatus: sourceStatusSchema.optional(), bodyOrigin: bodyOriginSchema.default({ kind: 'unknown' }) });
export type Telemetry = z.infer<typeof telemetrySchema>;

export const outcomeRowSchema = z.object({
  taskId: z.string().min(1),
  provider: runProviderSchema,
  lane: laneSchema,
  startedAt: z.iso.datetime(),
  /** The existing ToolOutcome; scrape markdown carries the body for every expansion kind. */
  outcome: outcomeSchema,
  telemetry: telemetrySchema,
  answer: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('none') }),
    z.object({ kind: z.literal('extracted'), model: z.string().min(1), value: z.unknown() }),
  ]),
  /**
   * Optional on the wire for older rows. An extracted answer implies agent + its model; a row with
   * no answer needs this field or an explicit --assume-evaluation at report time (accounting.ts).
   */
  evaluation: evaluationSchema.optional(),
});
export type OutcomeRow = z.infer<typeof outcomeRowSchema>;
