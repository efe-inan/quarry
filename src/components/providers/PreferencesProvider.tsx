'use client';

import { createContext, useCallback, useContext, useMemo, useState } from 'react';
import {
  getMessages,
  LOCALE_COOKIE,
  THEME_COOKIE,
  writeClientCookie,
  type Locale,
  type Messages,
  type ThemeMode,
} from '@/i18n';

interface PreferencesContextValue {
  locale: Locale;
  theme: ThemeMode;
  messages: Messages;
  setLocale: (next: Locale) => void;
  toggleLocale: () => void;
  setTheme: (next: ThemeMode) => void;
  toggleTheme: () => void;
}

const PreferencesContext = createContext<PreferencesContextValue | null>(null);

export function PreferencesProvider({
  initialLocale,
  initialTheme,
  children,
}: {
  initialLocale: Locale;
  initialTheme: ThemeMode;
  children: React.ReactNode;
}) {
  const [locale, setLocaleState] = useState<Locale>(initialLocale);
  const [theme, setThemeState] = useState<ThemeMode>(initialTheme);

  const setLocale = useCallback((next: Locale) => {
    setLocaleState(next);
    writeClientCookie(LOCALE_COOKIE, next);
    if (typeof document !== 'undefined') {
      document.documentElement.lang = next;
    }
  }, []);

  const toggleLocale = useCallback(() => {
    setLocale(locale === 'en' ? 'tr' : 'en');
  }, [locale, setLocale]);

  const setTheme = useCallback((next: ThemeMode) => {
    setThemeState(next);
    writeClientCookie(THEME_COOKIE, next);
    if (typeof document !== 'undefined') {
      const root = document.documentElement;
      root.classList.add('theme-switching');
      void root.offsetHeight;
      root.setAttribute('data-theme', next);
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          root.classList.remove('theme-switching');
        });
      });
    }
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme(theme === 'light' ? 'dark' : 'light');
  }, [theme, setTheme]);

  const value = useMemo<PreferencesContextValue>(
    () => ({
      locale,
      theme,
      messages: getMessages(locale),
      setLocale,
      toggleLocale,
      setTheme,
      toggleTheme,
    }),
    [locale, theme, setLocale, toggleLocale, setTheme, toggleTheme]
  );

  return (
    <PreferencesContext.Provider value={value}>{children}</PreferencesContext.Provider>
  );
}

export function usePreferences(): PreferencesContextValue {
  const ctx = useContext(PreferencesContext);
  if (!ctx) {
    throw new Error('usePreferences must be used within PreferencesProvider.');
  }
  return ctx;
}
