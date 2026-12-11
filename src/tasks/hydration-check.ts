import type { HydrationTask } from './hydration-tasks.ts';

export type HydrationCheck = { readonly taskId: string; readonly render: HydrationTask['render']['kind']; readonly initialBytes: number; readonly bundles: readonly string[] };

/**
 * Plain-fetch origin check. It proves the target is absent from the first response, the client bundles and the RSC
 * payload, and served by the data endpoint. It does not prove browser presence (use a real browser, see fixtures/spa),
 * and it does not stop a client that requests the data endpoint directly.
 */
export async function checkHydrationTasks(tasks: readonly HydrationTask[], fetcher: typeof fetch = fetch): Promise<HydrationCheck[]> {
  const failures: string[] = [];
  const checks: HydrationCheck[] = [];
  for (const { task, render, dataUrl, targets } of tasks) {
    if (task.input.track !== 'scrape') continue;
    const response = await fetcher(task.input.url, { signal: AbortSignal.timeout(30_000) });
    const body = await response.text();
    if (!response.ok) { failures.push(`${task.id}: HTTP ${response.status}`); continue; }
    const scan = (where: string, text: string) => { for (const target of targets) if (text.includes(target)) failures.push(`${task.id}: ${target} leaked into ${where}`); };
    // Search the whole body, inline scripts and flight data included: hydration data must not ride along in the HTML.
    scan('the initial response', body);
    const bundles = [...body.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)].map(m => m[1] ?? '');
    switch (render.kind) {
      case 'client-mount':
        if (!/<div id="root"><\/div>/.test(body)) failures.push(`${task.id}: client-mount root is not empty`);
        if (!bundles.some(src => src.startsWith('/assets/'))) failures.push(`${task.id}: no local client bundle`);
        break;
      case 'hydration': {
        if (!body.includes('data-state="server"')) failures.push(`${task.id}: no server-rendered shell to hydrate`);
        if (!bundles.some(src => src.startsWith('/_next/static/'))) failures.push(`${task.id}: no Next.js runtime chunks`);
        // The RSC (flight) payload a client navigation would fetch; Next redirects `RSC: 1` to `?_rsc` first.
        const flight = await fetcher(task.input.url, { signal: AbortSignal.timeout(30_000), headers: { RSC: '1' } });
        const payload = await flight.text();
        if (!flight.ok || !/text\/x-component/.test(flight.headers.get('content-type') ?? '')) failures.push(`${task.id}: no RSC payload (HTTP ${flight.status})`);
        scan('the RSC payload', payload);
        break;
      }
      default: { const _exhaustive: never = render; throw new Error(String(_exhaustive)); }
    }
    for (const src of bundles) {
      const script = await fetcher(new URL(src, task.input.url), { signal: AbortSignal.timeout(30_000) });
      const code = await script.text();
      if (!script.ok || !/javascript/.test(script.headers.get('content-type') ?? '')) failures.push(`${task.id}: bundle ${src} HTTP ${script.status}`);
      scan(`bundle ${src}`, code);
    }
    const data = await fetcher(dataUrl, { signal: AbortSignal.timeout(30_000), headers: { accept: 'application/json' } });
    const json = await data.text();
    if (!data.ok || !targets.every(target => json.includes(JSON.stringify(target)))) failures.push(`${task.id}: data endpoint missing targets`);
    checks.push({ taskId: task.id, render: render.kind, initialBytes: body.length, bundles });
  }
  if (failures.length) throw new Error(failures.join('\n'));
  return checks;
}
