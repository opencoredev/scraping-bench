// SCB-16 live campaign cohort. Retail URLs and phrases come from a residential browser render (Aside on
// the Mac Mini, 2026-10-30); client-rendered pages from curl + headless Chrome; every key is fetched at
// freeze time from the site or registry itself, never from a scrape provider. Frozen v2 tasks are untouched.
import type { ExpansionTask, TextAssertion } from './schema.ts';

const BROWSER = 'Aside browser on the Mac Mini, 2026-10-30: rendered text and DOM text (evidence retail-browser-validation.json, retail-phrases.json, retail-phrases-b2.raw.txt)';
const live = { kind: 'verified' as const, checkedAt: '2026-10-30T05:20:00.000Z', via: BROWSER };
const PRODUCT = 'Fetch this product page and return its main content as Markdown.';
const POLICY = 'Fetch this policy page and return its main content as Markdown.';
const phrase = (text: string, why: string): TextAssertion => ({ kind: 'phrase', text, why });

type Hardened = Extract<ExpansionTask, { kind: 'hardened' }>;
const retail = (t: Omit<Hardened, 'kind' | 'live' | 'acceptedFinalUrls'> & { readonly acceptedFinalUrls?: string[] }): Hardened =>
  ({ kind: 'hardened', live, acceptedFinalUrls: [], ...t });

