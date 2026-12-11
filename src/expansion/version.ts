// Registry-aware version identity for the drift track. Expansion-only: the frozen v2 grader's
// normalizeVersion and raw containsValue are left untouched.
import type { RegistryRef } from './schema.ts';

const int = (digits: string) => BigInt(digits).toString();

// PEP 440 public + local version, from the packaging specification's reference pattern.
const pep440 = /^\s*v?(?:(\d+)!)?(\d+(?:\.\d+)*)(?:[-_.]?(alpha|a|beta|b|preview|pre|c|rc)[-_.]?(\d+)?)?(?:-(\d+)|[-_.]?(post|rev|r)[-_.]?(\d+)?)?(?:[-_.]?(dev)[-_.]?(\d+)?)?(?:\+([a-z0-9]+(?:[-_.][a-z0-9]+)*))?\s*$/i;
const preLabel: Readonly<Record<string, string>> = { alpha: 'a', a: 'a', beta: 'b', b: 'b', c: 'rc', rc: 'rc', pre: 'rc', preview: 'rc' };
/** PEP 440 equality: release segments are zero-padded (2.16 == 2.16.0); epoch, pre, post, dev and local all count. */
function pep440Key(text: string): string | null {
  const m = pep440.exec(text);
  const release = m?.[2];
  if (!m || release === undefined) return null;
  const [, epoch, , pre, preN, postDash, postLabel, postN, dev, devN, local] = m;
  const segments = release.split('.').map(int);
  while (segments.length > 1 && segments.at(-1) === '0') segments.pop();
  const post = postDash ?? (postLabel === undefined ? null : postN ?? '0');
  return [
    epoch === undefined || Number(epoch) === 0 ? '' : `${int(epoch)}!`,
    segments.join('.'),
    pre === undefined ? '' : `${preLabel[pre.toLowerCase()] ?? pre}${int(preN ?? '0')}`,
    post === null ? '' : `.post${int(post)}`,
    dev === undefined ? '' : `.dev${int(devN ?? '0')}`,
    local === undefined ? '' : `+${local.toLowerCase().split(/[-_.]/).map(s => (/^\d+$/.test(s) ? int(s) : s)).join('.')}`,
  ].join('');
}

const identifiers = '[0-9A-Za-z-]+(?:\\.[0-9A-Za-z-]+)*';
// SemVer 2.0.0, plus the single leading `v` npm itself tolerates. Build metadata does not change identity.
const semver = new RegExp(`^\\s*v?(0|[1-9]\\d*)\\.(0|[1-9]\\d*)\\.(0|[1-9]\\d*)(?:-((?:0|[1-9]\\d*|\\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\\.(?:0|[1-9]\\d*|\\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\\+${identifiers})?\\s*$`);
function semverKey(text: string): string | null {
  const m = semver.exec(text);
  return m ? `${m[1]}.${m[2]}.${m[3]}${m[4] === undefined ? '' : `-${m[4]}`}` : null;
}
// GitHub tags in scope are version-shaped: v?N(.N)*, optional -prerelease and +build. Identity is the tag text minus
// one leading `v`, compared exactly, so build metadata and leading zeros keep tags distinct. Other tags are out of scope.
const tag = new RegExp(`^v?(\\d+(?:\\.\\d+)*(?:-${identifiers})?(?:\\+${identifiers})?)$`);
const tagKey = (text: string): string | null => tag.exec(text.trim())?.[1] ?? null;

/** Canonical identity of a version string under the registry's own rules, or null when it is not a version there. */
export function versionKey(registry: RegistryRef['kind'], text: string): string | null {
  switch (registry) {
    case 'pypi': return pep440Key(text);
    case 'npm': return semverKey(text);
    case 'github-release': return tagKey(text);
    default: { const exhaustive: never = registry; return exhaustive; }
  }
}

/**
 * Whole version candidates in free text: maximal runs of version and tag characters (a prefix such as
 * release- or pkg@ stays attached). Only a sentence-ending period and balanced Markdown underscore emphasis
 * (_x_, __x__) are removed. The registry parser then accepts or rejects the whole run, so 2.16.0rc1, 1.2.3-
 * and release-1.2.3 are never read as a shorter release.
 */
export const versionTokens = (text: string): string[] =>
  [...text.matchAll(/[0-9A-Za-z.!+_@-]+/g)]
    .map(m => m[0].replace(/\.+$/, '').replace(/^(__?)(.+)\1$/, '$2'))
    .filter(t => /\d/.test(t));
