// SCB-15 regressions for the protected-site, API, PDF and freshness verifiers
// (decisions D8, D9, D11, D12). Inputs: audit-3 adversarial rows and real block bodies.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reviewRows } from './accounting.ts';
import * as freshness from './freshness.ts';
import { bodyIntegrity } from './json.ts';
import { outcomeRowSchema, type ExpansionKind, type OutcomeRow, type TaskOf } from './schema.ts';
import { v21Tasks } from './tasks.ts';
import { detectBlock } from './text.ts';
import * as verify from './verify.ts';

function task<K extends ExpansionKind>(id: string, kind: K): TaskOf<K> {
  const found = v21Tasks.tasks.find((t): t is TaskOf<K> => t.id === id && t.kind === kind);
  if (!found) throw new Error(`no ${kind} task ${id}`);
  return found;
}
const billing = { usd: 0, basis: 'list-price', credits: null };
const baseTelemetry = { firstByte: { kind: 'unavailable', reason: 'test' }, executionPath: { kind: 'unknown' } };
const errorRow = (taskId: string, error: string, status: number | null, nativeErrorBody: string, telemetryExtra: Record<string, unknown> = {}): OutcomeRow => outcomeRowSchema.parse({
  taskId, provider: 'fake', lane: 'default', startedAt: '2026-10-29T12:00:00.000Z',
  outcome: { kind: 'error', error, status, message: `HTTP ${status}`, nativeErrorBody, ms: 900, billing },
  telemetry: { ...baseTelemetry, ...telemetryExtra }, answer: { kind: 'none' }, evaluation: { kind: 'raw' },
});
const reviewed = (row: OutcomeRow) => { const [one] = reviewRows([row], { kind: 'none' }).rows; if (!one) throw new Error('no row'); return one; };
const noLive: verify.LiveLookup = async () => ({ kind: 'unavailable', url: 'test', reason: 'test' });
const verdictOf = async (row: OutcomeRow) => {
  const target = v21Tasks.tasks.find(t => t.id === row.taskId);
  if (!target) throw new Error(`no task ${row.taskId}`);
  return (await verify.verifyRow(target, reviewed(row), { live: noLive, rotationKeys: new Map() })).verdict;
};

// audit-3 A7-A9: provider quota, rate-limit and gateway bodies are not the target's JSON.
test('D8 api-fetch: provider error envelopes are provider-error, even with an observed target status', async () => {
  const pypi = 'v21-api-pypi-pydantic-settings';
  assert.equal(await verdictOf(errorRow(pypi, 'http-4xx', 402, JSON.stringify({ error: 'Payment required: insufficient credits' }))), 'provider-error');
  assert.equal(await verdictOf(errorRow(pypi, 'rate-limited', 429, JSON.stringify({ message: 'Too many requests' }))), 'provider-error');
  assert.equal(await verdictOf(errorRow(pypi, 'http-5xx', 502, '<html><body>Bad gateway</body></html>')), 'provider-error');
  const observedOnly = { sourceStatus: { kind: 'observed', status: 200, how: 'provider metadata.statusCode' } };
  assert.equal(await verdictOf(errorRow(pypi, 'http-4xx', 402, JSON.stringify({ error: 'quota' }), observedOnly)), 'provider-error');
  assert.equal(await verdictOf(errorRow(pypi, 'http-4xx', 402, JSON.stringify({ error: 'quota' }), { bodyOrigin: { kind: 'provider' } })), 'provider-error');
});

test('D8 api-fetch: a genuine target 404 body with explicit target origin is graded', async () => {
  const body = JSON.stringify({ message: 'Not Found', documentation_url: 'https://docs.github.com/rest/repos/repos#get-a-repository', status: '404' });
  const target = { bodyOrigin: { kind: 'target', how: 'provider passes the target response through verbatim' }, sourceStatus: { kind: 'observed', status: 404, how: 'provider metadata.statusCode' } };
  assert.equal(await verdictOf(errorRow('v21-api-github-missing-repo', 'http-4xx', 404, body, target)), 'pass');
  assert.equal(await verdictOf(errorRow('v21-api-github-missing-repo', 'http-4xx', 404, body)), 'provider-error');
  assert.deepEqual(outcomeRowSchema.parse(errorRow('v21-api-github-missing-repo', 'http-4xx', 404, body)).telemetry.bodyOrigin, { kind: 'unknown' });
});

