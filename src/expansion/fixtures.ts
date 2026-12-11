// Checked-in fixture bodies and a reproducible sample outcome set for exercising the CLI
// without any provider call. Sample rows model observed v2 behaviour and failure modes;
// they are inputs for the verifier, not measurements.
import type { z } from 'zod';
import { reviewRows, unitOf } from './accounting.ts';
import { manifestSchema, outcomeRowSchema, type Manifest, type OutcomeRow, type Telemetry } from './schema.ts';
import { resolveRotationKey, tokenFor, windowAt } from './freshness.ts';
import { v21Tasks } from './tasks.ts';

type RowInput = z.input<typeof outcomeRowSchema>;

export const graphqlPartialError = {
  data: { repository: { name: 'web-bench', stargazerCount: 1234, owner: { login: 'example', email: null }, releases: { nodes: [{ tagName: 'v2.1.0', isPrerelease: false }, { tagName: 'v2.0.0', isPrerelease: false }] } } },
  errors: [{ message: 'Field requires the user:email scope', path: ['repository', 'owner', 'email'], extensions: { code: 'INSUFFICIENT_SCOPES' } }],
};

export const tableCodePage = `<!doctype html><title>Rate limits</title><main><h1>Rate limits</h1>
<table><thead><tr><th>Plan</th><th>Requests per minute</th><th>Burst</th></tr></thead>
<tbody><tr><td>Starter</td><td>60</td><td>10</td></tr><tr><td>Team</td><td>600</td><td>100</td></tr><tr><td>Scale</td><td>6000</td><td>1000</td></tr></tbody></table>
<pre><code class="language-python">def backoff(attempt):
    if attempt &gt; 5:
        return None
    return 2 ** attempt</code></pre>
<pre><code class="language-bash">curl -H "Accept: application/json" https://api.example.test/v1/limits | jq '.plans[] | select(.burst &gt; 50)'</code></pre></main>`;

const billing = { usd: 0, basis: 'list-price' as const, credits: null };
const measured = (ms: number): Telemetry['firstByte'] => ({ kind: 'measured', ms, event: 'first-byte' });
const unknownPath: Telemetry['executionPath'] = { kind: 'unknown' };
const nav = '[Home](/) · [Docs](/docs) · [Pricing](/pricing) · [Blog](/blog)\n[Sign in](/login)\n';
const footer = '\n[Privacy policy](/privacy) [Terms of use](/terms)\n© 2026 Example. All rights reserved.\n';

