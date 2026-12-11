'use client';
import { useEffect, useState } from 'react';
import { ROUTES, type HydrationData } from '../../../../../lib/data.ts';

type Order = HydrationData['nextHydration'];
type State = { kind: 'server' } | { kind: 'hydrated' } | { kind: 'ready'; order: Order } | { kind: 'failed'; status: number };

function isOrder(value: unknown): value is Order {
  return typeof value === 'object' && value !== null && 'ticket' in value && typeof value.ticket === 'string' && 'technician' in value && typeof value.technician === 'string';
}

export function WorkOrder({ root }: { root: string }) {
  // 'server' is what SSR emits. Effects run only after hydration, so data-state proves React attached in the browser.
  const [state, setState] = useState<State>({ kind: 'server' });
  useEffect(() => {
    setState({ kind: 'hydrated' });
    const controller = new AbortController();
    fetch(`${root}${ROUTES.nextHydration.data}`, { signal: controller.signal, headers: { accept: 'application/json' } })
      .then(async response => {
        const body: unknown = await response.json();
        setState(response.ok && isOrder(body) ? { kind: 'ready', order: body } : { kind: 'failed', status: response.status });
      })
      .catch(() => { if (!controller.signal.aborted) setState({ kind: 'failed', status: 0 }); });
    return () => controller.abort();
  }, [root]);
  switch (state.kind) {
    case 'server': return <section data-state="server"><p role="status">Waiting for the browser…</p></section>;
    case 'hydrated': return <section data-state="hydrated"><p role="status">Loading work order…</p></section>;
    case 'failed': return <section data-state="failed"><p role="alert">Work order unavailable ({state.status}).</p></section>;
    case 'ready': return (
      <section data-state="ready" aria-label="Work order">
        <h2>Assigned visit</h2>
        <p>Ticket: <strong>{state.order.ticket}</strong></p>
        <p>Technician: <strong>{state.order.technician}</strong></p>
      </section>
    );
    default: { const _exhaustive: never = state; return _exhaustive; }
  }
}