// audit-3 H11 (real Akamai 403 shape in the provider's error body) and H12 (product body in an error).
test('D8 hardened: a strong challenge in a provider error body is blocked, with the provider failure kept', async () => {
  const akamai = '<html><head><title>Access Denied</title></head><body><h1>Access Denied</h1>You don\'t have permission to access "http://www.homedepot.com/p/204279858" on this server.<p>Reference #18.6f2d1402.1761600000.1a2b3c4d</p></body></html>';
  const row = errorRow('v21-hardened-homedepot-dcd771c2', 'http-4xx', 403, akamai);
  const result = await verify.verifyRow(task('v21-hardened-homedepot-dcd771c2', 'hardened'), reviewed(row), { live: noLive, rotationKeys: new Map() });
  assert.equal(result.verdict, 'blocked');
  assert.match(result.checks[0]?.note ?? '', /http-4xx: HTTP 403/);
  assert.match(result.checks[0]?.note ?? '', /akamai/);
  assert.equal(await verdictOf(errorRow('v21-hardened-amazon-js-good-parts', 'http-4xx', 403, 'Great book. Amazon made me solve a captcha to post this review.')), 'provider-error');
});

const hd = task('v21-hardened-homedepot-dcd771c2', 'hardened');
const hdBody = `# DEWALT 20V MAX Cordless 1/2 in. Drill/Driver Kit\nModel # DCD771C2\n\n${'Compact, lightweight design fits into tight areas. High performance motor delivers 300 unit watts out. '.repeat(15)}\n\n## Specifications\n- Chuck Size: 1/2 in.\n`;
const nordstrom = task('v21-hardened-nordstrom-returns', 'hardened');
const nordBody = `# Return Policy\n\n${'We want you to love what you ordered. If something is not right, you can return it with a receipt for a refund to the original form of payment. '.repeat(8)}\n`;

// audit-3 F3 (H14-H18): soft blocks pass the content regexes; finalUrl was ignored.
test('D9 finalUrl: homepage, search and blocked redirects are soft-block; harmless variants pass', () => {
  const home = `# Nordstrom\n\n${'Shop the latest from top brands. '.repeat(30)}\n\nFree returns. Return policy: refunds to the original form of payment.\n`;
  assert.equal(verify.verifyHardened(nordstrom, home, 'https://www.nordstrom.com/').verdict, 'soft-block');
  assert.equal(verify.verifyHardened(hd, hdBody, 'https://www.homedepot.com/s/DCD771C2').verdict, 'soft-block');
  assert.equal(verify.verifyHardened(hd, hdBody, 'https://www.homedepot.com/blocked').verdict, 'soft-block');
  const lowes = task('v21-hardened-lowes-dcd771c2', 'hardened');
  const listing = `# Results for "DCD771C2"\n\n${'DEWALT 20-Volt Max 1/2-in Brushed Cordless Drill (2-Batteries Included, Charger Included and Soft Bag included). '.repeat(15)}\n\nItem #3378586 Model #DCD771C2\n`;
  assert.equal(verify.verifyHardened(lowes, listing, 'https://www.lowes.com/search?searchTerm=DCD771C2').verdict, 'soft-block');
  // Same identity after URL normalisation: fragment, a non-root trailing slash, declared tracking parameters.
  assert.equal(verify.verifyHardened(hd, hdBody, `${hd.url}/?utm_source=x&gclid=1#specs`).verdict, 'pass');
  assert.equal(verify.verifyHardened(hd, hdBody, hd.url.replace('https://www.homedepot.com', 'HTTPS://WWW.HOMEDEPOT.COM:443')).verdict, 'pass');
  // Paths are not lowercased and an unrelated host at the same path does not match.
  assert.equal(verify.verifyHardened(hd, hdBody, hd.url.toLowerCase()).verdict, 'soft-block');
  assert.equal(verify.verifyHardened(hd, hdBody, hd.url.replace('www.homedepot.com', 'evil.example')).verdict, 'soft-block');
  // Absent finalUrl is a diagnostic, not a failure.
  const absent = verify.verifyHardened(hd, hdBody, null);
  assert.equal(absent.verdict, 'pass');
  assert.equal(absent.metrics.finalUrl, 'not reported');
});

