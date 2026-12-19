import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, vi } from 'vitest';
import { cleanup } from '@testing-library/react';
import { resetThemeForTests } from '../stores/themeStore';
import { useUiStore } from '../stores/uiStore';
import { useWalletStore } from '../stores/walletStore';

vi.mock('@stellar/varial-sdk', () => ({
  isConnected: vi.fn(async () => ({ isConnected: false })),
  isAllowed: vi.fn(async () => ({ isAllowed: false })),
  getAddress: vi.fn(async () => ({ address: '' })),
  getNetwork: vi.fn(async () => ({ network: '', networkPassphrase: '' })),
  requestAccess: vi.fn(async () => ({ address: '' })),
  disconnect: vi.fn(async () => ({})),
  signMessage: vi.fn(async () => ({ signedMessage: null, signerAddress: '' })),
  signTransaction: vi.fn(async () => ({ signedTxXdr: '', signerAddress: '' })),
  WatchWalletChanges: class {
    timeout: number;
    isRunning = false;

    constructor(timeout = 3000) {
      this.timeout = timeout;
    }

    watch(): { error?: { code: number; message: string } } {
      return {};
    }

    stop(): void {
      this.isRunning = false;
    }
  },
}));

if (typeof window !== 'undefined' && typeof window.matchMedia !== 'function') {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: (query: string): MediaQueryList => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => undefined,
      removeListener: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => false,
    }),
  });
}

beforeEach(() => {
  resetThemeForTests();
  useUiStore.getState().resetUi();
  useWalletStore.getState().resetWallet();
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            error: {
              code: 'RATE_LIMIT_UNAVAILABLE',
              message: 'Authentication is temporarily unavailable.',
            },
          }),
          { status: 503, headers: { 'Content-Type': 'application/json' } },
        ),
    ),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
