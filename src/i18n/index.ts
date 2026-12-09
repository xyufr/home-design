import { usePrefs, type Lang } from '../store/prefsStore';
import { EN, FR, ZH } from './messages';

export type { Lang };
export type MessageKey = keyof typeof EN;
export type Params = Record<string, string | number>;

const DICTS: Record<Lang, Record<MessageKey, string>> = { en: EN, zh: ZH, fr: FR };

/** The language names shown in the switcher, each in its own language. */
export const LANGS: { id: Lang; label: string }[] = [
  { id: 'en', label: 'English' },
  { id: 'zh', label: '中文' },
  { id: 'fr', label: 'Français' },
];

export const HTML_LANG: Record<Lang, string> = { en: 'en', zh: 'zh-CN', fr: 'fr' };

/** a stored language, or English when it is missing or unknown */
export const asLang = (l: unknown): Lang => (l === 'zh' || l === 'fr' ? l : 'en');

export function currentLang(): Lang {
  return asLang(usePrefs.getState().lang);
}

function format(s: string, params?: Params) {
  if (!params) return s;
  return s.replace(/\{(\w+)\}/g, (m, k: string) => (k in params ? String(params[k]) : m));
}

/** Translate `key` into a given language, filling `{name}` placeholders from `params`; a missing message falls back to English. */
export function translate(lang: Lang, key: MessageKey, params?: Params): string {
  return format(DICTS[lang]?.[key] ?? EN[key] ?? key, params);
}

/**
 * Translate into the current language. Outside React, or in code a component
 * calls while rendering; a component that shows the result should also call
 * `useT()` (or `useLang()`) so it re-renders when the language changes.
 */
export function t(key: MessageKey, params?: Params): string {
  return translate(currentLang(), key, params);
}

/**
 * Pick between inline strings by language: for data that carries its own
 * names. French falls back to English when it is not given.
 */
export function pick<T = string>(en: T, zh: T, fr?: T): T {
  const lang = currentLang();
  return lang === 'zh' ? zh : lang === 'fr' && fr !== undefined ? fr : en;
}

export function useLang(): Lang {
  return usePrefs((s) => asLang(s.lang));
}

/** `t` bound to the current language; the component re-renders on a switch. */
export function useT() {
  const lang = useLang();
  return (key: MessageKey, params?: Params) => translate(lang, key, params);
}

/** a number written the way the current language writes it (French: 2 492) */
export const formatNumber = (n: number) => n.toLocaleString(HTML_LANG[currentLang()]);

/** a date and time written the way the current language writes it */
export const formatDateTime = (d: number | string | Date) => new Date(d).toLocaleString(HTML_LANG[currentLang()]);
