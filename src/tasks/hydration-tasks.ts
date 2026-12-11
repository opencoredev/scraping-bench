import type { ExpectedField, Task } from '../core/types.ts';
import { hydrationData, parseSeed, ROUTES } from '../../fixtures/spa/lib/data.ts';

/** How the page gets its content in the browser. Both targets are absent from the first HTTP response. */
export type RenderPath =
  | { readonly kind: 'client-mount'; readonly bundle: 'local-esbuild-react' }
  | { readonly kind: 'hydration'; readonly bundle: 'next-app-router' };

export interface HydrationTask { readonly task: Task; readonly render: RenderPath; readonly dataUrl: string; readonly targets: readonly [string, ...string[]] }

/** Separate from generateFixtureTasks so frozen fixture IDs and counts stay unchanged. */
export function generateHydrationTasks({ seed, baseUrl }: { seed: string; baseUrl: string }): HydrationTask[] {
  parseSeed(seed);
  const base = new URL(baseUrl);
  if (!['https:', 'http:'].includes(base.protocol) || base.username || base.password || base.search || base.hash || base.pathname !== '/') throw new Error('baseUrl must be an HTTP(S) origin');
  const site = `${base.origin}/r/${seed}`;
  const data = hydrationData(seed);
  type Case = { readonly family: string; readonly route: { readonly page: string; readonly data: string }; readonly render: RenderPath; readonly instruction: string; readonly fields: readonly [readonly [string, string], ...(readonly [string, string])[]] };
  const cases: readonly Case[] = [
    { family: 'react-client-mount', route: ROUTES.reactMount, render: { kind: 'client-mount', bundle: 'local-esbuild-react' },
      instruction: 'Wait for the shipment tracker to load. Return JSON with order (the order reference) and dock (the loading dock).',
      fields: [['order', data.reactMount.order], ['dock', data.reactMount.dock]] },
    { family: 'next-hydration-fetch', route: ROUTES.nextHydration, render: { kind: 'hydration', bundle: 'next-app-router' },
      instruction: 'Wait for the work order to load. Return JSON with ticket and technician.',
      fields: [['ticket', data.nextHydration.ticket], ['technician', data.nextHydration.technician]] },
  ];
  const text = ([name, value]: readonly [string, string]): ExpectedField => ({ kind: 'text', name, accept: [value] });
  return cases.map((c, i) => {
    const url = site + c.route.page;
    const [head, ...rest] = c.fields;
    return {
      task: { id: `hydration-${seed}-scrape-${c.family}-${i + 1}`, track: 'scrape', family: c.family, instruction: c.instruction, input: { track: 'scrape', url }, expected: [text(head), ...rest.map(text)], source: { kind: 'fixture', page: url }, site },
      render: c.render, dataUrl: site + c.route.data, targets: [head[1], ...rest.map(f => f[1])],
    };
  });
}
