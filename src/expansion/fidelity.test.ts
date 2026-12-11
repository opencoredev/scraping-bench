// SCB-15 regressions for Markdown heading and table/code fidelity (decisions D3, D5, D10, D12).
// Inputs come from the audit reproductions in evidence/2026-10-29-v21-audit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sampleRows } from './fixtures.ts';
import * as markdown from './markdown.ts';
import { v21Tasks } from './tasks.ts';
import * as verify from './verify.ts';
import type { FidelityExpectation } from './schema.ts';

const pipe = (header: readonly string[], rows: readonly (readonly string[])[]) =>
  [`| ${header.join(' | ')} |`, `|${header.map(() => '---').join('|')}|`, ...rows.map(r => `| ${r.join(' | ')} |`)].join('\n');
const table = (header: [string, ...string[]], rows: [string[], ...string[][]]): FidelityExpectation => ({ kind: 'table', header, rows });

// repro-fidelity.ts "duplicate": two identical expected rows, one returned row.
test('D3 table: one returned row cannot satisfy two identical expected rows', () => {
  const r = markdown.checkFidelity(table(['Step'], [['Run'], ['Run']]), pipe(['Step'], [['Run']]));
  assert.equal(r.result, 'partial');
  assert.equal(markdown.checkFidelity(table(['Step'], [['Run'], ['Run']]), pipe(['Step'], [['Run'], ['Run']])).result, 'exact');
});

// repro-fidelity.ts "reordered": order is a diagnostic, not a gate.
test('D3 table: reordered rows stay exact and report rowOrder reordered', () => {
  const expect = table(['Plan'], [['Starter'], ['Team'], ['Scale']]);
  const reordered = markdown.checkFidelity(expect, pipe(['Plan'], [['Scale'], ['Team'], ['Starter']]));
  assert.equal(reordered.result, 'exact');
  assert.deepEqual(reordered.diagnostic, { kind: 'row-order', order: 'reordered' });
  assert.deepEqual(markdown.checkFidelity(expect, pipe(['Plan'], [['Starter'], ['Team'], ['Scale'], ['Extra']])).diagnostic, { kind: 'row-order', order: 'preserved' });
});

// repro-fidelity.ts "language": the label is a structured diagnostic.
test('D3 code: a wrong fence language stays exact with language mismatch as a diagnostic', () => {
  const code = { kind: 'code' as const, language: 'python', code: 'if x:\n    y()' };
  assert.deepEqual(markdown.checkFidelity(code, '```bash\nif x:\n    y()\n```'), { result: 'exact', note: 'fenced block preserved; language bash != python', diagnostic: { kind: 'language', language: 'mismatch' } });
  assert.deepEqual(markdown.checkFidelity(code, '```\nif x:\n    y()\n```').diagnostic, { kind: 'language', language: 'missing' });
  assert.deepEqual(markdown.checkFidelity(code, '```python\nif x:\n    y()\n```').diagnostic, { kind: 'language', language: 'match' });
  assert.deepEqual(markdown.checkFidelity({ ...code, language: null }, '```bash\nif x:\n    y()\n```').diagnostic, { kind: 'language', language: 'not-expected' });
});

test('D3 verifyTableCode puts row order and language into metrics, not the pass gate', () => {
  const fixture = v21Tasks.tasks.find(t => t.kind === 'table-code');
  assert.ok(fixture?.kind === 'table-code');
  const py = 'def backoff(attempt):\n    if attempt > 5:\n        return None\n    return 2 ** attempt';
  const sh = 'curl -H "Accept: application/json" https://api.example.test/v1/limits | jq \'.plans[] | select(.burst > 50)\'';
  const body = `| Plan | Requests per minute | Burst |\n| --- | --- | --- |\n| Scale | 6000 | 1000 |\n| Team | 600 | 100 |\n| Starter | 60 | 10 |\n\n\`\`\`py\n${py}\n\`\`\`\n\n\`\`\`bash\n${sh}\n\`\`\`\n`;
  const result = verify.verifyTableCode(fixture, body);
  assert.equal(result.verdict, 'pass');
  assert.deepEqual(result.metrics, { 'table#0.rowOrder': 'reordered', 'code#1.language': 'mismatch', 'code#2.language': 'match' });
});