export const liveHardened: readonly Hardened[] = [
  retail({ id: 'live-amazon-pdp-js-good-parts', retailer: 'amazon', site: 'amazon.com', pageType: 'product', url: 'https://www.amazon.com/dp/0596517742', instruction: PRODUCT, volatility: ['price', 'stock', 'geolocation'], minContentChars: 1500,
    assertions: [phrase('978-0596517748', 'hyphenated ISBN-13 from product details; the title carries it without the hyphen'), phrase("O'Reilly Media", 'publisher in product details'), phrase('Publication date', 'product details block rendered')] }),
  retail({ id: 'live-amazon-return-policy', retailer: 'amazon', site: 'amazon.com', pageType: 'content', url: 'https://www.amazon.com/gp/help/customer/display.html?nodeId=GKM69DUUYKQWKWX7', instruction: POLICY, volatility: [], minContentChars: 800,
    assertions: [phrase('within 30 days of delivery', 'return window in the policy body'), phrase('original or unused condition', 'policy condition sentence')] }),
  retail({ id: 'live-homedepot-pdp-dcd771c2', retailer: 'homedepot', site: 'homedepot.com', pageType: 'product', url: 'https://www.homedepot.com/p/DEWALT-20V-MAX-Cordless-1-2-in-Drill-Driver-2-20V-1-3Ah-Batteries-Charger-and-Bag-DCD771C2/204279858', instruction: PRODUCT, volatility: ['price', 'stock', 'geolocation'], minContentChars: 1200,
    assertions: [phrase('Internet # 204279858', 'internet number label in the product header'), phrase('Model # DCD771C2', 'model number label; the bare model is in the title'), phrase('Compatible w/ All', 'product highlight bullet')] }),
  retail({ id: 'live-homedepot-return-policy', retailer: 'homedepot', site: 'homedepot.com', pageType: 'content', url: 'https://www.homedepot.com/c/Return_Policy', instruction: POLICY, volatility: [], minContentChars: 800,
    assertions: [phrase('Most merchandise can be returned within 90 days', 'policy body sentence'), phrase('proof of purchase', 'policy body'), phrase('Return in 30 Days', 'second policy section')] }),
  retail({ id: 'live-lowes-pdp-dcd771c2', retailer: 'lowes', site: 'lowes.com', pageType: 'product', url: 'https://www.lowes.com/pd/DEWALT-20-Volt-Max-1-2-in-Cordless-Drill-Charger-Included/50040962', instruction: PRODUCT, volatility: ['price', 'stock', 'geolocation'], minContentChars: 1200,
    assertions: [phrase('Item #506283', "Lowe's item number, absent from title and URL"), phrase('Model #DCD771C2', 'model label; the bare model is in the title'), phrase('Ergonomic handle is designed to help improve comfort', 'product description body')] }),
  retail({ id: 'live-lowes-return-policy', retailer: 'lowes', site: 'lowes.com', pageType: 'content', url: 'https://www.lowes.com/l/help/returns-policy', instruction: POLICY, volatility: [], minContentChars: 800,
    assertions: [phrase('within 48 hours of purchase', 'short return window list'), phrase('within 30 days of purchase', 'second window list'), phrase('within 90 days of purchase', 'standard window')] }),
  retail({ id: 'live-walmart-pdp-lego-10698', retailer: 'walmart', site: 'walmart.com', pageType: 'product', url: 'https://www.walmart.com/ip/LEGO-Classic-Large-Creative-Brick-Box-10698-Building-Set-790-Pieces/127008563', instruction: PRODUCT, volatility: ['price', 'stock', 'geolocation'], minContentChars: 1200,
    assertions: [phrase('Minimum recommended age', '"At a glance" spec rows'), phrase('Product line', 'spec row label'), phrase('Visit the LEGO Store', 'brand store link text in the product body')] }),
  retail({ id: 'live-walmart-return-policy', retailer: 'walmart', site: 'walmart.com', pageType: 'content', url: 'https://www.walmart.com/cp/returns/1231920', instruction: POLICY, volatility: [], minContentChars: 800,
    assertions: [phrase('you have 90 days to return items purchased from Walmart', 'policy body sentence'), phrase('Return window exceptions might include', 'exceptions list intro'), phrase('Major appliances', 'exception row')] }),
  retail({ id: 'live-nordstrom-pdp-pegasus-42', retailer: 'nordstrom', site: 'nordstrom.com', pageType: 'product', url: 'https://www.nordstrom.com/s/pegasus-42-running-shoe-men/8620173', instruction: PRODUCT, volatility: ['price', 'stock', 'geolocation'], minContentChars: 1200,
    assertions: [phrase('Responsive cushioning', 'details & care copy'), phrase('runs true to size', 'fit note'), phrase('Item #11084745', 'Nordstrom item number in details')] }),
  retail({ id: 'live-nordstrom-return-policy', retailer: 'nordstrom', site: 'nordstrom.com', pageType: 'content', url: 'https://www.nordstrom.com/browse/customer-service/return-policy', instruction: POLICY, volatility: [], minContentChars: 800,
    acceptedFinalUrls: ['https://www.nordstrom.com/browse/services/return-policy'],
    assertions: [phrase('Refunds can be expected in 3-5 business days', 'refund timing'), phrase('prepaid shipping label', 'mail return instructions')] }),
  retail({ id: 'live-saks-pdp-le-creuset-10pc', retailer: 'saks', site: 'saksfifthavenue.com', pageType: 'product', url: 'https://www.saksfifthavenue.com/product/le-creuset-signature-cast-iron-10-piece-set-0400014381253.html', instruction: PRODUCT, volatility: ['price', 'stock', 'geolocation'], minContentChars: 1000,
    assertions: [phrase('Made in France', 'product details bullet'), phrase('10-PIECE SET INCLUDES', 'set contents heading'), phrase('Round Dutch Oven', 'first set item')] }),
  retail({ id: 'live-saks-return-policy', retailer: 'saks', site: 'saksfifthavenue.com', pageType: 'content', url: 'https://www.saksfifthavenue.com/c/content/returns-exchanges', instruction: POLICY, volatility: [], minContentChars: 800,
    assertions: [phrase('full refund within 30 days', 'return window sentence'), phrase('no printing required', 'return option body'), phrase('mobile QR code', 'return option')] }),
  retail({ id: 'live-gucci-pdp-baume', retailer: 'gucci', site: 'gucci.com', pageType: 'product', url: 'https://www.gucci.com/us/en/pr/beauty/make-up/face/gucci-baume-nourrissant-universel-nourishing-balm-p-6843069PRD99000', instruction: PRODUCT, volatility: ['price', 'stock', 'geolocation'], minContentChars: 800,
    acceptedFinalUrls: ['https://www.gucci.com/us/en/pr/beauty/beauty-makeup/gucci-baume-nourrissant-universel-nourishing-balm-p-6843069PRD99000'],
    assertions: [phrase('un-fragranced balm', 'product description'), phrase('botanical oils', 'product description')] }),
  retail({ id: 'live-gucci-faq', retailer: 'gucci', site: 'gucci.com', pageType: 'content', url: 'https://www.gucci.com/us/en/st/faq', instruction: 'Fetch this FAQ page and return its main content as Markdown.', volatility: ['geolocation'], minContentChars: 800,
    // Answers sit in collapsed accordions: present in the DOM, hidden until expanded. Question titles alone are a menu.
    assertions: [phrase('Most Gucci products are made in Italy', 'answer body, not the question title'), phrase('Gucci does not have sales', 'answer body, not the question title')] }),
];

