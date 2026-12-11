import { isDeepStrictEqual } from 'node:util';
import type { JsonAssertion } from './schema.ts';
import type { Check } from './text.ts';

export type BodyIntegrity =
  | { readonly kind: 'json'; readonly value: unknown }
  /** Not valid JSON as delivered, but a known Markdown conversion explains it and reverting that conversion parses. */
  | { readonly kind: 'mangled'; readonly value: unknown; readonly damage: readonly string[] }
  | { readonly kind: 'not-json'; readonly reason: string }
  | { readonly kind: 'malformed'; readonly reason: string };

function tryParse(text: string): { ok: true; value: unknown } | { ok: false; error: string } {
  try { return { ok: true, value: JSON.parse(text) }; } catch (error) { return { ok: false, error: error instanceof Error ? error.message : String(error) }; }
}
const repairs: readonly { name: string; detect: RegExp; repair: (s: string) => string }[] = [
  { name: 'bom', detect: /^\uFEFF/, repair: s => s.slice(1) },
  { name: 'pre-wrapper', detect: /^\s*<pre\b[^>]*>[\s\S]*<\/pre>\s*$/i, repair: s => s.trim().replace(/^<pre\b[^>]*>(?:\s*<code\b[^>]*>)?/i, '').replace(/(?:<\/code>\s*)?<\/pre>$/i, '') },
  { name: 'code-fence', detect: /^\s*```[\w-]*\s*\n[\s\S]*\n```\s*$/, repair: s => s.trim().replace(/^```[\w-]*\s*\n/, '').replace(/\n```$/, '') },
  { name: 'markdown-escapes', detect: /\\[_*[\]()#>`~-]/, repair: s => s.replace(/\\([_*[\]()#>`~-])/g, '$1') },
  { name: 'smart-quotes', detect: /[“”]/, repair: s => s.replace(/[“”]/g, '"') },
  { name: 'autolinks', detect: /\[(https?:[^\]]+)\]\(\1\)/, repair: s => s.replace(/\[(https?:[^\]]+)\]\(\1\)/g, '$1') },
  { name: 'html-entities', detect: /&(?:quot|amp|lt|gt);/, repair: s => s.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&') },
];
/** Strict JSON integrity: only the bytes as delivered count. Recovery is diagnostic, never a pass. */
export function bodyIntegrity(body: string): BodyIntegrity {
  const strict = tryParse(body);
  if (strict.ok) return { kind: 'json', value: strict.value };
  if (/^\s*<(?:!doctype|html)/i.test(body)) return { kind: 'not-json', reason: 'HTML document instead of JSON' };
  if (!body.trim()) return { kind: 'not-json', reason: 'empty body' };
  let text = body;
  const damage: string[] = [];
  for (const r of repairs) if (r.detect.test(text)) { text = r.repair(text); damage.push(r.name); }
  const repaired = damage.length ? tryParse(text) : null;
  if (repaired?.ok) return { kind: 'mangled', value: repaired.value, damage };
  return { kind: 'malformed', reason: strict.error };
}

function typeOf(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}
function at(value: unknown, path: readonly (string | number)[]): { found: true; value: unknown } | { found: false } {
  let current: unknown = value;
  for (const key of path) {
    if (typeof key === 'number') {
      if (!Array.isArray(current) || key >= current.length) return { found: false };
      current = current[key];
    } else {
      if (typeof current !== 'object' || current === null || Array.isArray(current) || !Object.hasOwn(current, key)) return { found: false };
      current = Reflect.get(current, key);
    }
  }
  return { found: true, value: current };
}
const same = isDeepStrictEqual;

export function checkJson(assertion: JsonAssertion, document: unknown): Check {
  const name = `$${assertion.path.map(k => (typeof k === 'number' ? `[${k}]` : `.${k}`)).join('')}`;
  const hit = at(document, assertion.path);
  if (!hit.found) return { name, pass: false, note: 'path missing' };
  const actual = typeOf(hit.value);
  if (actual !== assertion.type) return { name, pass: false, note: `type ${actual} != ${assertion.type}` };
  const { check } = assertion;
  switch (check.kind) {
    case 'present': return { name, pass: true, note: assertion.why };
    case 'equals': return { name, pass: same(hit.value, check.value), note: same(hit.value, check.value) ? assertion.why : `value ${JSON.stringify(hit.value)?.slice(0, 80)} != ${JSON.stringify(check.value)}` };
    case 'pattern': return { name, pass: new RegExp(check.source).test(String(hit.value)), note: assertion.why };
    case 'min-length': {
      const length = Array.isArray(hit.value) ? hit.value.length : typeof hit.value === 'string' ? hit.value.length : typeof hit.value === 'object' && hit.value !== null ? Object.keys(hit.value).length : -1;
      return { name, pass: length >= check.value, note: `length ${length} (min ${check.value})` };
    }
    default: { const exhaustive: never = check; return exhaustive; }
  }
}
