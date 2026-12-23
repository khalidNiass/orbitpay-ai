import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  THEME_STORAGE_KEY,
  applyResolvedTheme,
  initTheme,
  resetThemeForTests,
  resolveTheme,
  useThemeStore,
} from './themeStore';

function setSystemPrefersDark(matches: boolean) {
  const listeners = new Set<(event: MediaQueryListEvent) => void>();
  const list = {
    matches,
    media: '(prefers-color-scheme: dark)',
    onchange: null,
    addEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => {
      listeners.add(listener);
    },
    removeEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => {
      listeners.delete(listener);
    },
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  } as unknown as MediaQueryList;
  vi.spyOn(window, 'matchMedia').mockReturnValue(list);
  return {
    emit(matchesNow: boolean) {
      for (const listener of listeners) {
        listener({ matches: matchesNow } as MediaQueryListEvent);
      }
    },
  };
}

afterEach(() => {
  resetThemeForTests();
  vi.restoreAllMocks();
});

describe('theme store', () => {
  it('resolves the system preference and applies it to the document', () => {
    setSystemPrefersDark(true);
    expect(resolveTheme('system')).toBe('dark');
    expect(resolveTheme('light')).toBe('light');

    applyResolvedTheme('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(document.documentElement.style.colorScheme).toBe('dark');
  });

  it('stores the chosen preference and applies the resolved theme', () => {
    useThemeStore.getState().setTheme('dark');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
    expect(useThemeStore.getState().preference).toBe('dark');
    expect(useThemeStore.getState().resolvedTheme).toBe('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
  });

  it('still applies the theme when storage is unavailable', () => {
    vi.spyOn(window.localStorage, 'setItem').mockImplementation(() => {
      throw new Error('storage disabled');
    });
    expect(() => useThemeStore.getState().setTheme('light')).not.toThrow();
    expect(useThemeStore.getState().resolvedTheme).toBe('light');
  });

  it('initialises from storage and falls back to system for unknown values', () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, 'dark');
    initTheme();
    expect(useThemeStore.getState().preference).toBe('dark');
    expect(useThemeStore.getState().resolvedTheme).toBe('dark');

    window.localStorage.setItem(THEME_STORAGE_KEY, 'sepia');
    initTheme();
    expect(useThemeStore.getState().preference).toBe('system');
  });

  it('follows system changes only while the preference is system', async () => {
    // A fresh module instance avoids the cached MediaQueryList from earlier tests.
    vi.resetModules();
    const media = setSystemPrefersDark(false);
    const fresh = await import('./themeStore');

    fresh.initTheme();
    expect(fresh.useThemeStore.getState().resolvedTheme).toBe('light');

    media.emit(true);
    expect(fresh.useThemeStore.getState().resolvedTheme).toBe('dark');

    fresh.useThemeStore.getState().setTheme('light');
    media.emit(true);
    expect(fresh.useThemeStore.getState().resolvedTheme).toBe('light');
  });
});