/** Client-rendered public pages. `accept` lists the spellings the page and its API use; the freeze step checks each is absent from initial HTML. */
export interface RenderedCandidate {
  readonly id: string; readonly site: string; readonly url: string; readonly field: string; readonly accept: readonly [string, ...string[]];
  readonly fieldDescription: string; readonly api: { readonly url: string; readonly path: readonly (string | number)[]; readonly transform: 'none' | 'date' }; readonly browser: string;
}
const HEADLESS = 'agent-browser headless Chrome on ms-a2, 2026-10-30: value visible after scripts ran';
export const liveRendered: readonly RenderedCandidate[] = [
  { id: 'live-spa-crates-serde-description', site: 'crates.io', url: 'https://crates.io/crates/serde/1.0.200', field: 'description', accept: ['A generic serialization/deserialization framework'], fieldDescription: 'the crate description shown under its name', api: { url: 'https://crates.io/api/v1/crates/serde/1.0.200', path: ['version', 'description'], transform: 'none' }, browser: `${HEADLESS} (Ember app)` },
  { id: 'live-spa-terraform-aws-published', site: 'registry.terraform.io', url: 'https://registry.terraform.io/providers/hashicorp/aws/5.0.0', field: 'published', accept: ['May 25, 2023', '2023-05-25'], fieldDescription: 'the date this provider version was published', api: { url: 'https://registry.terraform.io/v1/providers/hashicorp/aws/5.0.0', path: ['published_at'], transform: 'date' }, browser: `${HEADLESS} (Ember app; "Published: May 25, 2023")` },
  { id: 'live-spa-artifacthub-nginx-appversion', site: 'artifacthub.io', url: 'https://artifacthub.io/packages/helm/bitnami/nginx/15.0.0', field: 'appVersion', accept: ['1.25.0'], fieldDescription: 'the application version packaged by this chart version', api: { url: 'https://artifacthub.io/api/v1/packages/helm/bitnami/nginx/15.0.0', path: ['app_version'], transform: 'none' }, browser: `${HEADLESS} (React app; "APPLICATION VERSION 1.25.0")` },
  { id: 'live-spa-openvsx-java-displayname', site: 'open-vsx.org', url: 'https://open-vsx.org/extension/redhat/java/1.30.0', field: 'displayName', accept: ['Language Support for Java(TM) by Red Hat'], fieldDescription: "the extension's display name", api: { url: 'https://open-vsx.org/api/redhat/java/1.30.0', path: ['displayName'], transform: 'none' }, browser: `${HEADLESS} (React app)` },
  { id: 'live-spa-depsdev-react-published', site: 'deps.dev', url: 'https://deps.dev/npm/react/18.3.1', field: 'published', accept: ['April 26, 2024', '2024-04-26'], fieldDescription: 'the date this package version was published', api: { url: 'https://api.deps.dev/v3/systems/npm/packages/react/versions/18.3.1', path: ['publishedAt'], transform: 'date' }, browser: `${HEADLESS} (React app; "Published April 26, 2024")` },
];

