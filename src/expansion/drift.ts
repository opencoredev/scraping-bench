import { z } from 'zod';
import { agent } from '../tasks/io.ts';
import type { RegistryRef } from './schema.ts';
import { versionKey, versionTokens } from './version.ts';

/** Publish time of the live release, parsed at the registry boundary. */
export type ReleaseTime = { readonly kind: 'known'; readonly at: string } | { readonly kind: 'unknown'; readonly reason: string };
export type LiveValue =
  | { readonly kind: 'ok'; readonly version: string; readonly url: string; readonly checkedAt: string; readonly published: ReleaseTime }
  /** Outage, non-200, a response that does not match the registry's documented shape, or an unparseable version. Never drift, never pass. */
  | { readonly kind: 'unavailable'; readonly url: string; readonly reason: string };

export type Fetcher = (url: string, init: { headers: Record<string, string>; signal: AbortSignal }) => Promise<Pick<Response, 'status' | 'json'>>;

export function registryUrl(ref: RegistryRef): string {
  switch (ref.kind) {
    case 'pypi': return `https://pypi.org/pypi/${encodeURIComponent(ref.name)}/json`;
    // The full packument: /latest omits the publish time.
    case 'npm': return `https://registry.npmjs.org/${ref.name.startsWith('@') ? `@${encodeURIComponent(ref.name.slice(1))}` : encodeURIComponent(ref.name)}`;
    case 'github-release': return `https://api.github.com/repos/${ref.repo}/releases/latest`;
    default: { const exhaustive: never = ref; return exhaustive; }
  }
}
const instant = z.iso.datetime({ offset: true }).transform(v => new Date(v).toISOString());
const timeOf = (value: unknown, missing: string): ReleaseTime => {
  const parsed = instant.safeParse(value);
  return parsed.success ? { kind: 'known', at: parsed.data } : { kind: 'unknown', reason: missing };
};
/** PyPI files upload one by one; the release existed from its earliest valid upload. */
function earliestUpload(files: readonly { readonly upload_time_iso_8601?: unknown }[], version: string): ReleaseTime {
  const times = files.flatMap(f => { const t = instant.safeParse(f.upload_time_iso_8601); return t.success ? [t.data] : []; }).sort();
  return times[0] === undefined ? { kind: 'unknown', reason: `no valid file upload time for ${version}` } : { kind: 'known', at: times[0] };
}
const shapes = {
  pypi: z.object({ info: z.object({ version: z.string().min(1) }), urls: z.array(z.object({ upload_time_iso_8601: z.unknown().optional() })).catch([]) })
    .transform(v => ({ version: v.info.version, published: earliestUpload(v.urls, v.info.version) })),
  npm: z.object({ 'dist-tags': z.object({ latest: z.string().min(1) }), time: z.record(z.string(), z.unknown()).catch({}) })
    .transform(v => ({ version: v['dist-tags'].latest, published: timeOf(v.time[v['dist-tags'].latest], `no time entry for ${v['dist-tags'].latest}`) })),
  'github-release': z.object({ tag_name: z.string().min(1), published_at: z.unknown().optional() })
    .transform(v => ({ version: v.tag_name, published: timeOf(v.published_at, 'release has no published_at') })),
} satisfies Record<RegistryRef['kind'], z.ZodType<{ version: string; published: ReleaseTime }>>;

/** Queries the registry at grading time. Every failure mode, including a version the registry's own scheme cannot parse, becomes `unavailable`. */
export async function fetchLive(ref: RegistryRef, options: { readonly fetch?: Fetcher; readonly timeoutMs?: number; readonly now?: () => Date } = {}): Promise<LiveValue> {
  const url = registryUrl(ref);
  const doFetch: Fetcher = options.fetch ?? ((u, init) => fetch(u, init));
  try {
    const response = await doFetch(url, { headers: { 'User-Agent': agent, Accept: 'application/json' }, signal: AbortSignal.timeout(options.timeoutMs ?? 15000) });
    if (response.status !== 200) return { kind: 'unavailable', url, reason: `HTTP ${response.status}` };
    const parsed = shapes[ref.kind].safeParse(await response.json());
    if (!parsed.success) return { kind: 'unavailable', url, reason: 'malformed registry response' };
    if (versionKey(ref.kind, parsed.data.version) === null) return { kind: 'unavailable', url, reason: `unparseable live version ${JSON.stringify(parsed.data.version)}` };
    const version = ref.kind === 'github-release' ? parsed.data.version.replace(/^v/, '') : parsed.data.version;
    return { kind: 'ok', version, url, checkedAt: (options.now?.() ?? new Date()).toISOString(), published: parsed.data.published };
  } catch (error) {
    return { kind: 'unavailable', url, reason: error instanceof Error ? `${error.name}: ${error.message}` : 'network error' };
  }
}

