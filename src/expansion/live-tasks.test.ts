import { test } from 'node:test';
import assert from 'node:assert/strict';
import { liveHardened } from './live-tasks.ts';
import { verifyHardened } from './verify.ts';

// Every retail check must fail on bodies that only echo what a challenge, a menu or the request itself would carry.
const phrases = (t: (typeof liveHardened)[number]) => t.assertions.map(a => (a.kind === 'phrase' ? a.text : a.kind === 'any-phrase' ? a.texts[0] : ''));
const pad = 'Lorem ipsum dolor sit amet. '.repeat(80);

test('retail checks fail on a title and URL echo', () => {
  for (const t of liveHardened) {
    const slug = new URL(t.url).pathname.replace(/[-/_.]+/g, ' ');
    const verdict = verifyHardened(t, `# ${slug}\n\n${t.url}\n\n${pad}`, t.url).verdict;
    assert.equal(verdict, 'fail', t.id);
  }
});

test('retail checks fail when the phrases appear only as navigation links', () => {
  for (const t of liveHardened) {
    const nav = phrases(t).map(p => `- [${p}](${t.url}#nav)`).join('\n');
    assert.notEqual(verifyHardened(t, `${nav}\n\n${pad}`, t.url).verdict, 'pass', t.id);
  }
});

test('a challenge page is blocked even when it repeats the phrases', () => {
  for (const t of liveHardened) {
    const verdict = verifyHardened(t, `Just a moment...\n\nChecking your browser before accessing ${t.site}.\n\n${phrases(t).join('. ')}\n\n${pad}`, t.url).verdict;
    assert.ok(verdict === 'blocked' || verdict === 'ambiguous-block', `${t.id}: ${verdict}`);
  }
});

test('genuine body text with every phrase passes and a redirect is a soft block', () => {
  for (const t of liveHardened) {
    const body = `${phrases(t).map(p => `The page says ${p} in its body text.`).join('\n\n')}\n\n${pad}`;
    assert.equal(verifyHardened(t, body, t.url).verdict, 'pass', t.id);
    assert.equal(verifyHardened(t, body, `https://${new URL(t.url).host}/`).verdict, 'soft-block', t.id);
  }
});

test('a documented correction drops one named phrase and leaves the frozen manifest untouched', async () => {
  const { applyCorrections } = await import('./live-cli.ts');
  const { manifestSchema } = await import('./schema.ts');
  const walmart = liveHardened.find(t => t.id === 'live-walmart-pdp-lego-10698');
  if (!walmart) throw new Error('fixture');
  const manifest = manifestSchema.parse({ formatVersion: 1, version: 'v2.1', tasks: [walmart], cohort: { kind: 'submitted-only' } });
  const before = JSON.stringify(manifest);
  const fixed = applyCorrections(manifest, [{ taskId: walmart.id, kind: 'drop-assertion', text: 'Visit the LEGO Store', foundAt: '2026-10-30T05:10:00.000Z', reason: 'link text', short: 'link' }]);
  const task = fixed.tasks[0];
  assert.ok(task?.kind === 'hardened' && task.assertions.length === walmart.assertions.length - 1);
  assert.equal(JSON.stringify(manifest), before);
  const linked = `Minimum recommended age 4 years\n\nProduct line LEGO Classic\n\n[Visit the LEGO Store](https://www.walmart.com/brand/lego/10030096)\n\n${'Lorem ipsum dolor sit amet. '.repeat(60)}`;
  assert.equal(verifyHardened(walmart, linked, walmart.url).verdict, 'fail');
  assert.ok(task?.kind === 'hardened' && verifyHardened(task, linked, walmart.url).verdict === 'pass');
  assert.throws(() => applyCorrections(manifest, [{ taskId: walmart.id, kind: 'drop-assertion', text: 'not a phrase', foundAt: '2026-10-30T05:10:00.000Z', reason: 'x', short: 'x' }]));
});
