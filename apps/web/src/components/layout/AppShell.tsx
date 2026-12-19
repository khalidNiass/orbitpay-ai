import { Outlet } from 'react-router-dom';
import { en } from '../../locales/en';
import { MobileDrawer } from './MobileDrawer';
import { Sidebar } from './Sidebar';
import { TopBar } from './TopBar';

export function AppShell() {
  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">
        {en.common.skipToContent}
      </a>
      <Sidebar />
      <div className="app-shell__body">
        <TopBar />
        <main id="main-content" className="app-main" tabIndex={-1}>
          <Outlet />
        </main>
      </div>
      <MobileDrawer />
    </div>
  );
}
