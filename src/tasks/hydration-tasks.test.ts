import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { taskSchema } from './schema.ts';
import { generateHydrationTasks } from './hydration-tasks.ts';
import { checkHydrationTasks } from './hydration-check.ts';
import { generateFixtureTasks } from './fixture-tasks.ts';
import { hydrationData } from '../../fixtures/spa/lib/data.ts';

test('hydration tasks are deterministic, valid, and leave frozen fixture IDs alone', () => {
  const tasks = generateHydrationTasks({ seed: 'demo', baseUrl: 'https://fixture.invalid' });
  assert.deepEqual(tasks.map(t => [t.task.id, t.render.kind]), [['hydration-demo-scrape-react-client-mount-1', 'client-mount'], ['hydration-demo-scrape-next-hydration-fetch-2', 'hydration']]);
  for (const t of tasks) taskSchema.parse(t.task);
  assert.deepEqual(generateHydrationTasks({ seed: 'demo', baseUrl: 'https://fixture.invalid' }), tasks);
  const frozen = new Set(generateFixtureTasks({ seed: 'demo', baseUrl: 'https://fixture.invalid' }).map(t => t.id));
  assert.equal(frozen.size, 155);
  for (const t of tasks) assert.ok(!frozen.has(t.task.id));
});

/** Where the stand-in origin leaks a target. A plain-fetch check must reject every leak it can see. */
type Leak = 'none' | 'initial-html' | 'bundle' | 'flight';
/** Local stand-in origin. Like Next, it answers `RSC: 1` on the hydration page with a text/x-component (flight) payload. */
async function origin(seed: string, leak: Leak) {
  const data = hydrationData(seed);
  const server = createServer((request, response) => {
    const path = new URL(request.url ?? '/', 'http://x').pathname;
    const html = (body: string) => { response.setHeader('content-type', 'text/html'); response.end(body); };
    if (path.endsWith('/spa/react-mount')) html(`<div id="root">${leak === 'initial-html' ? data.reactMount.order : ''}</div><script type="module" src="/assets/react-mount.js"></script>`);
    else if (path.endsWith('/spa/next-hydration') && request.headers.rsc === '1') { response.setHeader('content-type', 'text/x-component'); response.end(`0:["$","main",null,{"children":"${leak === 'flight' ? data.nextHydration.ticket : ''}"}]`); }
    else if (path.endsWith('/spa/next-hydration')) html('<section data-state="server"></section><script src="/_next/static/chunks/main.js" async=""></script>');
    else if (path.endsWith('.js')) { response.setHeader('content-type', 'application/javascript'); response.end(leak === 'bundle' && path.startsWith('/_next/') ? `self.d=${JSON.stringify(data.nextHydration)}` : 'void 0'); }
    else if (path.endsWith('/api/react-mount')) response.end(JSON.stringify(data.reactMount));
    else if (path.endsWith('/api/next-hydration')) response.end(JSON.stringify(data.nextHydration));
    else { response.statusCode = 404; response.end(); }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('No TCP address');
  return { server, base: `http://127.0.0.1:${address.port}` };
}

test('the plain-fetch check passes an empty shell and rejects a leaked target', async () => {
  for (const leak of ['none', 'initial-html'] as const) {
    const { server, base } = await origin('check', leak);
    try {
      const tasks = generateHydrationTasks({ seed: 'check', baseUrl: base });
      if (leak === 'none') assert.deepEqual((await checkHydrationTasks(tasks)).map(c => c.render), ['client-mount', 'hydration']);
      else await assert.rejects(checkHydrationTasks(tasks), /leaked into the initial response|root is not empty/);
    } finally { server.close(); }
  }
});

// SCB-15 D17 (audit-2 F7): the check fetched bundles without reading them and never fetched the RSC payload.
for (const [leak, where] of [['bundle', /Ticket-\d+ leaked into bundle \/_next\/static\/chunks\/main\.js/], ['flight', /Ticket-\d+ leaked into the RSC payload/]] as const) {
  test(`the plain-fetch check rejects a target leaked into ${leak === 'bundle' ? 'a fetched bundle' : 'the RSC payload'}`, async () => {
    const { ticket, technician } = hydrationData('check').nextHydration;
    const { server, base } = await origin('check', leak);
    try {
      const error = await checkHydrationTasks(generateHydrationTasks({ seed: 'check', baseUrl: base })).then(() => null, (e: unknown) => e);
      assert.ok(error instanceof Error, `${leak} leak must fail the check`);
      assert.match(error.message, where);
      assert.ok(error.message.includes(ticket));
      if (leak === 'bundle') assert.ok(error.message.includes(technician));
    } finally { server.close(); }
  });
}
