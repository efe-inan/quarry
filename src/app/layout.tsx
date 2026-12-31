import type { Metadata } from 'next';
import { IBM_Plex_Sans, JetBrains_Mono } from 'next/font/google';
import { cookies } from 'next/headers';
import { PreferencesProvider } from '@/components/providers/PreferencesProvider';
import type { Locale, ThemeMode } from '@/i18n';
import './globals.css';

const ibmPlexSans = IBM_Plex_Sans({
  subsets: ['latin', 'latin-ext'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-ibm-plex-sans',
  display: 'swap',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin', 'latin-ext'],
  weight: ['400', '500', '600'],
  variable: '--font-jetbrains-mono',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'Quarry — Browser-Native PostgreSQL Studio',
  description:
    'In-browser PostgreSQL (WASM) workbench with local-first CRDT multiplayer schema canvas, live EXPLAIN ANALYZE diagnostics, and Row-Level Security simulation.',
  metadataBase: new URL('https://quarry.efeinan.dev'),
  openGraph: {
    title: 'Quarry — Browser-Native PostgreSQL Studio',
    description:
      'Real PostgreSQL compiled to WebAssembly in a Web Worker, paired with 60fps spatial schema modeling, Yjs CRDT sync, EXPLAIN ANALYZE, and live RLS inspection.',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Quarry — Browser-Native PostgreSQL Studio',
    description:
      'Zero-signup PostgreSQL WASM workbench with CRDT multiplayer, EXPLAIN ANALYZE flamegraphs, and RLS simulation.',
  },
  robots: {
    index: true,
    follow: true,
  },
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const cookieStore = await cookies();
  const locale: Locale = cookieStore.get('NEXT_LOCALE')?.value === 'tr' ? 'tr' : 'en';
  const theme: ThemeMode = cookieStore.get('NEXT_THEME')?.value === 'dark' ? 'dark' : 'light';

  return (
    <html
      lang={locale}
      data-theme={theme}
      className={`${ibmPlexSans.variable} ${jetbrainsMono.variable}`}
      suppressHydrationWarning
    >
      <body className="min-h-dvh antialiased">
        <PreferencesProvider initialLocale={locale} initialTheme={theme}>
          {children}
        </PreferencesProvider>
      </body>
    </html>
  );
}
