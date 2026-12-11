// Client-only React app. The server sends <div id="root"></div>; createRoot mounts into it and then loads JSON.
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ROUTES, type HydrationData } from '../lib/data.ts';

type Shipment = HydrationData['reactMount'];
type State = { kind: 'loading' } | { kind: 'ready'; shipment: Shipment } | { kind: 'failed'; status: number };

function isShipment(value: unknown): value is Shipment {
  return typeof value === 'object' && value !== null && 'order' in value && typeof value.order === 'string' && 'dock' in value && typeof value.dock === 'string';
}

function ShipmentPanel({ root }: { root: string }) {
  const [state, setState] = useState<State>({ kind: 'loading' });
  useEffect(() => {
    const controller = new AbortController();
    fetch(`${root}${ROUTES.reactMount.data}`, { signal: controller.signal, headers: { accept: 'application/json' } })
      .then(async response => {
        const body: unknown = await response.json();
        setState(response.ok && isShipment(body) ? { kind: 'ready', shipment: body } : { kind: 'failed', status: response.status });
      })
      .catch(() => { if (!controller.signal.aborted) setState({ kind: 'failed', status: 0 }); });
    return () => controller.abort();
  }, [root]);
  switch (state.kind) {
    case 'loading': return <p role="status">Loading shipment…</p>;
    case 'failed': return <p role="alert">Shipment unavailable ({state.status}).</p>;
    case 'ready': return (
      <section aria-label="Shipment" data-state="ready">
        <h2>Outbound shipment</h2>
        <p>Order reference: <strong>{state.shipment.order}</strong></p>
        <p>Loading dock: <strong>{state.shipment.dock}</strong></p>
      </section>
    );
    default: { const _exhaustive: never = state; return _exhaustive; }
  }
}

function App({ root }: { root: string }) {
  return (
    <main>
      <h1>Shipment tracker</h1>
      <p>Mounted on the client with React createRoot.</p>
      <ShipmentPanel root={root} />
    </main>
  );
}

const element = document.getElementById('root');
const match = /^\/r\/[a-zA-Z0-9_-]{1,64}/.exec(location.pathname);
if (element && match) {
  element.dataset.mount = 'client';
  createRoot(element).render(<App root={match[0]} />);
}
