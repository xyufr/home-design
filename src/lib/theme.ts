import { useSyncExternalStore } from 'react';
import { usePrefs, type ThemePref } from '../store/prefsStore';

export type Theme = 'light' | 'dark' | 'gold';

const QUERY = '(prefers-color-scheme: dark)';

function systemDark(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia(QUERY).matches;
}

function subscribeSystem(cb: () => void) {
  if (typeof window === 'undefined' || !window.matchMedia) return () => {};
  const mq = window.matchMedia(QUERY);
  mq.addEventListener('change', cb);
  return () => mq.removeEventListener('change', cb);
}

/** The theme a preference resolves to right now ('system' follows prefers-color-scheme). */
export function resolveTheme(pref: ThemePref, dark = systemDark()): Theme {
  if (pref === 'dark') return 'dark';
  if (pref === 'gold') return 'gold';
  if (pref === 'system') return dark ? 'dark' : 'light';
  return 'light';
}

/** The UI theme in effect; re-renders when the preference or the system setting changes. */
export function useTheme(): Theme {
  const pref = usePrefs((s) => s.theme);
  const dark = useSyncExternalStore(subscribeSystem, systemDark, () => false);
  return resolveTheme(pref ?? 'light', dark);
}
