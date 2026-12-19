import { Networks, StrKey } from '@stellar/stellar-sdk';
import { describe, expect, it } from 'vitest';
import {
  isTestnetNetwork,
  OFFICIAL_TESTNET_HORIZON_URL,
  resolveStellarConfig,
  TESTNET_NETWORK_PASSPHRASE,
} from './network';

const TEST_PUBLIC_KEY = StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(7));

describe('Stellar Testnet configuration', () => {
  it('matches the official Stellar Testnet constants', () => {
    expect(Networks.TESTNET).toBe(TESTNET_NETWORK_PASSPHRASE);
    expect(TESTNET_NETWORK_PASSPHRASE).toBe('Test SDF Network ; September 2015');
    expect(OFFICIAL_TESTNET_HORIZON_URL).toBe('https://horizon-testnet.stellar.org');
  });

  it('defaults to Stellar Testnet with an unapproved USDC issuer blocked', () => {
    const result = resolveStellarConfig({});
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.config.networkKey).toBe('testnet');
    expect(result.config.networkCode).toBe('TESTNET');
    expect(result.config.horizonUrl).toBe(OFFICIAL_TESTNET_HORIZON_URL);
    expect(result.config.networkPassphrase).toBe(TESTNET_NETWORK_PASSPHRASE);
    expect(result.config.usdcIssuer).toBeUndefined();
    expect(result.config.usdcIssuerProblem).toBe('not_approved');
  });

  it('accepts explicit Testnet values and a valid configured USDC issuer', () => {
    const result = resolveStellarConfig({
      VITE_STELLAR_NETWORK: 'testnet',
      VITE_STELLAR_HORIZON_URL: `${OFFICIAL_TESTNET_HORIZON_URL}/`,
      VITE_STELLAR_NETWORK_PASSPHRASE: TESTNET_NETWORK_PASSPHRASE,
      VITE_STELLAR_USDC_ISSUER: TEST_PUBLIC_KEY,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.config.usdcIssuer).toBe(TEST_PUBLIC_KEY);
    expect(result.config.usdcIssuerProblem).toBeUndefined();
  });

  it('fails closed for Mainnet or incorrect network configuration', () => {
    const mainnet = resolveStellarConfig({ VITE_STELLAR_NETWORK: 'mainnet' });
    expect(mainnet).toEqual({ ok: false, errors: ['unsupported_network'] });

    const wrongPassphrase = resolveStellarConfig({
      VITE_STELLAR_NETWORK_PASSPHRASE: Networks.PUBLIC,
    });
    expect(wrongPassphrase).toEqual({ ok: false, errors: ['invalid_network_passphrase'] });

    const mainnetHorizon = resolveStellarConfig({
      VITE_STELLAR_HORIZON_URL: 'https://horizon.stellar.org',
    });
    expect(mainnetHorizon).toEqual({ ok: false, errors: ['invalid_horizon_url'] });
  });

  it('blocks a malformed USDC issuer without falling back to another asset', () => {
    const result = resolveStellarConfig({ VITE_STELLAR_USDC_ISSUER: 'not-a-public-key' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.config.usdcIssuer).toBeUndefined();
    expect(result.config.usdcIssuerProblem).toBe('invalid');
  });

  it('verifies both the network code and passphrase', () => {
    expect(
      isTestnetNetwork({
        network: 'TESTNET',
        networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
      }),
    ).toBe(true);
    expect(
      isTestnetNetwork({
        network: 'PUBLIC',
        networkPassphrase: Networks.PUBLIC,
      }),
    ).toBe(false);
    expect(
      isTestnetNetwork({
        network: 'TESTNET',
        networkPassphrase: Networks.PUBLIC,
      }),
    ).toBe(false);
  });
});
