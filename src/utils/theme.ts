export type ThemePref = 'auto' | 'light' | 'dark';
export type ResolvedTheme = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'nova_hub_theme_v1';

export const THEME_LABELS: Record<ThemePref, string> = {
  auto: 'Auto',
  light: 'Light',
  dark: 'Dark',
};

/** Page colour behind the glass; the browser tints its toolbar with it. */
export const THEME_COLORS: Record<ResolvedTheme, string> = {
  light: '#f5f6f8',
  dark: '#0b1120',
};

export function normalizeThemePref(value: unknown): ThemePref {
  return value === 'light' || value === 'dark' || value === 'auto' ? value : 'auto';
}

export function resolveTheme(pref: ThemePref, systemPrefersDark: boolean): ResolvedTheme {
  if (pref === 'auto') return systemPrefersDark ? 'dark' : 'light';
  return pref;
}

export function loadThemePref(): ThemePref {
  if (typeof window === 'undefined') return 'auto';
  try {
    return normalizeThemePref(window.localStorage.getItem(THEME_STORAGE_KEY));
  } catch {
    return 'auto';
  }
}

export function saveThemePref(pref: ThemePref): void {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, pref);
  } catch {
    // Private mode: the choice lasts until the page closes.
  }
}

/** Puts the theme on <html> so CSS can switch colours, and tints the browser toolbar. */
export function applyTheme(resolved: ResolvedTheme): void {
  const root = document.documentElement;
  root.classList.toggle('dark', resolved === 'dark');
  root.style.colorScheme = resolved;
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', THEME_COLORS[resolved]);
}
