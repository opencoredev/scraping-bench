import type { ReactNode } from 'react';
export const metadata = { title: 'Northstar field service' };
export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="en"><body style={{ font: '17px/1.6 system-ui, sans-serif', color: '#18304a', margin: '0 auto', maxWidth: 760, padding: 24 }}>{children}</body></html>;
}
