import type { ReactNode } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { queryClient } from '../lib/queryClient';
import { ToastViewport } from './ui';
import { WalletChangeWatcher } from './wallet/WalletChangeWatcher';

interface AppProvidersProps {
  children: ReactNode;
}

export function AppProviders({ children }: AppProvidersProps) {
  return (
    <QueryClientProvider client={queryClient}>
      {children}
      <WalletChangeWatcher />
      <ToastViewport />
    </QueryClientProvider>
  );
}