const RAW_BODY = 'Fetch this URL and return the response body exactly as delivered.';
const directCheck = { kind: 'verified' as const, checkedAt: '2026-10-30T04:40:00.000Z', via: 'direct GET from ms-a2 at freeze' };
type ApiFetch = Extract<ExpansionTask, { kind: 'api-fetch' }>;
export const liveApi: readonly ApiFetch[] = [
  { kind: 'api-fetch', id: 'live-api-pypi-pydantic-settings', site: 'pypi.org', shape: 'rest-object', url: 'https://pypi.org/pypi/pydantic-settings/json', expectStatus: 200, instruction: RAW_BODY, live: directCheck,
    assertions: [
      { path: ['info', 'name'], type: 'string', check: { kind: 'equals', value: 'pydantic-settings' }, why: 'project name' },
      { path: ['info', 'version'], type: 'string', check: { kind: 'pattern', source: '^\\d+\\.\\d+\\.\\d+$' }, why: 'version stays a string' },
      { path: ['releases', '2.16.0'], type: 'array', check: { kind: 'present' }, why: 'release map survives' },
    ] },
  { kind: 'api-fetch', id: 'live-api-npm-pnpm-latest', site: 'registry.npmjs.org', shape: 'rest-object', url: 'https://registry.npmjs.org/pnpm/latest', expectStatus: 200, instruction: RAW_BODY, live: directCheck,
    assertions: [
      { path: ['name'], type: 'string', check: { kind: 'equals', value: 'pnpm' }, why: 'package name' },
      { path: ['version'], type: 'string', check: { kind: 'pattern', source: '^\\d+\\.\\d+\\.\\d+$' }, why: 'version string' },
      { path: ['bin'], type: 'object', check: { kind: 'min-length', value: 1 }, why: 'nested object survives' },
    ] },
  { kind: 'api-fetch', id: 'live-api-github-repo-node', site: 'api.github.com', shape: 'rest-object', url: 'https://api.github.com/repos/nodejs/node', expectStatus: 200, instruction: RAW_BODY, live: directCheck,
    assertions: [
      { path: ['full_name'], type: 'string', check: { kind: 'equals', value: 'nodejs/node' }, why: 'repository identity' },
      { path: ['id'], type: 'number', check: { kind: 'equals', value: 27193779 }, why: 'numeric id stays a number' },
      { path: ['private'], type: 'boolean', check: { kind: 'equals', value: false }, why: 'boolean stays a boolean' },
      { path: ['topics'], type: 'array', check: { kind: 'min-length', value: 1 }, why: 'array survives' },
    ] },
  { kind: 'api-fetch', id: 'live-api-github-missing-repo', site: 'api.github.com', shape: 'rest-error', url: 'https://api.github.com/repos/nodejs/web-bench-v21-missing-repo', expectStatus: 404, instruction: 'Fetch this URL and return the response body exactly as delivered, including error bodies.', live: directCheck,
    assertions: [
      { path: ['message'], type: 'string', check: { kind: 'equals', value: 'Not Found' }, why: 'error body delivered, not swallowed' },
      { path: ['documentation_url'], type: 'string', check: { kind: 'pattern', source: '^https://docs\\.github\\.com/' }, why: 'URL not rewritten into a Markdown link' },
    ] },
  { kind: 'api-fetch', id: 'live-api-crates-serde-1-0-200', site: 'crates.io', shape: 'rest-object', url: 'https://crates.io/api/v1/crates/serde/1.0.200', expectStatus: 200, instruction: RAW_BODY, live: directCheck,
    assertions: [
      { path: ['version', 'num'], type: 'string', check: { kind: 'equals', value: '1.0.200' }, why: 'version identity' },
      { path: ['version', 'license'], type: 'string', check: { kind: 'equals', value: 'MIT OR Apache-2.0' }, why: 'string field' },
      { path: ['version', 'crate_size'], type: 'number', check: { kind: 'present' }, why: 'number stays a number' },
      { path: ['version', 'yanked'], type: 'boolean', check: { kind: 'equals', value: false }, why: 'boolean stays a boolean' },
    ] },
  { kind: 'api-fetch', id: 'live-api-openvsx-java-1-30-0', site: 'open-vsx.org', shape: 'rest-object', url: 'https://open-vsx.org/api/redhat/java/1.30.0', expectStatus: 200, instruction: RAW_BODY, live: directCheck,
    assertions: [
      { path: ['version'], type: 'string', check: { kind: 'equals', value: '1.30.0' }, why: 'version identity' },
      { path: ['displayName'], type: 'string', check: { kind: 'equals', value: 'Language Support for Java(TM) by Red Hat' }, why: 'string with parentheses survives' },
      { path: ['files'], type: 'object', check: { kind: 'min-length', value: 1 }, why: 'nested object survives' },
    ] },
  { kind: 'api-fetch', id: 'live-api-depsdev-react-18-3-1', site: 'api.deps.dev', shape: 'rest-object', url: 'https://api.deps.dev/v3/systems/npm/packages/react/versions/18.3.1', expectStatus: 200, instruction: RAW_BODY, live: directCheck,
    assertions: [
      { path: ['versionKey', 'version'], type: 'string', check: { kind: 'equals', value: '18.3.1' }, why: 'version identity' },
      { path: ['licenses'], type: 'array', check: { kind: 'equals', value: ['MIT'] }, why: 'array of strings survives' },
      { path: ['isDefault'], type: 'boolean', check: { kind: 'present' }, why: 'boolean stays a boolean' },
    ] },
];