test('D9 finalUrl: semantic queries are kept; locale moves and the Nordstrom move need explicit aliases', () => {
  const walmart = task('v21-hardened-walmart-lego-10698', 'hardened');
  const results = `# Results for "LEGO Classic 10698"\n\n${'LEGO Classic Large Creative Brick Box 10698 Building Toy Set. 4.8 stars. '.repeat(20)}\n`;
  assert.equal(verify.verifyHardened(walmart, results, 'https://www.walmart.com/search?q=LEGO+Classic+10698&utm_medium=x').verdict, 'pass');
  assert.equal(verify.verifyHardened(walmart, results, 'https://www.walmart.com/search?q=LEGO').verdict, 'soft-block');
  assert.equal(verify.verifyHardened(nordstrom, nordBody, 'https://www.nordstrom.com/browse/services/return-policy').verdict, 'pass');
  assert.equal(verify.verifyHardened(nordstrom, nordBody, 'https://www.nordstrom.com/browse/services/return-policy/').verdict, 'pass');
  const gucci = task('v21-hardened-gucci-care', 'hardened');
  const care = `# Client Services\n\n${'Our client advisors help with shipping, returns and repairs for every order. '.repeat(12)}\n`;
  assert.equal(verify.verifyHardened(gucci, care, 'https://www.gucci.com/uk/en_gb/st/client-services').verdict, 'soft-block');
  assert.equal(verify.verifyHardened({ ...gucci, acceptedFinalUrls: ['https://www.gucci.com/uk/en_gb/st/client-services'] }, care, 'https://www.gucci.com/uk/en_gb/st/client-services').verdict, 'pass');
});

// Real Saks 403 captured by audit 3 (live-fetch-log #6). Opaque DataDome token values shortened.
const saksHtml = `<html lang="en"><head><title>saksfifthavenue.com</title><style>#cmsg{animation: A 1.5s;}@keyframes A{0%{opacity:0;}99%{opacity:0;}100%{opacity:1;}}</style></head><body style="margin:0"><p id="cmsg">Please enable JS and disable any ad blocker</p><script data-cfasync="false">var dd={'rt':'c','cid':'AHrl','hsh':'5254','t':'bv','qp':'','s':46341,'e':'3739','host':'geo.captcha-delivery.com','cookie':'h91u'}</script><script data-cfasync="false" src="https://ct.captcha-delivery.com/c.js"></script></body></html>`;
const saksText = '# saksfifthavenue.com\n\nPlease enable JS and disable any ad blocker\n';
// Real Walmart /blocked page captured by audit 3 (live-fetch-log #4), excerpt and its rendered text.
const walmartHtml = `<h1 class="heading heading-d sign-in-widget">\n    Robot or human?\n</h1>\n<div class="re-captcha">\n  <p class="bot-message" id=message>Activate and hold the button to confirm that you’re human. Thank You!</p>\n  <div id="px-captcha" style="margin:16px"></div>\n</div>\n<script>\nwindow._pxAppId = 'PXu6b0qd2S';\n</script>`;
const walmartText = 'Robot or human?\n\nActivate and hold the button to confirm that you’re human. Thank You!\n\nTerms of Use Privacy Policy';

// audit-3 F5 (H5) and F9 (H8), Sol finding 8.
test('D11 DataDome: the real rendered text is blocked; markers make it strong', () => {
  const saks = task('v21-hardened-saks-returns', 'hardened');
  assert.equal(verify.verifyHardened(saks, saksText, null).verdict, 'blocked');
  assert.deepEqual(detectBlock(saksText).map(s => `${s.vendor}:${s.strength}`), ['datadome:weak']);
  assert.ok(detectBlock(saksHtml).some(s => s.vendor === 'datadome' && s.strength === 'strong'));
});

