// Cache-bypass check: a page whose token rotates every `periodSeconds`. A provider that
// serves a cached copy returns a token from an older window, which the verifier can prove
// because each token carries its window number and an HMAC over it.
import { createHash, createHmac } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { RotationKey } from './schema.ts';

/** A rotation with its HMAC key resolved. Build one from a task with resolveRotationKey, for both the origin and the verifier. */
export interface Rotation { readonly seed: string; readonly periodSeconds: number; readonly graceWindows: number }

export type ResolvedRotationKey =
  | { readonly kind: 'ok'; readonly label: RotationKey['kind']; readonly secret: string }
  | { readonly kind: 'refused'; readonly reason: string };
/** A campaign key must come from its env var and match the manifest's SHA-256. There is no fallback to the demo seed. */
export function resolveRotationKey(key: RotationKey, env: Readonly<Record<string, string | undefined>>): ResolvedRotationKey {
  switch (key.kind) {
    case 'demo': return { kind: 'ok', label: 'demo', secret: key.seed };
    case 'campaign': {
      const secret = env[key.env];
      if (!secret) return { kind: 'refused', reason: `campaign rotation key: set ${key.env}` };
      if (createHash('sha256').update(secret).digest('hex') !== key.sha256) return { kind: 'refused', reason: `campaign rotation key: ${key.env} does not match the manifest SHA-256` };
      return { kind: 'ok', label: 'campaign', secret };
    }
    default: { const exhaustive: never = key; return exhaustive; }
  }
}

export const windowAt = (rotation: Rotation, atMs: number): number => Math.floor(atMs / 1000 / rotation.periodSeconds);
export function tokenFor(rotation: Rotation, window: number): string {
  return `fresh-${window}-${createHmac('sha256', rotation.seed).update(String(window)).digest('hex').slice(0, 12)}`;
}

export type FreshnessVerdict = 'pass' | 'stale-cache' | 'wrong' | 'missing';
/** Accepts windows from (start - grace) through the end of the call. Older valid tokens are stale cache hits. */
export function classifyFreshness(args: { readonly rotation: Rotation; readonly text: string; readonly startedAtMs: number; readonly durationMs: number }): { readonly verdict: FreshnessVerdict; readonly note: string; readonly ageWindows: number | null } {
  const { rotation } = args;
  const tokens = [...args.text.matchAll(/fresh-(\d+)-([0-9a-f]{12})/g)];
  if (!tokens.length) return { verdict: 'missing', note: 'no rotation token in output', ageWindows: null };
  const valid = tokens.filter(m => tokenFor(rotation, Number(m[1])) === m[0]).map(m => Number(m[1]));
  if (!valid.length) return { verdict: 'wrong', note: 'token present but its signature does not verify (garbled or invented)', ageWindows: null };
  const newest = Math.max(...valid);
  const low = windowAt(rotation, args.startedAtMs) - rotation.graceWindows;
  const high = windowAt(rotation, args.startedAtMs + args.durationMs);
  if (newest > high) return { verdict: 'wrong', note: `token window ${newest} is after the call ended (${high}); clock skew or forgery`, ageWindows: null };
  const age = windowAt(rotation, args.startedAtMs) - newest;
  if (newest < low) return { verdict: 'stale-cache', note: `token is ${age} windows (${age * rotation.periodSeconds}s) older than the call start`, ageWindows: age };
  return { verdict: 'pass', note: `token window ${newest} within [${low}, ${high}]`, ageWindows: age };
}

/**
 * Local rotation page. It sends a long public max-age on purpose: a provider that honours
 * shared caches instead of fetching fresh returns an old token.
 */
export async function startRotationServer(rotation: Rotation, options: { readonly now?: () => number; readonly host?: string } = {}): Promise<{ readonly url: string; readonly close: () => Promise<void>; readonly server: Server }> {
  const now = options.now ?? Date.now;
  const server = createServer((_request, response) => {
    const window = windowAt(rotation, now());
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=86400' });
    response.end(`<!doctype html><title>Rotation status</title><main><h1>Rotation status</h1><p>Current build token: <code>${tokenFor(rotation, window)}</code></p><p>Rotation window ${window}, period ${rotation.periodSeconds}s.</p></main>`);
  });
  await new Promise<void>(resolve => server.listen(0, options.host ?? '127.0.0.1', resolve));
  const address: AddressInfo | string | null = server.address();
  if (address === null || typeof address === 'string') throw new Error('Rotation server has no TCP address');
  return { url: `http://${options.host ?? '127.0.0.1'}:${address.port}/`, server, close: () => new Promise((resolve, reject) => server.close(e => (e ? reject(e) : resolve()))) };
}