// Sol plan review finding 2: prose normalisation erased a minus sign.
test('D3 table cells keep signs, operators and symbols', () => {
  const one = (want: string, got: string) => markdown.checkFidelity(table(['Value'], [[want]]), pipe(['Value'], [[got]])).result;
  assert.equal(one('-10.5', '10.5'), 'partial');
  assert.equal(one('+5', '5'), 'partial');
  assert.equal(one('<=', '='), 'partial');
  assert.equal(one('>=', '='), 'partial');
  assert.equal(one('C#', 'C'), 'partial');
  assert.equal(one('-10.5', '-10.5'), 'exact');
  assert.equal(one('-10.5', '−10.5'), 'exact');
  assert.equal(one('C#', '**C#**'), 'exact');
  assert.equal(one('a|b', 'a\\|b'), 'exact');
  assert.equal(one('6000', '6,000'), 'partial');
});

// audit-3 T2 and T4.
test('D12 GFM one-dash delimiter rows are tables, and a leading blank line inside a fence is not whitespace damage', () => {
  assert.equal(markdown.checkFidelity(table(['Plan', 'Burst'], [['Team', '100']]), '| Plan | Burst |\n|-|-|\n| Team | 100 |').result, 'exact');
  assert.equal(markdown.checkFidelity(table(['Plan', 'Burst'], [['Team', '100']]), '| Plan | Burst |\n|-|\n| Team | 100 |').result, 'flattened');
  assert.equal(markdown.checkFidelity({ kind: 'code', language: 'python', code: 'if x:\n    y()' }, '```python\n\n\nif x:\n    y()\n```').result, 'exact');
});

// Parent reproduction headingPunctuation.
test('D5 heading comparison keeps meaningful punctuation', () => {
  const h = (md: string) => markdown.headingFidelity({ markdown: md, expectedH1: 'C#', documentTitle: 'C# docs - Example' }).fidelity;
  assert.notEqual(h('# C'), 'exact-h1');
  assert.equal(h('# C#'), 'exact-h1');
  assert.equal(h('# c#'), 'exact-h1');
  assert.equal(h('# C# ¶'), 'exact-h1');
  assert.equal(markdown.headingFidelity({ markdown: '# C++', expectedH1: 'C', documentTitle: 'x' }).fidelity, 'other');
  assert.equal(markdown.headingFidelity({ markdown: '# It’s .NET — fast', expectedH1: "It's .NET - fast", documentTitle: 'x' }).fidelity, 'exact-h1');
});

// string-raw-excerpts.txt: String prepends the document title as `# ` and keeps the real H1 below.
const typerShape = [
  '# Development - Contributing - Typer', '', '[Skip to content](#development-contributing)', '', '[![Typer](../img/icon.svg)](./.. "Typer")', '', 'Typer', '',
  'Development - Contributing', '', '  ', '', 'Search', '[', '', 'fastapi/typer', '](https://github.com/fastapi/typer "Go to repository")', '',
  '*   [Typer](./..)', '*   [Features](../features/)', '*   [Learn](../tutorial/)', '*   [Release Notes](../release-notes/)', '',
  '# Development - Contributing[¶](#development-contributing "Permanent link")', '', 'First, you might want to see the basic ways to help Typer and get help.',
].join('\n');
const contextShape = [
  '# Retrieve a batch - Context.dev', '', '> ## Documentation Index', '> ', '> Fetch the complete documentation index at: [/llms.txt](https://docs.context.dev/llms.txt)', '',
  '[Skip to main content](#content-area)', '', 'Search...', '', '⌘K', 'Ask Assistant', '', '# Retrieve a batch', '', 'GET /v1/batches/{batch_id}',
].join('\n');

