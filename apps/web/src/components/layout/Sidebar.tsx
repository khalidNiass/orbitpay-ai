import { NavLink } from 'react-router-dom';
import { en } from '../../locales/en';
import { Brand } from '../Brand';
import { Badge, Icon } from '../ui';
import type { IconName } from '../ui/Icon';

export interface NavItem {
  to: string;
  label: string;
  icon: IconName;
}

export const navItems: readonly NavItem[] = [
  { to: '/dashboard', label: en.nav.dashboard, icon: 'grid' },
  { to: '/assistant', label: en.nav.assistant, icon: 'sparkles' },
  { to: '/send', label: en.nav.send, icon: 'send' },
  { to: '/transactions', label: en.nav.transactions, icon: 'list' },
  { to: '/wallet', label: en.nav.wallet, icon: 'wallet' },
  { to: '/security', label: en.nav.security, icon: 'shield' },
  { to: '/settings', label: en.nav.settings, icon: 'settings' },
  { to: '/support', label: en.nav.support, icon: 'help' },
];

interface SidebarNavProps {
  onNavigate?: (() => void) | undefined;
  label?: string | undefined;
}

export function SidebarNav({ onNavigate, label = en.nav.label }: SidebarNavProps) {
  return (
    <nav className="sidebar-nav" aria-label={label}>
      <ul className="sidebar-nav__list">
        {navItems.map((item) => (
          <li key={item.to}>
            <NavLink
              to={item.to}
              className={({ isActive }) =>
                `sidebar-nav__link ${isActive ? 'sidebar-nav__link--active' : ''}`.trim()
              }
              onClick={onNavigate}
            >
              <Icon name={item.icon} size={20} />
              <span>{item.label}</span>
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}

export function Sidebar() {
  return (
    <aside className="sidebar">
      <div className="sidebar__brand">
        <NavLink to="/" className="sidebar__brand-link">
          <Brand />
        </NavLink>
      </div>
      <SidebarNav />
      <div className="sidebar__footer">
        <Badge variant="info">{en.common.phasePreview}</Badge>
        <p>{en.common.previewNotice}</p>
      </div>
    </aside>
  );
}
