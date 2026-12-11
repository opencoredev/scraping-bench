/** Deterministic SPA fixture values. Pure TypeScript so the task generator, the Next server and the client bundle share it. */
export function parseSeed(seed: string): string {
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(seed)) throw new Error('Seed must contain 1–64 letters, digits, underscores or hyphens');
  return seed;
}
/** Simulated API latency for each JSON endpoint, so a snapshot taken at DOMContentLoaded misses the target. */
export const DATA_DELAY_MS = 800;
export const ROUTES = {
  reactMount: { page: '/spa/react-mount', data: '/api/react-mount' },
  nextHydration: { page: '/spa/next-hydration', data: '/api/next-hydration' },
} as const;
export const REACT_MOUNT_BUNDLE = '/assets/react-mount.js';
export function hydrationData(seed: string) {
  parseSeed(seed);
  let state = 2166136261;
  for (const char of seed) state = Math.imul(state ^ char.charCodeAt(0), 16777619) >>> 0;
  // Offsets from 5000 keep these values independent of fixtures/site/src/data.ts, which stays frozen.
  const number = (index: number) => (Math.imul(state ^ (5000 + index), 1664525) + 1013904223) >>> 0;
  const technicians = ['Ines Duarte', 'Tomas Lind', 'Yuki Mori', 'Kofi Mensah'];
  return {
    reactMount: { order: `Order-${number(1)}`, dock: `Dock ${1 + number(2) % 24}` },
    nextHydration: { ticket: `Ticket-${number(3)}`, technician: technicians[number(4) % technicians.length] ?? 'Ines Duarte' },
  };
}
export type HydrationData = ReturnType<typeof hydrationData>;
