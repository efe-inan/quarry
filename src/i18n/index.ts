import { enMessages, type Messages } from './en';
import { trMessages } from './tr';

export type Locale = 'en' | 'tr';
export type ThemeMode = 'light' | 'dark';

export const LOCALE_COOKIE = 'NEXT_LOCALE';
export const THEME_COOKIE = 'NEXT_THEME';

const DICTIONARIES: Record<Locale, Messages> = {
  en: enMessages,
  tr: trMessages,
};

export function getMessages(locale: Locale): Messages {
  return DICTIONARIES[locale];
}

export function formatMessage(
  template: string,
  params: Record<string, string | number>
): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) =>
    key in params ? String(params[key]) : `{${key}}`
  );
}

export function writeClientCookie(name: string, value: string): void {
  if (typeof document === 'undefined') return;
  document.cookie = `${name}=${encodeURIComponent(value)}; path=/; max-age=31536000; SameSite=Lax`;
}

export type { Messages };
