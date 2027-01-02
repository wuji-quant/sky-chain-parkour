import { useCallback, useSyncExternalStore } from 'react';
import { TRANSLATIONS } from './translations';
import { LOCALE_NAMES, SUPPORTED_LOCALES, type Locale, type TranslationKey } from './types';

export { LOCALE_NAMES, SUPPORTED_LOCALES };
export type { Locale, TranslationKey };

const LOCALE_STORAGE_KEY = 'skychain_locale_v1';

function normalizeLocale(raw: string | null | undefined): Locale | null {
  if (!raw) return null;
  const low = raw.trim().toLowerCase().replace('_', '-');
  if (low === 'zh-cn' || low === 'zh-sg' || low === 'zh-hans') return 'zh-CN';
  if (low === 'zh-tw' || low === 'zh-hk' || low === 'zh-mo' || low === 'zh-hant') return 'zh-TW';
  if (low.startsWith('zh')) return 'zh-CN';
  if (low.startsWith('ja')) return 'ja';
  if (low.startsWith('en')) return 'en';
  return null;
}

function detectInitialLocale(): Locale {
  if (typeof window === 'undefined') return 'zh-CN';
  try {
    const saved = normalizeLocale(window.localStorage.getItem(LOCALE_STORAGE_KEY));
    if (saved) return saved;
  } catch {
    // ignore storage errors
  }

  const langs = Array.isArray(navigator.languages) && navigator.languages.length > 0
    ? navigator.languages
    : [navigator.language];
  for (const l of langs) {
    const matched = normalizeLocale(l);
    if (matched) return matched;
  }
  return 'en';
}

let currentLocale: Locale = detectInitialLocale();
const listeners = new Set<() => void>();

function applyDocumentLang(locale: Locale): void {
  if (typeof document !== 'undefined') {
    document.documentElement.lang = locale;
  }
}

applyDocumentLang(currentLocale);

export function getLocale(): Locale {
  return currentLocale;
}

export function setLocale(next: Locale): void {
  const normalized = normalizeLocale(next) ?? 'en';
  if (normalized === currentLocale) return;
  currentLocale = normalized;
  applyDocumentLang(normalized);
  try {
    window.localStorage.setItem(LOCALE_STORAGE_KEY, normalized);
  } catch {
    // ignore storage errors
  }
  for (const fn of listeners) fn();
}

export function subscribeLocale(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function t(key: TranslationKey, params?: Record<string, string | number>, localeOverride?: Locale): string {
  const loc = localeOverride ?? currentLocale;
  const dict = TRANSLATIONS[loc] ?? TRANSLATIONS.en;
  let text = dict[key] ?? TRANSLATIONS.en[key] ?? key;
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      text = text.replaceAll(`{${k}}`, String(v));
    }
  }
  return text;
}

export function useI18n() {
  const locale = useSyncExternalStore(subscribeLocale, getLocale, getLocale);
  const translate = useCallback(
    (key: TranslationKey, params?: Record<string, string | number>) => t(key, params, locale),
    [locale]
  );

  return {
    locale,
    setLocale,
    t: translate,
    locales: SUPPORTED_LOCALES,
    localeNames: LOCALE_NAMES,
  };
}
