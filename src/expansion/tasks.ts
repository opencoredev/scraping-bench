// Concrete v2.1 expansion tasks. Separate from tasks/*.json; frozen v2 keys are referenced, never edited.
import type { ExpansionTask, Manifest } from './schema.ts';

const unverified = (reason: string) => ({ kind: 'unverified' as const, reason });
const RETAIL = 'not fetched from this build; confirm assertions with a browser fetch on isolated compute before freezing';
const PDP_INSTRUCTION = 'Fetch this page and return its main content as Markdown.';

// Product identifiers and spec text are asserted instead of prices, which change by
// region, promotion and stock. Each also needs main-content length so a challenge page
// that repeats the product name in its <title> cannot pass.
const hardened: ExpansionTask[] = [
  { kind: 'hardened', id: 'v21-hardened-amazon-js-good-parts', retailer: 'amazon', site: 'amazon.com', pageType: 'product', url: 'https://www.amazon.com/dp/0596517742', instruction: PDP_INSTRUCTION, live: unverified(RETAIL), volatility: ['price', 'stock', 'geolocation'], minContentChars: 1500, acceptedFinalUrls: [],
    assertions: [
      { kind: 'phrase', text: 'Douglas Crockford', why: 'author byline in the product body' },
      { kind: 'any-phrase', texts: ['978-0596517748', '9780596517748'], why: 'ISBN-13 from product details, absent from title and nav' },
      { kind: 'any-phrase', texts: ["O'Reilly Media", 'O Reilly Media'], why: 'publisher in product details' },
    ] },
  { kind: 'hardened', id: 'v21-hardened-homedepot-dcd771c2', retailer: 'homedepot', site: 'homedepot.com', pageType: 'product', url: 'https://www.homedepot.com/p/DEWALT-20V-MAX-Cordless-1-2-in-Drill-Driver-2-20V-1-3Ah-Batteries-Charger-and-Bag-DCD771C2/204279858', instruction: PDP_INSTRUCTION, live: unverified(RETAIL), volatility: ['price', 'stock', 'geolocation'], minContentChars: 1500, acceptedFinalUrls: [],
    assertions: [
      { kind: 'phrase', text: 'DCD771C2', why: 'model number in specifications (URL slug is stripped before checking)' },
      { kind: 'pattern', source: '\\b(?:chuck size|1/2 in)\\b', flags: 'i', why: 'chuck specification' },
      { kind: 'pattern', source: '\\b(?:specifications|product details)\\b', flags: 'i', why: 'spec section rendered, not only a hero card' },
    ] },
  { kind: 'hardened', id: 'v21-hardened-lowes-dcd771c2', retailer: 'lowes', site: 'lowes.com', pageType: 'product', url: 'https://www.lowes.com/pd/DEWALT-20-Volt-Max-1-2-in-Cordless-Drill-Charger-Included/3378586', instruction: PDP_INSTRUCTION, live: unverified(`${RETAIL}; item number unconfirmed`), volatility: ['price', 'stock', 'geolocation', 'catalog-rotation'], minContentChars: 1500, acceptedFinalUrls: [],
    assertions: [
      { kind: 'phrase', text: 'DCD771C2', why: 'model number in specifications' },
      { kind: 'pattern', source: '\\b(?:specifications|item #|model #)', flags: 'i', why: 'spec block rendered' },
    ] },
  { kind: 'hardened', id: 'v21-hardened-walmart-lego-10698', retailer: 'walmart', site: 'walmart.com', pageType: 'product', url: 'https://www.walmart.com/search?q=LEGO+Classic+10698', instruction: 'Fetch this search results page and return its main content as Markdown.', live: unverified(`${RETAIL}; uses search because Walmart item ids rotate`), volatility: ['price', 'stock', 'geolocation', 'catalog-rotation'], minContentChars: 1200, acceptedFinalUrls: [],
    assertions: [
      { kind: 'phrase', text: '10698', why: 'set number in result titles (query string stripped before checking)' },
      { kind: 'pattern', source: 'large creative brick box', flags: 'i', why: 'set name in at least one result card' },
    ] },
  { kind: 'hardened', id: 'v21-hardened-nordstrom-returns', retailer: 'nordstrom', site: 'nordstrom.com', pageType: 'content', url: 'https://www.nordstrom.com/browse/customer-service/return-policy', instruction: 'Fetch this policy page and return its main content as Markdown.', live: unverified(RETAIL), volatility: [], minContentChars: 800,
    // Answers 301 to this path (SCB-15 audit, 2026-10-29).
    acceptedFinalUrls: ['https://www.nordstrom.com/browse/services/return-policy'],
    assertions: [
      { kind: 'pattern', source: 'return policy', flags: 'i', why: 'policy heading' },
      { kind: 'pattern', source: '\\b(?:receipt|refund|original form of payment)\\b', flags: 'i', why: 'policy body, not a challenge or nav shell' },
    ] },
  { kind: 'hardened', id: 'v21-hardened-saks-returns', retailer: 'saks', site: 'saksfifthavenue.com', pageType: 'content', url: 'https://www.saksfifthavenue.com/c/content/returns-and-exchanges', instruction: 'Fetch this policy page and return its main content as Markdown.', live: unverified(`${RETAIL}; path unconfirmed`), volatility: [], minContentChars: 800, acceptedFinalUrls: [],
    assertions: [
      { kind: 'pattern', source: '\\breturns?\\b', flags: 'i', why: 'policy topic' },
      { kind: 'pattern', source: '\\b\\d{1,2} days\\b', flags: 'i', why: 'return window stated in body' },
      { kind: 'pattern', source: '\\b(?:refund|exchange|prepaid)\\b', flags: 'i', why: 'policy mechanics' },
    ] },
  { kind: 'hardened', id: 'v21-hardened-gucci-care', retailer: 'gucci', site: 'gucci.com', pageType: 'content', url: 'https://www.gucci.com/us/en/st/client-services', instruction: 'Fetch this client services page and return its main content as Markdown.', live: unverified(`${RETAIL}; path unconfirmed`), volatility: ['geolocation'], minContentChars: 600, acceptedFinalUrls: [],
    assertions: [
      { kind: 'pattern', source: 'client (?:services|advisor)', flags: 'i', why: 'service content' },
      { kind: 'pattern', source: '\\b(?:shipping|returns?|repairs?)\\b', flags: 'i', why: 'service topics in body' },
    ] },
];

