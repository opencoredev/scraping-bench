import { parseSeed, REACT_MOUNT_BUNDLE } from '../../../../../lib/data.ts';
export const dynamic = 'force-dynamic';
// A classic client-rendered SPA document: an empty root and a module script. No server rendering of app content.
export async function GET(_request: Request, { params }: { params: Promise<{ seed: string }> }): Promise<Response> {
  const { seed } = await params;
  try { parseSeed(seed); } catch { return new Response('Invalid seed', { status: 400 }); }
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Shipment tracker | Northstar Instruments</title><link rel="modulepreload" href="${REACT_MOUNT_BUNDLE}"></head><body style="font:17px/1.6 system-ui,sans-serif;color:#18304a;max-width:760px;margin:0 auto;padding:24px"><div id="root"></div><noscript>This page needs JavaScript.</noscript><script type="module" src="${REACT_MOUNT_BUNDLE}"></script></body></html>`;
  return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
}
