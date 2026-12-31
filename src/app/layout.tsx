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
    'In-browser PostgreSQL (WASM) workbench with CRDT multiplayer spatial schema canvas, EXPLAIN ANALYZE diagnostics, and live RLS simulation.',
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