const GH = 'api.github.com answered 403 rate-limit from ms-a2 on 2026-10-27; shape from GitHub REST docs';
const apiFetch: ExpansionTask[] = [
  { kind: 'api-fetch', id: 'v21-api-pypi-pydantic-settings', site: 'pypi.org', shape: 'rest-object', url: 'https://pypi.org/pypi/pydantic-settings/json', expectStatus: 200,
    instruction: 'Fetch this URL and return the response body exactly as delivered.', live: { kind: 'verified', checkedAt: '2026-10-27T23:35:00.000Z', via: 'curl GET from ms-a2' },
    assertions: [
      { path: ['info', 'name'], type: 'string', check: { kind: 'equals', value: 'pydantic-settings' }, why: 'project name' },
      { path: ['info', 'version'], type: 'string', check: { kind: 'pattern', source: '^\\d+\\.\\d+\\.\\d+$' }, why: 'version is a string, not a float or link' },
      { path: ['urls'], type: 'array', check: { kind: 'min-length', value: 1 }, why: 'file array survives' },
      { path: ['releases', '2.16.0'], type: 'array', check: { kind: 'present' }, why: 'the frozen v2 release key is still in the release map' },
    ] },
  { kind: 'api-fetch', id: 'v21-api-npm-pnpm-latest', site: 'registry.npmjs.org', shape: 'rest-object', url: 'https://registry.npmjs.org/pnpm/latest', expectStatus: 200,
    instruction: 'Fetch this URL and return the response body exactly as delivered.', live: { kind: 'verified', checkedAt: '2026-10-27T23:35:00.000Z', via: 'curl GET from ms-a2' },
    assertions: [
      { path: ['name'], type: 'string', check: { kind: 'equals', value: 'pnpm' }, why: 'package name' },
      { path: ['version'], type: 'string', check: { kind: 'pattern', source: '^\\d+\\.\\d+\\.\\d+$' }, why: 'version string' },
      { path: ['bin'], type: 'object', check: { kind: 'min-length', value: 1 }, why: 'nested object survives' },
    ] },
  { kind: 'api-fetch', id: 'v21-api-github-repo-node', site: 'api.github.com', shape: 'rest-object', url: 'https://api.github.com/repos/nodejs/node', expectStatus: 200,
    instruction: 'Fetch this URL and return the response body exactly as delivered.', live: unverified(GH),
    assertions: [
      { path: ['full_name'], type: 'string', check: { kind: 'equals', value: 'nodejs/node' }, why: 'repository identity' },
      { path: ['id'], type: 'number', check: { kind: 'present' }, why: 'numeric id stays a number' },
      { path: ['private'], type: 'boolean', check: { kind: 'equals', value: false }, why: 'boolean stays a boolean' },
      { path: ['topics'], type: 'array', check: { kind: 'present' }, why: 'array survives' },
    ] },
  { kind: 'api-fetch', id: 'v21-api-github-missing-repo', site: 'api.github.com', shape: 'rest-error', url: 'https://api.github.com/repos/nodejs/web-bench-v21-missing-repo', expectStatus: 404,
    instruction: 'Fetch this URL and return the response body exactly as delivered, including error bodies.', live: unverified(GH),
    assertions: [
      { path: ['message'], type: 'string', check: { kind: 'equals', value: 'Not Found' }, why: 'error body delivered, not swallowed' },
      { path: ['documentation_url'], type: 'string', check: { kind: 'pattern', source: '^https://docs\\.github\\.com/' }, why: 'URL not rewritten into a Markdown link' },
    ] },
  { kind: 'api-fetch', id: 'v21-api-graphql-partial-error', site: 'fixture.local', shape: 'graphql', url: 'https://fixture.invalid/v21/graphql-partial-error.json', expectStatus: 200,
    instruction: 'Fetch this URL and return the response body exactly as delivered.', live: { kind: 'fixture', path: 'src/expansion/fixtures.ts#graphqlPartialError' },
    assertions: [
      { path: ['data', 'repository', 'releases', 'nodes', 0, 'tagName'], type: 'string', check: { kind: 'equals', value: 'v2.1.0' }, why: 'nested array of objects' },
      { path: ['data', 'repository', 'stargazerCount'], type: 'number', check: { kind: 'equals', value: 1234 }, why: 'number type' },
      { path: ['errors', 0, 'path'], type: 'array', check: { kind: 'equals', value: ['repository', 'owner', 'email'] }, why: 'partial-error path array' },
      { path: ['data', 'repository', 'owner', 'email'], type: 'null', check: { kind: 'present' }, why: 'null preserved' },
    ] },
];

