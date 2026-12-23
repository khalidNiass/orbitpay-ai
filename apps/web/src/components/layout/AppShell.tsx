import { Suspense, useEffect } from 'react';
import { Outlet } from 'react-router-dom';
import { en } from '../../locales/en';
import { useWalletStore } from '../../stores/walletStore';
import { MobileDrawer } from './MobileDrawer';
import { RouteFallback } from './RouteFallback';
import { Sidebar } from './Sidebar';
import { TopBar } from './TopBar';

export function AppShell() {
  const status = useWalletStore((state) => state.status);
  const checkWallet = useWalletStore((state) => state.checkWallet);

  // Detect Freighter once for the whole shell so no page shows "Checking…" forever.
  useEffect(() => {
    if (status === 'idle') void checkWallet();
  }, [status, checkWallet]);

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">
        {en.common.skipToContent}
      </a>
      <Sidebar />
      <div className="app-shell__body">
        <TopBar />
        <main id="main-content" className="app-main" tabIndex={-1}>
          <Suspense fallback={<RouteFallback />}>
            <Outlet />
          </Suspense>
        </main>
      </div>
      <MobileDrawer />
    </div>
  );
}
