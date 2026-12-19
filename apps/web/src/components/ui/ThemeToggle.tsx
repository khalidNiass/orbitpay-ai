import { en } from '../../locales/en';
import { useThemeStore } from '../../stores/themeStore';
import { Icon } from './Icon';

export function ThemeToggle() {
  const resolvedTheme = useThemeStore((state) => state.resolvedTheme);
  const setTheme = useThemeStore((state) => state.setTheme);
  const isDark = resolvedTheme === 'dark';

  return (
    <button
      type="button"
      role="switch"
      className="theme-toggle"
      aria-checked={isDark}
      aria-label={en.common.themeDarkMode}
      onClick={() => setTheme(isDark ? 'light' : 'dark')}
    >
      <span className="theme-toggle__track" aria-hidden="true">
        <span className="theme-toggle__thumb">
          <span className="theme-toggle__icon theme-toggle__icon--sun">
            <Icon name="sun" size={15} />
          </span>
          <span className="theme-toggle__icon theme-toggle__icon--moon">
            <Icon name="moon" size={15} />
          </span>
        </span>
      </span>
    </button>
  );
}
