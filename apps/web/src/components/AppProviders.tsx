import { useEffect } from 'react';
import type { ReactNode } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { queryClient } from '../lib/queryClient';
import { initTheme } from '../stores/themeStore';
import { ToastViewport } from './ui';
import { WalletChangeWatcher } from './wallet/WalletChangeWatcher';

interface AppProvidersProps {
  children: ReactNode;
}

export function AppProviders({ children }: AppProvidersProps) {
  useEffect(() => {
    initTheme();
  }, []);

  return (
    <QueryClientProvider client={queryClient}>
      {children}
      <WalletChangeWatcher />
      <ToastViewport />
    </QueryClientProvider>
  );
}
