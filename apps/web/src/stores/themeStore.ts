import { create } from 'zustand';

export type ThemePreference = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'orbitpay.theme';

interface ThemeState {
  preference: ThemePreference;
  resolvedTheme: ResolvedTheme;
  setTheme: (preference: ThemePreference) => void;
}

function isThemePreference(value: string | null): value is ThemePreference {
  return value === 'light' || value === 'dark' || value === 'system';
}

function getSystemTheme(): ResolvedTheme {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return 'light';
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function resolveTheme(preference: ThemePreference): ResolvedTheme {
  return preference === 'system' ? getSystemTheme() : preference;
}

export function applyResolvedTheme(resolved: ResolvedTheme): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.dataset.theme = resolved;
  root.style.colorScheme = resolved;
}

function readStoredTheme(): ThemePreference {
  if (typeof window === 'undefined') return 'system';
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    return isThemePreference(stored) ? stored : 'system';
  } catch {
    return 'system';
  }
}

let mediaQueryList: MediaQueryList | null = null;
let mediaListenerAttached = false;

function handleSystemThemeChange(event: MediaQueryListEvent): void {
  const state = useThemeStore.getState();
  if (state.preference !== 'system') return;
  const resolved: ResolvedTheme = event.matches ? 'dark' : 'light';
  applyResolvedTheme(resolved);
  useThemeStore.setState({ resolvedTheme: resolved });
}

function attachSystemListener(): void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
  if (!mediaQueryList) {
    mediaQueryList = window.matchMedia('(prefers-color-scheme: dark)');
  }
  if (!mediaListenerAttached) {
    mediaQueryList.addEventListener('change', handleSystemThemeChange);
    mediaListenerAttached = true;
  }
}

export const useThemeStore = create<ThemeState>((set) => ({
  preference: 'system',
  resolvedTheme: getSystemTheme(),
  setTheme: (preference) => {
    const resolved = resolveTheme(preference);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, preference);
    } catch {
      // Storage can be unavailable in private modes. The theme still applies for this visit.
    }
    applyResolvedTheme(resolved);
    set({ preference, resolvedTheme: resolved });
    attachSystemListener();
  },
}));

export function initTheme(): void {
  const stored = readStoredTheme();
  const resolved = resolveTheme(stored);
  applyResolvedTheme(resolved);
  useThemeStore.setState({ preference: stored, resolvedTheme: resolved });
  attachSystemListener();
}

/** Test helper: clears the stored preference and resets store state. */
export function resetThemeForTests(): void {
  try {
    window.localStorage.removeItem(THEME_STORAGE_KEY);
  } catch {
    // Ignore storage access errors in tests.
  }
  const resolved = getSystemTheme();
  applyResolvedTheme(resolved);
  useThemeStore.setState({ preference: 'system', resolvedTheme: resolved });
}