test('D11 PerimeterX: explicit markers or human-verification context; ordinary "press and hold" text is no signal', () => {
  assert.ok(detectBlock(walmartHtml).some(s => s.vendor === 'perimeterx' && s.strength === 'strong'));
  assert.ok(detectBlock(walmartText).some(s => s.strength === 'strong'));
  assert.ok(detectBlock('Press & Hold\n\nPlease confirm you are a human by holding the button.').some(s => s.vendor === 'perimeterx' && s.strength === 'strong'));
  assert.deepEqual(detectBlock('Press and hold the trigger lock.'), []);
  const review = `${hdBody}\n## Customer Reviews\nTo change bits you press and hold the trigger lock while turning the chuck. Love it.\n`;
  assert.equal(verify.verifyHardened(hd, review, null).verdict, 'pass');
});

// audit-3 P4, P3; real pdftotext output of rfc9110.pdf (first lines).
test('D12 PDF: the official "RFC: 9110" header passes; U+FFFD ligature residue is text, not binary', () => {
  const pdf = task('v21-pdf-rfc9110', 'pdf');
  const extracted = '   Stream:          Internet Engineering Task Force (IETF)\n   RFC:             9110\n   STD:             97\n   Category:        Standards Track\n   Published:       June 2022\n   Authors:         R. Fielding, Ed.  M. Nottingham, Ed.    J. Reschke, Ed.\n\n  RFC 9110\n  HTTP Semantics\n\n  Abstract\n';
  assert.equal(verify.verifyPdf(pdf, extracted).verdict, 'pass');
  const ligatures = `RFC: 9110 R. Fielding HTTP Semantics ${'The �eld value is de�ned. '.repeat(3)}${'x'.repeat(60)}`;
  assert.equal(verify.verifyPdf(pdf, ligatures).verdict, 'pass');
  assert.equal(verify.verifyPdf(pdf, '%PDF-1.7\n1 0 obj').verdict, 'raw-binary');
  assert.equal(verify.verifyPdf(pdf, 'RFC: 9110 Fielding HTTP Semantics \u0001\u0002\u0003\u0004\u0005\u0006'.repeat(2)).verdict, 'raw-binary');
});

// audit-3 A2, A11 (F16).
test('D12 JSON inside <pre> or after a BOM is mangled, not malformed', () => {
  const npm = JSON.stringify({ name: 'pnpm', version: '12.15.0', bin: { pnpm: 'bin/pnpm.cjs' } });
  const pre = bodyIntegrity(`<pre>${npm.replace(/"/g, '&quot;')}</pre>`);
  assert.equal(pre.kind, 'mangled');
  assert.deepEqual(pre.kind === 'mangled' && pre.damage, ['pre-wrapper', 'html-entities']);
  const bom = bodyIntegrity(`﻿${npm}`);
  assert.deepEqual(bom.kind === 'mangled' && bom.damage, ['bom']);
  assert.equal(bodyIntegrity(`${npm}\n\nSource: registry.npmjs.org`).kind, 'malformed');
});

// audit-3 F10 plus the freshness key contract amendment.
test('D12 freshness: demo keys are labelled demo; campaign keys come from env, match the manifest hash, and never fall back', () => {
  const secret = 'campaign-secret-key-0123456789';
  const campaign = { kind: 'campaign' as const, env: 'WEB_BENCH_ROTATION_KEY', sha256: verify.sha256(secret) };
  assert.deepEqual(freshness.resolveRotationKey({ kind: 'demo', seed: 'web-bench-v21-rotation-seed' }, {}), { kind: 'ok', label: 'demo', secret: 'web-bench-v21-rotation-seed' });
  assert.deepEqual(freshness.resolveRotationKey(campaign, { WEB_BENCH_ROTATION_KEY: secret }), { kind: 'ok', label: 'campaign', secret });
  assert.equal(freshness.resolveRotationKey(campaign, {}).kind, 'refused');
  assert.equal(freshness.resolveRotationKey(campaign, { WEB_BENCH_ROTATION_KEY: 'web-bench-v21-rotation-seed' }).kind, 'refused');
  const fresh = task('v21-fresh-rotation-60s', 'freshness');
  assert.deepEqual(fresh.rotation.key, { kind: 'demo', seed: 'web-bench-v21-rotation-seed' });
});