test('D10 String real shape: the prepended title is title-prepended, with the real H1 index; first-H1 gating still fails', () => {
  const typer = v21Tasks.tasks.find(t => t.id === 'v21-md-typer-contributing');
  const ctx = v21Tasks.tasks.find(t => t.id === 'v21-md-contextdev-retrieve-batch');
  assert.ok(typer?.kind === 'markdown-structure' && ctx?.kind === 'markdown-structure');
  assert.deepEqual(markdown.headingFidelity({ markdown: typerShape, expectedH1: typer.expectedH1, documentTitle: typer.documentTitle }), { fidelity: 'title-prepended', got: 'Development - Contributing - Typer', expectedAt: 1 });
  assert.deepEqual(markdown.headingFidelity({ markdown: contextShape, expectedH1: ctx.expectedH1, documentTitle: ctx.documentTitle }), { fidelity: 'title-prepended', got: 'Retrieve a batch - Context.dev', expectedAt: 1 });
  const sample = sampleRows(new Date('2026-10-29T00:00:00Z')).find(r => r.taskId === typer.id);
  assert.ok(sample?.outcome.kind === 'ok' && sample.outcome.data.track === 'scrape');
  assert.equal(markdown.headingFidelity({ markdown: sample.outcome.data.markdown, expectedH1: typer.expectedH1, documentTitle: typer.documentTitle }).fidelity, 'title-prepended');
  const graded = verify.verifyMarkdownStructure(typer, { evaluation: { kind: 'raw' }, answer: { kind: 'none' } }, typerShape);
  assert.equal(graded.verdict, 'fail');
  assert.equal(graded.metrics.headingFidelity, 'title-prepended');
  assert.equal(graded.metrics.expectedH1At, 1);
});

test('D10 an unrelated first H1 before the expected one is expected-h1-later, not title-prepended', () => {
  const args = { expectedH1: 'Retrieve a batch', documentTitle: 'Retrieve a batch - Context.dev' };
  assert.deepEqual(markdown.headingFidelity({ markdown: '# Navigation\n\n# Retrieve a batch\n', ...args }), { fidelity: 'expected-h1-later', got: 'Navigation', expectedAt: 1 });
  // A fenced fake H1 is never a candidate.
  assert.deepEqual(markdown.headingFidelity({ markdown: '# Retrieve a batch - Context.dev\n\n```md\n# Retrieve a batch\n```\n', ...args }), { fidelity: 'title-substituted', got: 'Retrieve a batch - Context.dev' });
});

// audit-3 F13 (M4).
test('D10 an HTML <h1> line counts as an H1 candidate', () => {
  const args = { expectedH1: 'Retrieve a batch', documentTitle: 'Retrieve a batch - Context.dev' };
  assert.deepEqual(markdown.headingFidelity({ markdown: '<h1 class="title">Retrieve a batch</h1>\n\nGET batch Authorization', ...args }), { fidelity: 'exact-h1', got: 'Retrieve a batch' });
  assert.deepEqual(markdown.headingFidelity({ markdown: '```html\n<h1>Retrieve a batch</h1>\n```\n', ...args }), { fidelity: 'missing', got: null });
});

// parent-heading-answer-repro.json: a correct raw H1 must not hide a wrong extracted heading. The frozen grader's
// text normalization erases punctuation, so answer equality uses the expansion heading identity instead.
test('D5 extracted heading equality keeps meaningful punctuation', () => {
  const base = v21Tasks.tasks.find(t => t.kind === 'markdown-structure');
  assert.ok(base?.kind === 'markdown-structure');
  const task = { ...base, id: 'synthetic-heading', documentTitle: 'C# docs - Example' };
  const extracted = (value: unknown) => ({ evaluation: { kind: 'agent' as const, model: 'claude-haiku-5-5' }, answer: { kind: 'extracted' as const, model: 'claude-haiku-5-5', value } });
  const answerCheck = (expectedH1: string, body: string, value: unknown) =>
    verify.verifyMarkdownStructure({ ...task, expectedH1 }, extracted(value), body).checks.find(c => c.name.startsWith('answer-exact'))?.pass;
  assert.equal(answerCheck('C#', '# C#', 'C'), false);
  assert.equal(answerCheck('C#', '# C#', 'C++'), false);
  assert.equal(answerCheck('-10.5', '# -10.5', '10.5'), false);
  assert.equal(answerCheck('C#', '# C#', { heading: 'c#' }), true);
  assert.equal(answerCheck('C#', '# C#', 'C# ¶'), true);
  assert.equal(answerCheck('C#', '# C#', 42), false);
});
