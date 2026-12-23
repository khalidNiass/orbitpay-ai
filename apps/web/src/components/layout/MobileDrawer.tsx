import { useRef } from 'react';
import { Link } from 'react-router-dom';
import { en } from '../../locales/en';
import { useFocusTrap } from '../../lib/focusTrap';
import { useUiStore } from '../../stores/uiStore';
import { Brand } from '../Brand';
import { Button, Icon, ThemeToggle } from '../ui';
import { SidebarNav } from './Sidebar';

function MobileDrawerPanel({ onClose }: { onClose: () => void }) {
  const panelRef = useRef<HTMLDivElement>(null);
  useFocusTrap(true, onClose, panelRef);

  return (
    <div
      className="drawer-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        id="mobile-navigation"
        className="drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="mobile-navigation-title"
        tabIndex={-1}
      >
        <div className="drawer__header">
          <h2 className="sr-only" id="mobile-navigation-title">
            {en.common.openNavigation}
          </h2>
          <Brand compact />
          <Button
            variant="icon"
            className="drawer__close"
            onClick={onClose}
            aria-label={en.common.closeNavigation}
          >
            <Icon name="close" size={20} />
          </Button>
        </div>
        <SidebarNav onNavigate={onClose} label={en.nav.mobileLabel} />
        <div className="drawer__footer">
          <div className="drawer__theme">
            <span className="drawer__theme-label">{en.common.theme}</span>
            <ThemeToggle />
          </div>
          <Link className="drawer__home-link" to="/" onClick={onClose}>
            {en.common.backHome}
          </Link>
          <p>{en.common.networkNotice}</p>
        </div>
      </div>
    </div>
  );
}

export function MobileDrawer() {
  const open = useUiStore((state) => state.drawerOpen);
  const closeDrawer = useUiStore((state) => state.closeDrawer);
  if (!open) return null;
  return <MobileDrawerPanel onClose={closeDrawer} />;
}