export type Extracted = { readonly kind: 'answer'; readonly value: unknown } | { readonly kind: 'raw'; readonly text: string };
export type DriftVerdict = 'pass' | 'drift' | 'stale' | 'wrong' | 'missing' | 'unavailable';
/**
 * Compares frozen key, live registry value and the provider's extraction.
 * - pass: matches live, and live equals frozen
 * - drift: matches live, live moved past frozen; correct today, the frozen key is stale
 * - stale: matches frozen while live moved; the provider served an old value
 * - wrong: matches neither
 * - unavailable: no comparable live value, including a live release published after the provider
 *   call ended or with no readable publish time. This guard is not a full as-of-fetch resolution.
 * Versions compare under the registry's own rules (version.ts). Raw mode can only test presence of
 * whole version tokens, so a body holding both values passes with a note.
 */
export function classifyDrift(args: {
  readonly registry: RegistryRef['kind'];
  readonly frozen: string;
  readonly live: LiveValue;
  readonly extracted: Extracted;
  /** The provider call the extraction came from: the live value is only comparable if it was already published when the call ended. */
  readonly call: { readonly startedAt: string; readonly durationMs: number };
}): { readonly verdict: DriftVerdict; readonly note: string; readonly got: string | null } {
  const { registry, frozen, live, extracted } = args;
  const key = (value: string) => versionKey(registry, value);
  const matches = (value: string): boolean => {
    const want = key(value);
    if (want === null) return false;
    if (extracted.kind === 'raw') return versionTokens(extracted.text).some(t => key(t) === want);
    return typeof extracted.value === 'string' && key(extracted.value) === want;
  };
  const got = extracted.kind === 'answer' ? (typeof extracted.value === 'string' ? extracted.value : null) : null;
  const frozenHit = matches(frozen);
  if (live.kind === 'unavailable') return { verdict: 'unavailable', note: `live registry unavailable (${live.reason}); matches frozen=${frozenHit}`, got };
  if (extracted.kind === 'answer' && got === null) return { verdict: 'missing', note: 'no version extracted', got };
  const liveHit = matches(live.version);
  const hits = `matches live=${liveHit}, frozen=${frozenHit}`;
  if (key(live.version) === null) return { verdict: 'unavailable', note: `unparseable live version ${JSON.stringify(live.version)}; ${hits}`, got };
  if (live.published.kind === 'unknown') return { verdict: 'unavailable', note: `live ${live.version} publish time unknown (${live.published.reason}); value at fetch time not established; ${hits}`, got };
  const ended = new Date(Date.parse(args.call.startedAt) + args.call.durationMs).toISOString();
  if (Date.parse(live.published.at) > Date.parse(ended))
    return { verdict: 'unavailable', note: `live ${live.version} published ${live.published.at}, after the provider call ended ${ended}; value at fetch time not established; ${hits}`, got };
  const moved = key(live.version) !== key(frozen);
  if (liveHit && !moved) return { verdict: 'pass', note: `matches frozen and live ${live.version}`, got };
  if (liveHit && frozenHit) return { verdict: 'pass', note: `raw body holds both frozen ${frozen} and live ${live.version}`, got };
  if (liveHit) return { verdict: 'drift', note: `matches live ${live.version}; frozen ${frozen} is out of date`, got };
  if (frozenHit) return { verdict: 'stale', note: `matches frozen ${frozen}; live is ${live.version}`, got };
  return { verdict: 'wrong', note: `matches neither frozen ${frozen} nor live ${live.version}`, got };
}
