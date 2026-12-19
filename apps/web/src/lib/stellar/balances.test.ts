import { Horizon, NetworkError, NotFoundError, StrKey } from '@stellar/stellar-sdk';
import { describe, expect, it, vi } from 'vitest';
import { extractAccountBalances, loadTestnetBalances } from './balances';
import { OFFICIAL_TESTNET_HORIZON_URL, TESTNET_NETWORK_PASSPHRASE } from './network';
import type { StellarTestnetConfig } from './network';

const TEST_ADDRESS = StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(7));
const TEST_USDC_ISSUER = StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(9));
const OTHER_ISSUER = StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(11));

const baseConfig: StellarTestnetConfig = {
  networkKey: 'testnet',
  networkCode: 'TESTNET',
  networkLabel: 'Stellar Testnet',
  horizonUrl: OFFICIAL_TESTNET_HORIZON_URL,
  networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
  usdcIssuer: undefined,
  usdcIssuerProblem: 'not_approved',
};

function withIssuer(usdcIssuer: string): StellarTestnetConfig {
  return { ...baseConfig, usdcIssuer, usdcIssuerProblem: undefined };
}

function accountWith(
  balances: readonly {
    asset_type: string;
    balance: string;
    asset_code?: string;
    asset_issuer?: string;
  }[],
): never {
  return { balances } as never;
}

describe('Testnet account balance parsing', () => {
  it('extracts native XLM and keeps USDC blocked until an issuer is approved', () => {
    const result = extractAccountBalances(
      [{ asset_type: 'native', balance: '25.5000000' }],
      baseConfig,
    );
    expect(result).toEqual({
      xlmBalance: '25.5000000',
      usdc: { status: 'not_approved' },
    });
  });

  it('matches USDC by both asset code and the approved issuer', () => {
    const result = extractAccountBalances(
      [
        { asset_type: 'native', balance: '10.0000000' },
        {
          asset_type: 'credit_alphanum4',
          asset_code: 'USDC',
          asset_issuer: TEST_USDC_ISSUER,
          balance: '42.0000000',
        },
      ],
      withIssuer(TEST_USDC_ISSUER),
    );
    expect(result?.usdc).toEqual({
      status: 'success',
      balance: '42.0000000',
      issuer: TEST_USDC_ISSUER,
    });
  });

  it('ignores USDC from a different issuer and reports a missing trustline', () => {
    const result = extractAccountBalances(
      [
        { asset_type: 'native', balance: '10.0000000' },
        {
          asset_type: 'credit_alphanum4',
          asset_code: 'USDC',
          asset_issuer: OTHER_ISSUER,
          balance: '999.0000000',
        },
      ],
      withIssuer(TEST_USDC_ISSUER),
    );
    expect(result?.usdc).toEqual({
      status: 'missing_trustline',
      issuer: TEST_USDC_ISSUER,
    });
  });

  it('reports an invalid issuer configuration and rejects missing native balances', () => {
    const invalid = extractAccountBalances([{ asset_type: 'native', balance: '1.0000000' }], {
      ...baseConfig,
      usdcIssuerProblem: 'invalid',
    });
    expect(invalid?.usdc).toEqual({ status: 'invalid_issuer' });

    expect(extractAccountBalances([], baseConfig)).toBeNull();
    expect(
      extractAccountBalances([{ asset_type: 'native', balance: 'not-a-number' }], baseConfig),
    ).toBeNull();
  });
});

describe('Horizon Testnet balance retrieval', () => {
  it('rejects an invalid address before making a request', async () => {
    const loadAccount = vi.spyOn(Horizon.Server.prototype, 'loadAccount');
    await expect(loadTestnetBalances('not-an-address', baseConfig)).resolves.toEqual({
      ok: false,
      code: 'invalid_address',
    });
    expect(loadAccount).not.toHaveBeenCalled();
  });

  it('returns the live XLM balance and an approved USDC balance', async () => {
    vi.spyOn(Horizon.Server.prototype, 'loadAccount').mockResolvedValue(
      accountWith([
        { asset_type: 'native', balance: '123.4567890' },
        {
          asset_type: 'credit_alphanum4',
          asset_code: 'USDC',
          asset_issuer: TEST_USDC_ISSUER,
          balance: '7.0000000',
        },
      ]),
    );

    const result = await loadTestnetBalances(TEST_ADDRESS, withIssuer(TEST_USDC_ISSUER));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.snapshot.xlmBalance).toBe('123.4567890');
    expect(result.snapshot.usdc).toEqual({
      status: 'success',
      balance: '7.0000000',
      issuer: TEST_USDC_ISSUER,
    });
    expect(Number.isNaN(Date.parse(result.snapshot.fetchedAt))).toBe(false);
  });

  it('maps missing accounts and network failures without inventing balances', async () => {
    const loadAccount = vi.spyOn(Horizon.Server.prototype, 'loadAccount');

    loadAccount.mockRejectedValue(new NotFoundError('Not Found', { status: 404 }));
    await expect(loadTestnetBalances(TEST_ADDRESS, baseConfig)).resolves.toEqual({
      ok: false,
      code: 'account_missing',
    });

    loadAccount.mockRejectedValue(new NetworkError('Service Unavailable', { status: 503 }));
    await expect(loadTestnetBalances(TEST_ADDRESS, baseConfig)).resolves.toEqual({
      ok: false,
      code: 'network_unavailable',
    });

    loadAccount.mockRejectedValue(new Error('socket closed'));
    await expect(loadTestnetBalances(TEST_ADDRESS, baseConfig)).resolves.toEqual({
      ok: false,
      code: 'network_unavailable',
    });
  });

  it('reports a malformed account response as invalid_response', async () => {
    vi.spyOn(Horizon.Server.prototype, 'loadAccount').mockResolvedValue(accountWith([]));
    await expect(loadTestnetBalances(TEST_ADDRESS, baseConfig)).resolves.toEqual({
      ok: false,
      code: 'invalid_response',
    });
  });
});
