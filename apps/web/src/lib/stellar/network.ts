import { Networks, StrKey } from '@stellar/stellar-sdk';

export const OFFICIAL_TESTNET_HORIZON_URL = 'https://horizon-testnet.stellar.org';
export const TESTNET_NETWORK_CODE = 'TESTNET';
export const TESTNET_NETWORK_PASSPHRASE = Networks.TESTNET;

export interface StellarEnvironment {
  readonly VITE_STELLAR_NETWORK?: string | undefined;
  readonly VITE_STELLAR_HORIZON_URL?: string | undefined;
  readonly VITE_STELLAR_NETWORK_PASSPHRASE?: string | undefined;
  readonly VITE_STELLAR_USDC_ISSUER?: string | undefined;
}

export type StellarConfigErrorCode =
  'unsupported_network' | 'invalid_network_passphrase' | 'invalid_horizon_url';

export interface StellarTestnetConfig {
  readonly networkKey: 'testnet';
  readonly networkCode: typeof TESTNET_NETWORK_CODE;
  readonly networkLabel: 'Stellar Testnet';
  readonly horizonUrl: typeof OFFICIAL_TESTNET_HORIZON_URL;
  readonly networkPassphrase: typeof TESTNET_NETWORK_PASSPHRASE;
  readonly usdcIssuer: string | undefined;
  readonly usdcIssuerProblem: 'not_approved' | 'invalid' | undefined;
}

export type StellarConfigResult =
  | { readonly ok: true; readonly config: StellarTestnetConfig }
  | { readonly ok: false; readonly errors: readonly StellarConfigErrorCode[] };

function readText(value: string | undefined): string {
  return typeof value === 'string' ? value.trim() : '';
}

export function resolveStellarConfig(
  env: StellarEnvironment = import.meta.env,
): StellarConfigResult {
  const errors: StellarConfigErrorCode[] = [];

  const network = readText(env.VITE_STELLAR_NETWORK) || 'testnet';
  if (network.toLowerCase() !== 'testnet') errors.push('unsupported_network');

  const configuredPassphrase = readText(env.VITE_STELLAR_NETWORK_PASSPHRASE);
  if (configuredPassphrase !== '' && configuredPassphrase !== TESTNET_NETWORK_PASSPHRASE) {
    errors.push('invalid_network_passphrase');
  }

  const configuredHorizon = readText(env.VITE_STELLAR_HORIZON_URL);
  if (
    configuredHorizon !== '' &&
    configuredHorizon.replace(/\/$/u, '') !== OFFICIAL_TESTNET_HORIZON_URL
  ) {
    errors.push('invalid_horizon_url');
  }

  if (errors.length > 0) {
    return Object.freeze({ ok: false, errors: Object.freeze(errors) });
  }

  const issuerValue = readText(env.VITE_STELLAR_USDC_ISSUER);
  let usdcIssuer: string | undefined;
  let usdcIssuerProblem: 'not_approved' | 'invalid' | undefined;
  if (issuerValue === '') {
    usdcIssuerProblem = 'not_approved';
  } else if (!StrKey.isValidEd25519PublicKey(issuerValue)) {
    usdcIssuerProblem = 'invalid';
  } else {
    usdcIssuer = issuerValue;
  }

  return Object.freeze({
    ok: true,
    config: Object.freeze({
      networkKey: 'testnet',
      networkCode: TESTNET_NETWORK_CODE,
      networkLabel: 'Stellar Testnet',
      horizonUrl: OFFICIAL_TESTNET_HORIZON_URL,
      networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
      usdcIssuer,
      usdcIssuerProblem,
    }),
  });
}

export function isTestnetNetwork(network: {
  readonly network: string;
  readonly networkPassphrase: string;
}): boolean {
  return (
    network.network === TESTNET_NETWORK_CODE &&
    network.networkPassphrase === TESTNET_NETWORK_PASSPHRASE
  );
}
