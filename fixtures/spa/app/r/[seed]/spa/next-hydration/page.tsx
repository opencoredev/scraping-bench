import { parseSeed } from '../../../../../lib/data.ts';
import { WorkOrder } from './work-order.tsx';
export const dynamic = 'force-dynamic';
// Server-rendered shell. The work order is not in this HTML or its RSC payload; the client component fetches it after hydration.
export default async function Page({ params }: { params: Promise<{ seed: string }> }) {
  const { seed } = await params;
  const root = `/r/${parseSeed(seed)}`;
  return (
    <main>
      <h1>Field service work order</h1>
      <p>Server-rendered by Next.js, hydrated by React, then loaded from the work-order API.</p>
      <WorkOrder root={root} />
    </main>
  );
}
