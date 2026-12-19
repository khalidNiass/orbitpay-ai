import type { AppConfig } from '../../config/env.ts';
import type { AuthenticatedSession } from '../auth/service.ts';
import { validatePaymentDraft } from '../payments/draft-validation.ts';
import type {
  PaymentDraftValidationInput,
  PaymentDraftValidationResult,
} from '../payments/draft-validation.ts';
import type { PaymentRepository } from '../payments/types.ts';
import { resolvePaymentAssetAllowlist, TESTNET_NETWORK_PASSPHRASE } from '../stellar/config.ts';
import type { HorizonClient } from '../stellar/horizon.ts';
import { screenSecretsForLeaks } from './secret-screen.ts';
import { AI_TOOL_NAMES } from './types.ts';
import type { AiToolName } from './types.ts';

export interface WalletInfoToolResult {
  readonly address: string;
  readonly network: 'testnet';
}

export interface OtherAssetBalance {
  readonly assetCode: string;
  readonly assetIssuer: string | null;
  readonly balance: string;
}

export interface BalancesToolResult {
  readonly available: boolean;
  readonly reason: 'NETWORK_UNAVAILABLE' | 'ACCOUNT_NOT_FOUND' | null;
  readonly address: string;
  readonly network: 'testnet';
  readonly xlm: string | null;
  readonly usdc: string | null;
  readonly other: readonly OtherAssetBalance[];
  readonly fetchedAt: string;
}

export interface NetworkStatusToolResult {
  readonly network: 'testnet';
  readonly horizonReachable: boolean;
  readonly latestLedger: number | null;
  readonly networkPassphrase: string;
  readonly checkedAt: string;
}

export interface AiToolContext {
  readonly wallet: WalletInfoToolResult;
  readonly allowedAssets: readonly {
    readonly code: 'XLM' | 'USDC';
    readonly issuer: string | null;
  }[];
  readonly balances: BalancesToolResult | null;
  readonly networkStatus: NetworkStatusToolResult | null;
}

export interface AiToolExecutor {
  readonly tools: readonly AiToolName[];
  getWalletInfo(auth: AuthenticatedSession): WalletInfoToolResult;
  getBalances(auth: AuthenticatedSession): Promise<BalancesToolResult>;
  getNetworkStatus(): Promise<NetworkStatusToolResult>;
  preparePaymentDraft(
    auth: AuthenticatedSession,
    input: PaymentDraftValidationInput,
  ): Promise<PaymentDraftValidationResult>;
  collectContext(auth: AuthenticatedSession, message: string): Promise<AiToolContext>;
}

export interface AiToolExecutorOptions {
  readonly config: Pick<
    AppConfig,
    'stellarNetwork' | 'paymentsEnabled' | 'paymentAssetAllowlist' | 'usdcIssuer'
  >;
  readonly repository: PaymentRepository;
  readonly horizon: HorizonClient;
  readonly now?: () => Date;
}

const BALANCE_KEYWORDS =
  /\b(?:balance|balances|how much|funds|hold|holdings|have|available|account|worth|xlm|usdc)\b/iu;
const NETWORK_KEYWORDS = /\b(?:network|status|horizon|online|reachable|ledger|testnet|offline)\b/iu;

/**
 * Deterministic, session-scoped, read-only AI tools. The only write-capable
 * payment functions are not imported here. Every tool derives identity from the
 * authenticated session and never accepts a user or wallet id from input.
 */
export function createAiToolExecutor(options: AiToolExecutorOptions): AiToolExecutor {
  const { config, repository, horizon } = options;
  const now = options.now ?? (() => new Date());
  const allowlist = resolvePaymentAssetAllowlist(config);

  function getWalletInfo(auth: AuthenticatedSession): WalletInfoToolResult {
    return { address: auth.walletAddress, network: auth.network };
  }

  async function getBalances(auth: AuthenticatedSession): Promise<BalancesToolResult> {
    const fetchedAt = now().toISOString();
    try {
      const account = await horizon.loadAccount(auth.walletAddress);
      if (account === null) {
        return {
          available: false,
          reason: 'ACCOUNT_NOT_FOUND',
          address: auth.walletAddress,
          network: 'testnet',
          xlm: null,
          usdc: null,
          other: [],
          fetchedAt,
        };
      }
      let xlm: string | null = null;
      let usdc: string | null = null;
      const other: OtherAssetBalance[] = [];
      const usdcAsset = allowlist.assets.find((asset) => asset.code === 'USDC');
      for (const line of account.balances) {
        if (line.assetType === 'native') {
          xlm = line.balance;
          continue;
        }
        const code = line.assetCode ?? 'UNKNOWN';
        const issuer = line.assetIssuer ?? null;
        if (
          code === 'USDC' &&
          usdcAsset !== undefined &&
          usdcAsset.issuer !== null &&
          issuer === usdcAsset.issuer
        ) {
          usdc = line.balance;
        } else {
          other.push({ assetCode: code, assetIssuer: issuer, balance: line.balance });
        }
      }
      return {
        available: true,
        reason: null,
        address: auth.walletAddress,
        network: 'testnet',
        xlm,
        usdc,
        other,
        fetchedAt,
      };
    } catch {
      return {
        available: false,
        reason: 'NETWORK_UNAVAILABLE',
        address: auth.walletAddress,
        network: 'testnet',
        xlm: null,
        usdc: null,
        other: [],
        fetchedAt,
      };
    }
  }

  async function getNetworkStatus(): Promise<NetworkStatusToolResult> {
    const checkedAt = now().toISOString();
    try {
      const latestLedger = await horizon.getLatestLedger();
      return {
        network: 'testnet',
        horizonReachable: true,
        latestLedger,
        networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
        checkedAt,
      };
    } catch {
      return {
        network: 'testnet',
        horizonReachable: false,
        latestLedger: null,
        networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
        checkedAt,
      };
    }
  }

  async function preparePaymentDraft(
    auth: AuthenticatedSession,
    input: PaymentDraftValidationInput,
  ): Promise<PaymentDraftValidationResult> {
    const screening = screenSecretsForLeaks([
      input.recipientAddress,
      input.recipientName,
      input.contactId,
      input.memo,
    ]);
    if (screening.detected) {
      return {
        ok: false,
        errors: [
          {
            field: 'GENERAL',
            code: 'SECRET_INPUT',
            message: 'Remove secrets or credential-like text before preparing a payment.',
          },
        ],
        warnings: [],
        assetIssuer: null,
        amount: null,
      };
    }
    return validatePaymentDraft(auth, input, {
      config,
      repository,
      horizon,
      now,
    });
  }

  async function collectContext(
    auth: AuthenticatedSession,
    message: string,
  ): Promise<AiToolContext> {
    const wallet = getWalletInfo(auth);
    const balances = BALANCE_KEYWORDS.test(message) ? await getBalances(auth) : null;
    const networkStatus = NETWORK_KEYWORDS.test(message) ? await getNetworkStatus() : null;
    return {
      wallet,
      allowedAssets: allowlist.assets.map((asset) => ({
        code: asset.code,
        issuer: asset.issuer,
      })),
      balances,
      networkStatus,
    };
  }

  return {
    tools: AI_TOOL_NAMES,
    getWalletInfo,
    getBalances,
    getNetworkStatus,
    preparePaymentDraft,
    collectContext,
  };
}
