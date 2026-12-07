/** Render Studio colour scheme: light by default, dark on request (kept in this browser) */
export type StudioTheme = 'light' | 'dark';

const KEY = 'render-studio-theme';

export function studioTheme(): StudioTheme {
  try {
    return localStorage.getItem(KEY) === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

export function saveStudioTheme(theme: StudioTheme): void {
  try {
    localStorage.setItem(KEY, theme);
  } catch {
    /* private mode: the choice lasts for this visit only */
  }
}
