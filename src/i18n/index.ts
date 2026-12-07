import { usePrefs, type Lang } from '../store/prefsStore';
import { EN, ZH } from './messages';

export type { Lang };
export type MessageKey = keyof typeof EN;
export type Params = Record<string, string | number>;

const DICTS: Record<Lang, Record<MessageKey, string>> = { en: EN, zh: ZH };

/** The language names shown in the switcher, each in its own language. */
export const LANGS: { id: Lang; label: string }[] = [
  { id: 'en', label: 'English' },
  { id: 'zh', label: '中文' },
];

export const HTML_LANG: Record<Lang, string> = { en: 'en', zh: 'zh-CN' };

export function currentLang(): Lang {
  const l = usePrefs.getState().lang;
  return l === 'zh' ? 'zh' : 'en';
}

function format(s: string, params?: Params) {
  if (!params) return s;
  return s.replace(/\{(\w+)\}/g, (m, k: string) => (k in params ? String(params[k]) : m));
}

/** Translate `key` into a given language, filling `{name}` placeholders from `params`. */
export function translate(lang: Lang, key: MessageKey, params?: Params): string {
  return format(DICTS[lang][key] ?? EN[key] ?? key, params);
}

/**
 * Translate into the current language. Outside React, or in code a component
 * calls while rendering; a component that shows the result should also call
 * `useT()` (or `useLang()`) so it re-renders when the language changes.
 */
export function t(key: MessageKey, params?: Params): string {
  return translate(currentLang(), key, params);
}

/** Pick between two inline strings by language: for data that carries its own English name. */
export function pick(en: string, zh: string): string {
  return currentLang() === 'zh' ? zh : en;
}

export function useLang(): Lang {
  return usePrefs((s) => (s.lang === 'zh' ? 'zh' : 'en'));
}

/** `t` bound to the current language; the component re-renders on a switch. */
export function useT() {
  const lang = useLang();
  return (key: MessageKey, params?: Params) => translate(lang, key, params);
}