export function sampleRows(now: Date): OutcomeRow[] {
  const startedAt = now.toISOString();
  const ok = (taskId: string, markdown: string, ms: number, extra: Partial<Pick<RowInput, 'answer' | 'telemetry' | 'lane'>> = {}): RowInput => ({
    taskId, provider: 'fake', lane: extra.lane ?? 'default', startedAt,
    outcome: { kind: 'ok', ms, billing, data: { track: 'scrape', markdown, finalUrl: null } },
    telemetry: extra.telemetry ?? { firstByte: measured(Math.round(ms * 0.3)), executionPath: unknownPath },
    answer: extra.answer ?? { kind: 'none' },
    evaluation: extra.answer?.kind === 'extracted' ? { kind: 'agent', model: extra.answer.model } : { kind: 'raw' },
  });
  const rotation = v21Tasks.tasks.find(t => t.kind === 'freshness');
  if (rotation?.kind !== 'freshness') throw new Error('freshness task missing from manifest');
  const key = resolveRotationKey(rotation.rotation.key, {});
  if (key.kind !== 'ok' || key.label !== 'demo') throw new Error('the offline sample needs the demo rotation key');
  const demo = { seed: key.secret, periodSeconds: rotation.rotation.periodSeconds, graceWindows: rotation.rotation.graceWindows };
  const current = windowAt(demo, now.getTime());
  const rows: RowInput[] = [
    // Hardened: real product body; Akamai challenge that repeats the product name in its title; challenge-shell nav only.
    ok('v21-hardened-amazon-js-good-parts', `${nav}# JavaScript: The Good Parts\nby Douglas Crockford (Author)\n\n${'Most programming languages contain good parts and bad parts. '.repeat(30)}\n\n## Product details\n- Publisher: O'Reilly Media; 1st edition\n- ISBN-13: 978-0596517748\n${footer}`, 2400, { telemetry: { firstByte: measured(610), executionPath: { kind: 'provider-reported', path: 'browser', field: 'metadata.renderMode' } } }),
    ok('v21-hardened-homedepot-dcd771c2', '# Access Denied\nDEWALT DCD771C2 Drill\nYou don\'t have permission to access "http://www.homedepot.com/p/204279858" on this server.\nReference #18.6f2d1402.1761600000.1a2b3c4d', 380),
    ok('v21-hardened-walmart-lego-10698', `${nav}# Robot or human?\nActivate and hold the button to confirm that you're human. Thank You!\n[LEGO Classic 10698](https://www.walmart.com/search?q=LEGO+Classic+10698)`, 520),
    // API fetch: exact body; fenced/escaped Markdown rendering of the same body; HTML error page; native 404 JSON.
    ok('v21-api-npm-pnpm-latest', JSON.stringify({ name: 'pnpm', version: '12.15.0', bin: { pnpm: 'bin/pnpm.cjs', pnpx: 'bin/pnpx.cjs' } }), 140, { telemetry: { firstByte: measured(95), executionPath: { kind: 'observed', path: 'http', how: 'direct fetch, no renderer' } } }),
    ok('v21-api-pypi-pydantic-settings', '```json\n{"info": {"name": "pydantic\\_settings", "version": "2.16.1"}, "urls": [{"url": "[https://files.pythonhosted.org/x.whl](https://files.pythonhosted.org/x.whl)"}], "releases": {"2.16.0": []}}\n```', 900),
    ok('v21-api-github-repo-node', '<!DOCTYPE html><html><body>Rate limit exceeded</body></html>', 300),
    // A pass-through provider that returns the target's own 404 body says so explicitly; a provider's own error envelope never counts.
    { taskId: 'v21-api-github-missing-repo', provider: 'fake', lane: 'default', startedAt, outcome: { kind: 'error', error: 'http-4xx', status: 404, message: 'HTTP 404', nativeErrorBody: JSON.stringify({ message: 'Not Found', documentation_url: 'https://docs.github.com/rest/repos/repos#get-a-repository', status: '404' }), ms: 210, billing },
      telemetry: { firstByte: measured(180), executionPath: unknownPath, sourceStatus: { kind: 'observed', status: 404, how: 'sample: pass-through provider reports the target status' }, bodyOrigin: { kind: 'target', how: 'sample: pass-through provider returns the target response body verbatim' } }, answer: { kind: 'none' }, evaluation: { kind: 'raw' } },
    ok('v21-api-graphql-partial-error', JSON.stringify(graphqlPartialError), 120),
    // Markdown structure: String's v2 Typer shape (document title prepended as the first H1, real H1 kept below); the correct Context shape with nav bloat.
    ok('v21-md-typer-contributing', `# Development - Contributing - Typer\n\n${nav}\n# Development - Contributing[¶](#development-contributing "Permanent link")\n\nFirst, you might want to see the basic ways to help Typer and get help.\n\nCreate a virtual environment, then pip install the requirements.\n${footer}`, 1600, { answer: { kind: 'extracted', model: 'claude-haiku-5-5', value: { heading: 'Development - Contributing - Typer' } } }),
    ok('v21-md-contextdev-retrieve-batch', `${nav.repeat(4)}# Retrieve a batch\n\nGET /v1/batches/{batch_id}\n\nSend your API key in the Authorization header to retrieve a batch.\n${footer}`, 1300, { answer: { kind: 'extracted', model: 'claude-haiku-5-5', value: { heading: 'Retrieve a batch' } }, lane: 'tuned' }),
    // Fidelity: table kept, Python indentation flattened, bash command left unfenced.
    ok('v21-fidelity-fixture-table-code', '# Rate limits\n\n| Plan | Requests per minute | Burst |\n| --- | --- | --- |\n| Starter | 60 | 10 |\n| Team | 600 | 100 |\n| Scale | 6000 | 1000 |\n\n```python\ndef backoff(attempt):\nif attempt > 5:\nreturn None\nreturn 2 ** attempt\n```\n\ncurl -H "Accept: application/json" https://api.example.test/v1/limits | jq \'.plans[] | select(.burst > 50)\'\n', 700),
    // PDF: binary passthrough.
    ok('v21-pdf-rfc9110', '%PDF-1.5\n%âãÏÓ\n1 0 obj\n<< /Type /Catalog >>\nendobj\nstream\n\u0001\u0002\u0003��\nendstream', 3100, { telemetry: { firstByte: { kind: 'unavailable', reason: 'SDK buffers the response body' }, executionPath: unknownPath } }),
    // Drift: the observed v2 String answer (2.16.1 vs frozen 2.16.0), and a raw-mode body.
    ok('v21-drift-pypi-pydantic-settings', '# pydantic-settings 2.16.1\n\nRelease history\n\n2.16.1\n2.16.0', 290, { answer: { kind: 'extracted', model: 'claude-haiku-5-5', value: { version: '2.16.1' } } }),
    ok('v21-drift-npm-pnpm', '# pnpm\n\n12.15.0 • Public • Published 3 days ago', 410),
    // Freshness: current token, and a token three windows old (cached copy).
    ok('v21-fresh-rotation-60s', `# Rotation status\nCurrent build token: ${tokenFor(demo, current)}`, 800, { lane: 'tuned' }),
    { ...ok('v21-fresh-rotation-60s', `# Rotation status\nCurrent build token: ${tokenFor(demo, current - 3)}`, 150), provider: 'oracle' },
    // Provider errors that must stay errors: timeout and network failure.
    { taskId: 'v21-hardened-saks-returns', provider: 'fake', lane: 'default', startedAt, outcome: { kind: 'error', error: 'timeout', status: null, message: 'timed out after 60000ms', ms: 60000, billing }, telemetry: { firstByte: { kind: 'unavailable', reason: 'no byte before timeout' }, executionPath: unknownPath }, answer: { kind: 'none' }, evaluation: { kind: 'raw' } },
    { taskId: 'v21-hardened-gucci-care', provider: 'fake', lane: 'default', startedAt, outcome: { kind: 'error', error: 'network', status: null, message: 'ECONNRESET', ms: 40, billing }, telemetry: { firstByte: { kind: 'unavailable', reason: 'connection reset' }, executionPath: unknownPath }, answer: { kind: 'none' }, evaluation: { kind: 'raw' } },
  ];
  return rows.map(r => outcomeRowSchema.parse(r));
}

/** The task manifest with the sample's own units as its expected cohort, so the sample outcomes form a complete report. */
export const sampleManifest = (rows: readonly OutcomeRow[]): Manifest =>
  manifestSchema.parse({ ...v21Tasks, cohort: { kind: 'expected', units: reviewRows(rows, { kind: 'none' }).rows.map(unitOf) } });
