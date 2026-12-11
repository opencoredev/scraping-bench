import { decodeHTML } from 'entities';
import { normalizeText } from '../grade/index.ts';
import type { FidelityExpectation } from './schema.ts';
import { estimateTokens, hasPhrase, isBoilerplateLine, isNavLine, TOKEN_ESTIMATOR } from './text.ts';

interface Fence { readonly language: string | null; readonly code: string; readonly start: number; readonly end: number }

/** Fenced code blocks (``` or ~~~), with the closing fence matching the opening character and length. */
export function fencedBlocks(markdown: string): Fence[] {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const blocks: Fence[] = [];
  for (let i = 0; i < lines.length; i++) {
    const open = /^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)/.exec(lines[i] ?? '');
    if (!open?.[1]) continue;
    const fence = open[1];
    const close = new RegExp(`^ {0,3}${fence[0] === '`' ? '`' : '~'}{${fence.length},}\\s*$`);
    let j = i + 1;
    while (j < lines.length && !close.test(lines[j] ?? '')) j++;
    blocks.push({ language: open[2] || null, code: lines.slice(i + 1, j).join('\n'), start: i, end: j });
    i = j;
  }
  return blocks;
}
function outsideFences(markdown: string): string[] {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const fenced = new Set<number>();
  for (const b of fencedBlocks(markdown)) for (let i = b.start; i <= b.end; i++) fenced.add(i);
  return lines.map((line, i) => (fenced.has(i) ? '' : line));
}