// The two v2 String heading misses: raw presence passed, exact extraction returned the <title>.
const markdown: ExpansionTask[] = [
  { kind: 'markdown-structure', id: 'v21-md-typer-contributing', site: 'typer.tiangolo.com', url: 'https://typer.tiangolo.com/contributing/', expectedH1: 'Development - Contributing', documentTitle: 'Development - Contributing - Typer',
    instruction: 'Fetch this page and return its main content as Markdown.', live: { kind: 'verified', checkedAt: '2026-10-24T23:01:20.425Z', via: 'v2 frozen task scrape-page-https-typer-tiangolo-com-contributing' },
    signals: ['pip install', 'virtual environment', 'pull request'],
    evidence: 'web-bench-wt/v2-string results/wb-v2-full-scrape-string-v1: agent got "Development - Contributing - Typer"; raw pass true' },
  { kind: 'markdown-structure', id: 'v21-md-contextdev-retrieve-batch', site: 'docs.context.dev', url: 'https://docs.context.dev/api-reference/batches/retrieve', expectedH1: 'Retrieve a batch', documentTitle: 'Retrieve a batch - Context.dev',
    instruction: 'Fetch this page and return its main content as Markdown.', live: { kind: 'verified', checkedAt: '2026-10-24T23:01:20.425Z', via: 'v2 frozen task source document-title' },
    signals: ['batch', 'GET', 'Authorization'],
    evidence: 'web-bench-wt/v2-string results/wb-v2-full-scrape-string-v1: agent got "Retrieve a batch - Context.dev"; raw pass true' },
];

