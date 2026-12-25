import type { Metadata, Viewport } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Supa Inspector',
  description: 'Inspect how your web app talks to Supabase.',
  robots: { index: false, follow: false },
};
export const viewport: Viewport = { themeColor: '#181b22', colorScheme: 'dark' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}
