import { normalizeText } from '../grade/index.ts';
import type { TextAssertion } from './schema.ts';

export interface Check { readonly name: string; readonly pass: boolean; readonly note: string }

/** Lines that hold only links, bullets and at most a few other words: site navigation, footers, breadcrumbs. */
export function isNavLine(line: string): boolean {
  const links = line.match(/!?\[[^\]]*\]\([^)]*\)/g) ?? [];
  if (links.length === 0) return false;
  const rest = line.replace(/!?\[[^\]]*\]\([^)]*\)/g, ' ').replace(/[\s*\-+|>•·/]+/g, ' ').trim();
  return rest.split(' ').filter(Boolean).length <= 3;
}
const boilerplate = /\b(?:skip to (?:main )?content|accept (?:all )?cookies|cookie (?:policy|preferences|settings)|we use cookies|sign in|create (?:an )?account|subscribe to (?:our )?newsletter|all rights reserved|privacy policy|terms (?:of use|and conditions)|do not sell or share)\b|©/i;
export const isBoilerplateLine = (line: string): boolean => boilerplate.test(line) && line.length < 200;

/**
 * Main-content text: link targets, bare URLs, images, nav-only and boilerplate lines removed,
 * so a page title, brand name or URL slug cannot satisfy a content assertion.
 */
export function mainContent(markdown: string): string {
  return markdown.split('\n')
    .filter(line => !isNavLine(line) && !isBoilerplateLine(line))
    .map(line => line.replace(/!\[[^\]]*\]\([^)]*\)/g, ' ').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/https?:\/\/\S+/g, ' '))
    .join('\n');
}

export const hasPhrase = (text: string, phrase: string): boolean => ` ${normalizeText(text)} `.includes(` ${normalizeText(phrase)} `);

export function checkAssertion(assertion: TextAssertion, text: string): Check {
  switch (assertion.kind) {
    case 'phrase': return { name: `phrase:${assertion.text}`, pass: hasPhrase(text, assertion.text), note: assertion.why };
    case 'any-phrase': return { name: `any:${assertion.texts.join('|')}`, pass: assertion.texts.some(t => hasPhrase(text, t)), note: assertion.why };
    case 'pattern': return { name: `pattern:${assertion.source}`, pass: new RegExp(assertion.source, assertion.flags).test(text), note: assertion.why };
    default: { const exhaustive: never = assertion; return exhaustive; }
  }
}

// ---------- Block and challenge detection ----------

export interface BlockSignal { readonly vendor: string; readonly strength: 'strong' | 'weak'; readonly match: string }
const signatures: readonly { vendor: string; strength: 'strong' | 'weak'; pattern: RegExp }[] = [
  { vendor: 'cloudflare', strength: 'strong', pattern: /just a moment\.\.\.|checking your browser before accessing|cf-chl-|attention required! \| cloudflare|enable javascript and cookies to continue/i },
  { vendor: 'akamai', strength: 'strong', pattern: /access denied[\s\S]{0,300}you don'?t have permission to access|reference #\d+\.[0-9a-f]+\.\d+/i },
  { vendor: 'perimeterx', strength: 'strong', pattern: /px-captcha|_pxAppId|\bperimeterx\b|human verification challenge|human-challenge/i },
  { vendor: 'walmart', strength: 'strong', pattern: /robot or human\?/i },
  { vendor: 'amazon', strength: 'strong', pattern: /enter the characters you see below|sorry, we just need to make sure you'?re not a robot|to discuss automated access to amazon data/i },
  { vendor: 'datadome', strength: 'strong', pattern: /captcha-delivery\.com|\bdatadome\b|\bdd=\{[^}]*'(?:cid|hsh)'/i },
  // DataDome's rendered challenge text; its script markers disappear when the page is converted to Markdown.
  { vendor: 'datadome', strength: 'weak', pattern: /please enable js and disable any ad ?blocker/i },
  { vendor: 'incapsula', strength: 'strong', pattern: /request unsuccessful\. incapsula incident id/i },
  { vendor: 'generic', strength: 'weak', pattern: /\bcaptcha\b|are you a (?:human|robot)|unusual traffic from your (?:computer )?network|verify (?:that )?you are (?:a )?human|access (?:to this page )?(?:has been )?denied/i },
];
/** "Press and hold" is ordinary product-manual wording; it is a PerimeterX challenge only next to human-verification wording. */
const pressAndHold = /(?:press|activate) (?:&|and) hold/gi;
const humanCheck = /\bhuman\b|\brobot\b|\bverif(?:y|ication)\b|\bcaptcha\b/i;
/** Detects challenge pages from the body alone, independently of any content assertion. */
export function detectBlock(text: string): BlockSignal[] {
  const found: BlockSignal[] = [];
  for (const s of signatures) {
    const match = s.pattern.exec(text);
    if (match) found.push({ vendor: s.vendor, strength: s.strength, match: match[0].slice(0, 80) });
  }
  const held = [...text.matchAll(pressAndHold)].find(m => humanCheck.test(text.slice(Math.max(0, m.index - 300), m.index + m[0].length + 300)));
  if (held && !found.some(s => s.vendor === 'perimeterx')) found.push({ vendor: 'perimeterx', strength: 'strong', match: held[0] });
  return found;
}

// ---------- Size estimate ----------

/**
 * Transparent size heuristic: ceil(characters / 4). It is not a tokenizer count and is
 * labelled as an estimate wherever it is reported.
 */
export const estimateTokens = (text: string): number => Math.ceil(text.length / 4);
export const TOKEN_ESTIMATOR = 'ceil(chars/4) heuristic; not a tokenizer count';