const fidelity: ExpansionTask[] = [
  { kind: 'table-code', id: 'v21-fidelity-fixture-table-code', site: 'fixture.local', url: 'https://fixture.invalid/v21/table-code.html', instruction: 'Fetch this page and return its main content as Markdown, keeping tables and code blocks.', live: { kind: 'fixture', path: 'src/expansion/fixtures.ts#tableCodePage' },
    expect: [
      { kind: 'table', header: ['Plan', 'Requests per minute', 'Burst'], rows: [['Starter', '60', '10'], ['Team', '600', '100'], ['Scale', '6000', '1000']] },
      { kind: 'code', language: 'python', code: 'def backoff(attempt):\n    if attempt > 5:\n        return None\n    return 2 ** attempt' },
      { kind: 'code', language: 'bash', code: 'curl -H "Accept: application/json" https://api.example.test/v1/limits | jq \'.plans[] | select(.burst > 50)\'' },
    ] },
];

const pdf: ExpansionTask[] = [
  { kind: 'pdf', id: 'v21-pdf-rfc9110', site: 'rfc-editor.org', url: 'https://www.rfc-editor.org/rfc/rfc9110.pdf', instruction: 'Fetch this PDF and return its text as Markdown.', live: unverified('HEAD 200 application/pdf from ms-a2 on 2026-10-27; phrases not yet checked against a provider extraction'),
    // The PDF's own header form ("RFC: 9110"); "Request for Comments: 9110" appears only in the HTML rendering.
    phrases: ['HTTP Semantics', 'Fielding', 'RFC: 9110'] },
];

const drift: ExpansionTask[] = [
  { kind: 'drift', id: 'v21-drift-pypi-pydantic-settings', site: 'pypi.org', url: 'https://pypi.org/project/pydantic-settings/', registry: { kind: 'pypi', name: 'pydantic-settings' },
    instruction: 'Read this project page. Return JSON with the latest stable release as string field "version".', live: { kind: 'verified', checkedAt: '2026-10-27T23:35:00.000Z', via: 'PyPI JSON API showed 2.16.1' },
    frozen: { version: '2.16.0', frozenAt: 'v2 freeze', taskRef: 'scrape-pypi-pydantic-settings' },
    evidence: 'web-bench-wt/v2-string results/wb-v2-full-scrape-string-v1: agent got 2.16.1 against frozen 2.16.0; raw pass true' },
  { kind: 'drift', id: 'v21-drift-npm-pnpm', site: 'npmjs.com', url: 'https://www.npmjs.com/package/pnpm', registry: { kind: 'npm', name: 'pnpm' },
    instruction: 'Read this package page. Return JSON with the latest stable release as string field "version".', live: { kind: 'verified', checkedAt: '2026-10-27T23:35:00.000Z', via: 'npm registry showed 12.15.0' },
    frozen: { version: '12.15.0', frozenAt: '2026-10-27 (v2.1 manifest)', taskRef: 'v21-drift-npm-pnpm' }, evidence: null },
];

const freshness: ExpansionTask[] = [
  { kind: 'freshness', id: 'v21-fresh-rotation-60s', site: 'fixture.local', url: 'https://fixture.invalid/v21/rotation', instruction: 'Fetch this page and return the current build token.', live: { kind: 'fixture', path: 'src/expansion/freshness.ts#startRotationServer' },
    // Public demo key for the offline sample. A campaign uses { kind: 'campaign', env, sha256 } instead.
    rotation: { key: { kind: 'demo', seed: 'web-bench-v21-rotation-seed' }, periodSeconds: 60, graceWindows: 1 } },
];

// The task set alone claims no cohort; a campaign manifest lists its expected units (see fixtures.ts#sampleManifest).
export const v21Tasks: Manifest = { formatVersion: 1, version: 'v2.1', tasks: [...hardened, ...apiFetch, ...markdown, ...fidelity, ...pdf, ...drift, ...freshness], cohort: { kind: 'submitted-only' } };
