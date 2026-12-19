import {
  WatchWalletChanges,
  disconnect as disconnectFreighter,
  getAddress,
  getNetwork,
  isAllowed,
  isConnected,
  requestAccess,
  signMessage as signWalletMessage,
  signTransaction as signWalletTransaction,
} from '@stellar/varial-sdk';
import { StrKey } from '@stellar/stellar-sdk';

export type WalletAdapterErrorCode =
  | 'freighter_unavailable'
  | 'user_rejected'
  | 'invalid_address'
  | 'freighter_error'
  | 'disconnect_failed';

export class WalletAdapterError extends Error {
  readonly code: WalletAdapterErrorCode;

  constructor(code: WalletAdapterErrorCode) {
    super(code);
    this.name = 'WalletAdapterError';
    this.code = code;
  }
}

export interface WalletNetwork {
  readonly network: string;
  readonly networkPassphrase: string;
}

export interface WalletSignature {
  readonly signedMessage: string;
  readonly signerAddress: string;
}

export interface WalletChange {
  readonly address: string;
  readonly network: string;
  readonly networkPassphrase: string;
}

export interface WalletSignedTransaction {
  readonly signedTxXdr: string;
  readonly signerAddress: string;
}

export interface WalletAdapter {
  isAvailable(): Promise<boolean>;
  getAuthorizedAddress(): Promise<string | null>;
  requestAccess(): Promise<string>;
  getNetwork(): Promise<WalletNetwork>;
  disconnect(): Promise<void>;
  signMessage(
    message: string,
    options: { address: string; networkPassphrase: string },
  ): Promise<WalletSignature>;
  signTransaction(
    transactionXdr: string,
    options: { address: string; networkPassphrase: string },
  ): Promise<WalletSignedTransaction>;
  watchWalletChanges(onChange: (change: WalletChange) => void): () => void;
}

const WATCH_INTERVAL_MS = 1500;

function normalizeSignedMessage(value: unknown): string | null {
  if (typeof value === 'string') return value.trim() === '' ? null : value;
  if (value !== null && typeof value === 'object') {
    const base64 = (value as { toString?: (encoding?: string) => string }).toString?.('base64');
    return typeof base64 === 'string' && base64 !== '' ? base64 : null;
  }
  return null;
}

interface FreighterErrorLike {
  readonly message?: string;
}

function isRejection(error: FreighterErrorLike | undefined): boolean {
  const message = typeof error?.message === 'string' ? error.message.toLowerCase() : '';
  return /reject|denied|declined|decline|cancel/u.test(message);
}

function isPublicKey(value: unknown): value is string {
  return typeof value === 'string' && StrKey.isValidEd25519PublicKey(value);
}

function adapterError(error: unknown): WalletAdapterError {
  return error instanceof WalletAdapterError ? error : new WalletAdapterError('freighter_error');
}

export const freighterAdapter: WalletAdapter = {
  async isAvailable(): Promise<boolean> {
    try {
      const result = await isConnected();
      return !result.error && result.isConnected;
    } catch {
      return false;
    }
  },

  async getAuthorizedAddress(): Promise<string | null> {
    try {
      const allowed = await isAllowed();
      if (allowed.error) throw new WalletAdapterError('freighter_error');
      if (!allowed.isAllowed) return null;

      const result = await getAddress();
      if (result.error) throw new WalletAdapterError('freighter_error');
      if (result.address === '') return null;
      if (!isPublicKey(result.address)) throw new WalletAdapterError('invalid_address');
      return result.address;
    } catch (error) {
      throw adapterError(error);
    }
  },

  async requestAccess(): Promise<string> {
    try {
      const available = await freighterAdapter.isAvailable();
      if (!available) throw new WalletAdapterError('freighter_unavailable');

      const result = await requestAccess();
      if (result.error) {
        throw new WalletAdapterError(
          isRejection(result.error) ? 'user_rejected' : 'freighter_error',
        );
      }
      if (!isPublicKey(result.address)) throw new WalletAdapterError('invalid_address');
      return result.address;
    } catch (error) {
      throw adapterError(error);
    }
  },

  async getNetwork(): Promise<WalletNetwork> {
    try {
      const result = await getNetwork();
      if (result.error) throw new WalletAdapterError('freighter_error');
      if (typeof result.network !== 'string' || typeof result.networkPassphrase !== 'string') {
        throw new WalletAdapterError('freighter_error');
      }
      if (result.network === '' || result.networkPassphrase === '') {
        throw new WalletAdapterError('freighter_error');
      }
      return { network: result.network, networkPassphrase: result.networkPassphrase };
    } catch (error) {
      throw adapterError(error);
    }
  },

  async disconnect(): Promise<void> {
    try {
      const result = await disconnectFreighter();
      if (result.error) throw new WalletAdapterError('disconnect_failed');
    } catch (error) {
      if (error instanceof WalletAdapterError) throw error;
      throw new WalletAdapterError('disconnect_failed');
    }
  },

  async signMessage(
    message: string,
    options: { address: string; networkPassphrase: string },
  ): Promise<WalletSignature> {
    try {
      const result = await signWalletMessage(message, {
        address: options.address,
        networkPassphrase: options.networkPassphrase,
      });
      if (result.error) {
        throw new WalletAdapterError(
          isRejection(result.error) ? 'user_rejected' : 'freighter_error',
        );
      }
      const signedMessage = normalizeSignedMessage(result.signedMessage);
      if (signedMessage === null) throw new WalletAdapterError('freighter_error');
      const signerAddress = typeof result.signerAddress === 'string' ? result.signerAddress : '';
      return { signedMessage, signerAddress };
    } catch (error) {
      throw adapterError(error);
    }
  },

  async signTransaction(
    transactionXdr: string,
    options: { address: string; networkPassphrase: string },
  ): Promise<WalletSignedTransaction> {
    try {
      const result = await signWalletTransaction(transactionXdr, {
        address: options.address,
        networkPassphrase: options.networkPassphrase,
      });
      if (result.error) {
        throw new WalletAdapterError(
          isRejection(result.error) ? 'user_rejected' : 'freighter_error',
        );
      }
      if (typeof result.signedTxXdr !== 'string' || result.signedTxXdr.trim() === '') {
        throw new WalletAdapterError('freighter_error');
      }
      return {
        signedTxXdr: result.signedTxXdr,
        signerAddress: typeof result.signerAddress === 'string' ? result.signerAddress : '',
      };
    } catch (error) {
      throw adapterError(error);
    }
  },

  watchWalletChanges(onChange: (change: WalletChange) => void): () => void {
    try {
      const watcher = new WatchWalletChanges(WATCH_INTERVAL_MS);
      const started = watcher.watch((params) => {
        if (params.error) return;
        if (!isPublicKey(params.address)) return;
        onChange({
          address: params.address,
          network: typeof params.network === 'string' ? params.network : '',
          networkPassphrase:
            typeof params.networkPassphrase === 'string' ? params.networkPassphrase : '',
        });
      });
      if (started.error) {
        watcher.stop();
        return () => undefined;
      }
      let stopped = false;
      return () => {
        if (stopped) return;
        stopped = true;
        watcher.stop();
      };
    } catch {
      return () => undefined;
    }
  },
};