/** Inline Markdown formatting removed; the text and its punctuation stay. */
const stripInline = (text: string) => text.replace(/\[(?:¶|#|§|🔗)?\]\(#[^)]*\)/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
  .replace(/`+([^`]+)`+/g, '$1').replace(/\*\*([^*]+)\*\*/g, '$1')
  .replace(/(?<!\w)\*([^*]+)\*(?!\w)/g, '$1').replace(/(?<!\w)_{1,2}([^_]+)_{1,2}(?!\w)/g, '$1')
  .replace(/\s+/g, ' ').trim();

/** Level-one headings in document order (ATX, setext, single-line HTML <h1>), ignoring code fences and trailing permalink links. */
export function markdownH1s(markdown: string): string[] {
  const lines = outsideFences(markdown);
  const found: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    const atx = /^ {0,3}#[ \t]+(.+)$/.exec(line);
    const html = /^\s*<h1\b[^>]*>(.*?)<\/h1>\s*$/i.exec(line);
    const setext = line.trim() && /^ {0,3}=+[ \t]*$/.test(lines[i + 1] ?? '') ? line.trim() : null;
    const raw = atx?.[1]?.replace(/[ \t]+#+[ \t]*$/, '').trim() ?? html?.[1]?.replace(/<[^>]*>/g, '') ?? setext;
    // CommonMark decodes character references in heading text, so `[&para;](#x)` is the same permalink as `[¶](#x)`.
    const text = raw ? stripInline(decodeHTML(raw)) : '';
    if (text) found.push(text);
  }
  return found;
}
export const firstMarkdownH1 = (markdown: string): string | null => markdownH1s(markdown)[0] ?? null;

/**
 * Heading identity: case, spacing, typographic variants and trailing permalink glyphs are rendering
 * noise; every other punctuation mark (C#, C++, .NET) is part of the heading.
 */
export const headingKey = (text: string): string => typographic(text).replace(/(?:\s*[¶§🔗])+\s*$/u, '').toLocaleLowerCase('en-US').replace(/\s+/g, ' ').trim();
function typographic(text: string): string {
  return text.replace(/[\p{Co}\p{Cf}]/gu, '').normalize('NFKC')
    .replace(/[‘’‚‛′]/g, "'").replace(/[“”„‟″]/g, '"').replace(/[‐‑‒–—―−]/g, '-');
}

export type HeadingFidelity =
  | { readonly fidelity: 'exact-h1' | 'title-substituted' | 'h1-with-suffix' | 'other'; readonly got: string }
  /** The first H1 is not the page's H1, but the expected H1 appears later; expectedAt is its index among H1 candidates. */
  | { readonly fidelity: 'title-prepended' | 'expected-h1-later'; readonly got: string; readonly expectedAt: number }
  | { readonly fidelity: 'missing'; readonly got: null };
/**
 * Classifies the first Markdown H1 against the page's real H1 and its document title.
 * - title-prepended: the <title> was added as the first H1 and the real H1 kept below (String's v2 shape)
 * - title-substituted: the <title> is the first H1 and the real H1 is absent
 * - expected-h1-later: some other heading comes first; the real H1 is further down
 */
export function headingFidelity(args: { readonly markdown: string; readonly expectedH1: string; readonly documentTitle: string }): HeadingFidelity {
  const [got, ...later] = markdownH1s(args.markdown);
  if (got === undefined) return { fidelity: 'missing', got: null };
  const n = headingKey(got), expected = headingKey(args.expectedH1);
  if (n === expected) return { fidelity: 'exact-h1', got };
  const laterAt = later.findIndex(h => headingKey(h) === expected);
  const isTitle = n === headingKey(args.documentTitle);
  if (laterAt >= 0) return { fidelity: isTitle ? 'title-prepended' : 'expected-h1-later', got, expectedAt: laterAt + 1 };
  if (isTitle) return { fidelity: 'title-substituted', got };
  if (n.startsWith(`${expected} `)) return { fidelity: 'h1-with-suffix', got };
  return { fidelity: 'other', got };
}

// ---------- Size, signal and bloat ----------

export interface StructureMetrics {
  readonly estimatedTokens: number;
  readonly estimator: string;
  readonly contentTokenShare: number;
  readonly navLineShare: number;
  readonly boilerplateLineShare: number;
  readonly duplicateLineShare: number;
  readonly signalsFound: number;
  readonly signalsExpected: number;
  /** Estimated tokens per found signal phrase; null when no signal phrase was found. */
  readonly tokensPerSignal: number | null;
}
export function structureMetrics(markdown: string, signals: readonly string[]): StructureMetrics {
  const lines = markdown.split('\n').map(l => l.trim()).filter(Boolean);
  const seen = new Set<string>();
  let nav = 0, boiler = 0, dup = 0, contentChars = 0;
  for (const line of lines) {
    const key = normalizeText(line);
    if (isNavLine(line)) nav++;
    else if (isBoilerplateLine(line)) boiler++;
    else if (key && seen.has(key)) dup++;
    else contentChars += line.length;
    if (key) seen.add(key);
  }
  const total = estimateTokens(markdown);
  const found = signals.filter(s => hasPhrase(markdown, s)).length;
  const share = (n: number) => (lines.length ? n / lines.length : 0);
  return {
    estimatedTokens: total, estimator: TOKEN_ESTIMATOR,
    contentTokenShare: total ? estimateTokens('x'.repeat(contentChars)) / total : 0,
    navLineShare: share(nav), boilerplateLineShare: share(boiler), duplicateLineShare: share(dup),
    signalsFound: found, signalsExpected: signals.length, tokensPerSignal: found ? total / found : null,
  };
}

// ---------- Tables and code ----------

/**
 * Table-cell identity. Formatting (emphasis, code spans, links, escapes) and spacing are removed;
 * signs, decimal points, operators and symbols are content, so -10.5 != 10.5 and <= != =.
 */
const cell = (v: string) => typographic(stripInline(v.replace(/\\([!-/:-@[-`{-~])/g, '$1'))).toLocaleLowerCase('en-US').replace(/\s+/g, ' ').trim();
function splitRow(line: string): string[] {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map(c => c.trim());
}
/** GitHub-style pipe tables: a header row, a delimiter row with one cell per header cell, then body rows. */
export function pipeTables(markdown: string): { header: string[]; rows: string[][] }[] {
  const lines = outsideFences(markdown);
  const tables: { header: string[]; rows: string[][] }[] = [];
  for (let i = 0; i + 1 < lines.length; i++) {
    const head = lines[i] ?? '', delimiter = lines[i + 1] ?? '';
    if (!head.includes('|') || !/^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/.test(delimiter) || splitRow(delimiter).length !== splitRow(head).length) continue;
    const rows: string[][] = [];
    let j = i + 2;
    while (j < lines.length && (lines[j] ?? '').includes('|')) rows.push(splitRow(lines[j++] ?? ''));
    tables.push({ header: splitRow(head), rows });
    i = j - 1;
  }
  return tables;
}
const sameCells = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((v, i) => cell(v) === cell(b[i] ?? ''));
/** One-to-one: each expected row claims its own returned row, so a dropped duplicate is a lost row. Returns the claimed indices. */
function matchRows(expected: readonly (readonly string[])[], returned: readonly (readonly string[])[]): number[] {
  const used = new Set<number>();
  return expected.flatMap(row => {
    const at = returned.findIndex((r, i) => !used.has(i) && sameCells(r, row));
    if (at < 0) return [];
    used.add(at);
    return [at];
  });
}

export type FidelityResult = 'exact' | 'flattened' | 'unfenced' | 'whitespace-altered' | 'entity-escaped' | 'partial' | 'missing';
/** Reported beside the result, never part of the `exact` gate. */
export type FidelityDiagnostic =
  | { readonly kind: 'none' }
  | { readonly kind: 'row-order'; readonly order: 'preserved' | 'reordered' }
  | { readonly kind: 'language'; readonly language: 'match' | 'mismatch' | 'missing' | 'not-expected' };
export function checkFidelity(expectation: FidelityExpectation, markdown: string): { readonly result: FidelityResult; readonly note: string; readonly diagnostic: FidelityDiagnostic } {
  const none = { kind: 'none' } as const;
  switch (expectation.kind) {
    case 'table': {
      for (const table of pipeTables(markdown)) {
        if (!sameCells(table.header, expectation.header)) continue;
        const claimed = matchRows(expectation.rows, table.rows);
        const diagnostic = { kind: 'row-order', order: claimed.every((at, i) => i === 0 || at > (claimed[i - 1] ?? -1)) ? 'preserved' : 'reordered' } as const;
        return claimed.length === expectation.rows.length
          ? { result: 'exact', note: `pipe table with ${claimed.length} expected rows`, diagnostic }
          : { result: 'partial', note: `${claimed.length}/${expectation.rows.length} rows kept as table rows`, diagnostic };
      }
      const cells = [...expectation.header, ...expectation.rows.flat()].filter(Boolean);
      return cells.every(c => hasPhrase(markdown, c))
        ? { result: 'flattened', note: 'cell text present but no pipe table with the expected header', diagnostic: none }
        : { result: 'missing', note: 'table cells absent', diagnostic: none };
    }
    case 'code': {
      const trim = (s: string) => s.replace(/[ \t]+$/gm, '').replace(/^\n+/, '').replace(/\n+$/, '');
      const want = trim(expectation.code.replace(/\r\n?/g, '\n'));
      const squash = (s: string) => s.replace(/\s+/g, '');
      const blocks = fencedBlocks(markdown);
      const exact = blocks.find(b => trim(b.code) === want);
      if (exact) {
        const language = expectation.language === null ? 'not-expected' : exact.language === null ? 'missing' : exact.language === expectation.language ? 'match' : 'mismatch';
        const lang = expectation.language && exact.language !== expectation.language ? `; language ${exact.language ?? 'none'} != ${expectation.language}` : '';
        return { result: 'exact', note: `fenced block preserved${lang}`, diagnostic: { kind: 'language', language } };
      }
      if (blocks.some(b => squash(b.code) === squash(want))) return { result: 'whitespace-altered', note: 'fenced, but indentation or line breaks changed', diagnostic: none };
      const escaped = want.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      if (escaped !== want && squash(markdown).includes(squash(escaped))) return { result: 'entity-escaped', note: 'code text HTML-entity escaped', diagnostic: none };
      if (squash(markdown.replace(/[`*_\\]/g, '')).includes(squash(want.replace(/[`*_\\]/g, '')))) return { result: 'unfenced', note: 'code text present outside a fenced block', diagnostic: none };
      return { result: 'missing', note: 'code absent', diagnostic: none };
    }
    default: { const exhaustive: never = expectation; return exhaustive; }
  }
}
