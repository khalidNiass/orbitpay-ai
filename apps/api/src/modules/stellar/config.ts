import type { AppConfig } from '../../config/env.ts';
import { isValidStellarPublicKey } from '../auth/signature.ts';

export const TESTNET_HORIZON_URL = 'https://horizon-testnet.stellar.org';
// Equal to Networks.TESTNET from @stellar/stellar-sdk; kept as a literal so startup does not load the SDK.
export const TESTNET_NETWORK_PASSPHRASE = 'Test SDF Network ; September 2015';

export type PaymentAssetCode = 'XLM' | 'USDC';

export interface PaymentAsset {
  readonly code: PaymentAssetCode;
  readonly issuer: string | null;
  readonly assetKey: string;
}

export interface PaymentAssetAllowlist {
  readonly assets: readonly PaymentAsset[];
  readonly usdcProblem: 'not_approved' | 'invalid_issuer' | null;
}

export function resolvePaymentAssetAllowlist(
  config: Pick<AppConfig, 'stellarNetwork' | 'paymentAssetAllowlist' | 'usdcIssuer'>,
): PaymentAssetAllowlist {
  const assets: PaymentAsset[] = [{ code: 'XLM', issuer: null, assetKey: 'XLM' }];
  let usdcProblem: PaymentAssetAllowlist['usdcProblem'] = null;

  if (config.stellarNetwork !== 'testnet') {
    usdcProblem = 'not_approved';
  } else if (config.paymentAssetAllowlist.includes('USDC')) {
    if (config.usdcIssuer === undefined) {
      usdcProblem = 'not_approved';
    } else if (!isValidStellarPublicKey(config.usdcIssuer)) {
      usdcProblem = 'invalid_issuer';
    } else {
      assets.push({
        code: 'USDC',
        issuer: config.usdcIssuer,
        assetKey: `USDC:${config.usdcIssuer}`,
      });
    }
  }

  return { assets, usdcProblem };
}

export function findAllowedAsset(
  allowlist: PaymentAssetAllowlist,
  assetCode: string,
): PaymentAsset | null {
  return allowlist.assets.find((asset) => asset.code === assetCode) ?? null;
}
