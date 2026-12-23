import { Suspense, lazy } from 'react';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { AppProviders } from './components/AppProviders';
import { ConnectWalletDialog } from './components/ConnectWalletDialog';
import { AppShell } from './components/layout/AppShell';
import { ProtectedRoute } from './components/layout/ProtectedRoute';
import { RouteFallback } from './components/layout/RouteFallback';
import { LandingPage } from './pages/LandingPage';

// The landing page ships with the initial bundle because it is the first paint.
// Every signed-in page is split so the landing page stays small on mobile.
const AssistantPage = lazy(() =>
  import('./pages/AssistantPage').then((module) => ({ default: module.AssistantPage })),
);
const DashboardPage = lazy(() =>
  import('./pages/DashboardPage').then((module) => ({ default: module.DashboardPage })),
);
const NotFoundPage = lazy(() =>
  import('./pages/NotFoundPage').then((module) => ({ default: module.NotFoundPage })),
);
const SecurityPage = lazy(() =>
  import('./pages/SecurityPage').then((module) => ({ default: module.SecurityPage })),
);
const SendPaymentPage = lazy(() =>
  import('./pages/SendPaymentPage').then((module) => ({ default: module.SendPaymentPage })),
);
const SettingsPage = lazy(() =>
  import('./pages/SettingsPage').then((module) => ({ default: module.SettingsPage })),
);
const SupportPage = lazy(() =>
  import('./pages/SupportPage').then((module) => ({ default: module.SupportPage })),
);
const TransactionsPage = lazy(() =>
  import('./pages/TransactionsPage').then((module) => ({ default: module.TransactionsPage })),
);
const WalletPage = lazy(() =>
  import('./pages/WalletPage').then((module) => ({ default: module.WalletPage })),
);

export function App() {
  return (
    <AppProviders>
      <BrowserRouter>
        <Suspense fallback={<RouteFallback />}>
          <Routes>
            <Route path="/" element={<LandingPage />} />
            <Route element={<AppShell />}>
              <Route element={<ProtectedRoute />}>
                <Route path="/dashboard" element={<DashboardPage />} />
                <Route path="/assistant" element={<AssistantPage />} />
                <Route path="/send" element={<SendPaymentPage />} />
                <Route path="/transactions" element={<TransactionsPage />} />
                <Route path="/wallet" element={<WalletPage />} />
                <Route path="/security" element={<SecurityPage />} />
                <Route path="/settings" element={<SettingsPage />} />
                <Route path="/support" element={<SupportPage />} />
              </Route>
            </Route>
            <Route path="*" element={<NotFoundPage />} />
          </Routes>
        </Suspense>
        <ConnectWalletDialog />
      </BrowserRouter>
    </AppProviders>
  );
}
