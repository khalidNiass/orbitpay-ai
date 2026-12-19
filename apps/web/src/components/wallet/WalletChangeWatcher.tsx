import { useEffect } from 'react';
import { freighterAdapter } from '../../lib/wallet/freighter';
import { useWalletStore } from '../../stores/walletStore';

/**
 * Watches the active Freighter account and network while a wallet is connected.
 * Account or network changes invalidate the local session and revoke it on the server.
 */
export function WalletChangeWatcher() {
  const status = useWalletStore((state) => state.status);
  const shouldWatch = status === 'connected' || status === 'wrong_network';

  useEffect(() => {
    if (!shouldWatch) return;
    const stop = freighterAdapter.watchWalletChanges((change) => {
      void useWalletStore.getState().handleWalletChange(change);
    });
    return stop;
  }, [shouldWatch]);

  return null;
}