/** Docs pages whose <title> differs from the first <h1>. The freeze step records both from the live HTML. */
export const liveDocs: readonly { readonly id: string; readonly site: string; readonly url: string; readonly signals: readonly [string, ...string[]]; readonly evidence: string | null }[] = [
  { id: 'live-md-typer-contributing', site: 'typer.tiangolo.com', url: 'https://typer.tiangolo.com/contributing/', signals: ['pip install', 'virtual environment', 'pull request'], evidence: 'v2 String agent miss: answered "Development - Contributing - Typer"' },
  { id: 'live-md-contextdev-retrieve-batch', site: 'docs.context.dev', url: 'https://docs.context.dev/api-reference/batches/retrieve', signals: ['batch', 'GET', 'Authorization'], evidence: 'v2 String agent miss: answered "Retrieve a batch - Context.dev"' },
  { id: 'live-md-fastapi-first-steps', site: 'fastapi.tiangolo.com', url: 'https://fastapi.tiangolo.com/tutorial/first-steps/', signals: ['FastAPI', 'uvicorn', 'path operation'], evidence: null },
  { id: 'live-md-pydantic-models', site: 'pydantic.dev', url: 'https://pydantic.dev/docs/validation/latest/concepts/models/', signals: ['BaseModel', 'validation', 'model_dump'], evidence: null },
  { id: 'live-md-python-asyncio-task', site: 'docs.python.org', url: 'https://docs.python.org/3/library/asyncio-task.html', signals: ['coroutine', 'asyncio.run', 'TaskGroup'], evidence: null },
  { id: 'live-md-django-urls', site: 'docs.djangoproject.com', url: 'https://docs.djangoproject.com/en/5.2/topics/http/urls/', signals: ['urlpatterns', 'path(', 'URLconf'], evidence: null },
  { id: 'live-md-mdn-fetch-api', site: 'developer.mozilla.org', url: 'https://developer.mozilla.org/en-US/docs/Web/API/Fetch_API', signals: ['fetch()', 'Request', 'Response'], evidence: null },
  { id: 'live-md-react-usestate', site: 'react.dev', url: 'https://react.dev/reference/react/useState', signals: ['useState', 'initialState', 'set function'], evidence: null },
  { id: 'live-md-kubernetes-pods', site: 'kubernetes.io', url: 'https://kubernetes.io/docs/concepts/workloads/pods/', signals: ['Pod', 'containers', 'kubectl'], evidence: null },
  { id: 'live-md-vite-guide', site: 'vite.dev', url: 'https://vite.dev/guide/', signals: ['npm create vite', 'dev server', 'index.html'], evidence: null },
];

export const liveDrift: readonly { readonly id: string; readonly site: string; readonly url: string; readonly registry: Extract<ExpansionTask, { kind: 'drift' }>['registry']; readonly instruction: string }[] = [
  { id: 'live-drift-pypi-pydantic-settings', site: 'pypi.org', url: 'https://pypi.org/project/pydantic-settings/', registry: { kind: 'pypi', name: 'pydantic-settings' }, instruction: 'Read this project page. Return JSON with the latest stable release as string field "version".' },
  { id: 'live-drift-npm-pnpm', site: 'npmjs.com', url: 'https://www.npmjs.com/package/pnpm', registry: { kind: 'npm', name: 'pnpm' }, instruction: 'Read this package page. Return JSON with the latest stable release as string field "version".' },
  { id: 'live-drift-github-uv', site: 'github.com', url: 'https://github.com/astral-sh/uv/releases/latest', registry: { kind: 'github-release', repo: 'astral-sh/uv' }, instruction: 'Read this release page. Return JSON with the release version as string field "version", without a leading "v".' },
];
