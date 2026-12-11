import { setTimeout as delay } from 'node:timers/promises';
import { DATA_DELAY_MS, hydrationData } from '../../../../../lib/data.ts';
export const dynamic = 'force-dynamic';
export async function GET(_request: Request, { params }: { params: Promise<{ seed: string }> }): Promise<Response> {
  const { seed } = await params;
  let data;
  try { data = hydrationData(seed).nextHydration; } catch { return Response.json({ error: 'Invalid seed' }, { status: 400 }); }
  await delay(DATA_DELAY_MS);
  return Response.json(data, { headers: { 'cache-control': 'no-store' } });
}
