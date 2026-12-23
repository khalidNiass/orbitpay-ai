import { Horizon, NetworkError, NotFoundError, StrKey } from '@stellar/stellar-sdk';
import { describe, expect, it, vi } from 'vitest';
import { extractAccountBalances, loadTestnetBalances } from './balances';
import { OFFICIAL_TESTNET_HORIZON_URL, TESTNET_NETWORK_PASSPHRASE } from './network';
import type { StellarTestnetConfig } from './network';

const TEST_ADDRESS = StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(7));
const TEST_USDC_ISSUER = StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(9));
const OTHER_ISSUER = StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(11));
const BASE_RESERVE = 5_000_000;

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

interface AccountOptions {
  readonly subentryCount?: number;
  readonly numSponsoring?: number;
  readonly numSponsored?: number;
  readonly sellingLiabilities?: string;
}

function accountWith(
  balances: readonly {
    asset_type: string;
    balance: string;
    asset_code?: string;
    asset_issuer?: string;
    selling_liabilities?: string;
  }[] = [],
  options: AccountOptions = {},
): never {
  return {
    subentry_count: options.subentryCount ?? 0,
    num_sponsoring: options.numSponsoring ?? 0,
    num_sponsored: options.numSponsored ?? 0,
    balances: balances.map((line) =>
      line.asset_type === 'native'
        ? { selling_liabilities: options.sellingLiabilities ?? '0.0000000', ...line }
        : line,
    ),
  } as never;
}

function mockLedgerBaseReserve(value: unknown): void {
  vi.spyOn(Horizon.Server.prototype, 'ledgers').mockReturnValue({
    order: () => ({
      limit: () => ({
        call: async () => ({ records: [{ base_reserve_in_stroops: value }] }),
      }),
    }),
  } as never);
}

describe('Testnet account balance parsing', () => {
  it('extracts raw native XLM, spendable XLM and blocked USDC', () => {
    const result = extractAccountBalances(
      accountWith([{ asset_type: 'native', balance: '25.5000000' }]),
      baseConfig,
      BASE_RESERVE,
    );
    expect(result).toEqual({
      xlmBalance: '25.5000000',
      xlmSpendableBalance: '24.5000000',
      usdc: { status: 'not_approved' },
    });
  });

  it.each([
    ['no subentries', '10.0000000', 0, 0, 0, '0.0000000', '9.0000000'],
    ['trustlines and subentries', '10.0000000', 2, 0, 0, '0.0000000', '8.0000000'],
    ['selling liabilities', '10.0000000', 0, 0, 0, '1.5000000', '7.5000000'],
    ['sponsoring entries', '10.0000000', 0, 2, 0, '0.0000000', '8.0000000'],
    ['sponsored subentries', '10.0000000', 2, 0, 2, '0.0000000', '9.0000000'],
    ['fully sponsored account', '10.0000000', 0, 0, 2, '0.0000000', '10.0000000'],
  ])(
    'calculates spendable XLM for %s',
    (_name, raw, subentries, sponsoring, sponsored, selling, expected) => {
      const result = extractAccountBalances(
        accountWith([{ asset_type: 'native', balance: raw }], {
          subentryCount: subentries,
          numSponsoring: sponsoring,
          numSponsored: sponsored,
          sellingLiabilities: selling,
        }),
        baseConfig,
        BASE_RESERVE,
      );
      expect(result?.xlmSpendableBalance).toBe(expected);
      expect(result?.xlmBalance).toBe(raw);
    },
  );

  it('matches USDC by both asset code and the approved issuer', () => {
    const result = extractAccountBalances(
      accountWith([
        { asset_type: 'native', balance: '10.0000000' },
        {
          asset_type: 'credit_alphanum4',
          asset_code: 'USDC',
          asset_issuer: TEST_USDC_ISSUER,
          balance: '42.0000000',
        },
      ]),
      withIssuer(TEST_USDC_ISSUER),
      BASE_RESERVE,
    );
    expect(result?.usdc).toEqual({
      status: 'success',
      balance: '42.0000000',
      issuer: TEST_USDC_ISSUER,
    });
  });

  it('ignores USDC from a different issuer and reports a missing trustline', () => {
    const result = extractAccountBalances(
      accountWith([
        { asset_type: 'native', balance: '10.0000000' },
        {
          asset_type: 'credit_alphanum4',
          asset_code: 'USDC',
          asset_issuer: OTHER_ISSUER,
          balance: '999.0000000',
        },
      ]),
      withIssuer(TEST_USDC_ISSUER),
      BASE_RESERVE,
    );
    expect(result?.usdc).toEqual({
      status: 'missing_trustline',
      issuer: TEST_USDC_ISSUER,
    });
  });

  it('reports an invalid issuer configuration and rejects missing native balances', () => {
    const invalid = extractAccountBalances(
      accountWith([{ asset_type: 'native', balance: '1.0000000' }]),
      { ...baseConfig, usdcIssuerProblem: 'invalid' },
      BASE_RESERVE,
    );
    expect(invalid?.usdc).toEqual({ status: 'invalid_issuer' });

    expect(extractAccountBalances(accountWith([]), baseConfig, BASE_RESERVE)).toBeNull();
    expect(
      extractAccountBalances(
        accountWith([{ asset_type: 'native', balance: 'not-a-number' }]),
        baseConfig,
        BASE_RESERVE,
      ),
    ).toBeNull();
  });

  it('fails closed for malformed, missing or inconsistent reserve data', () => {
    const native = { asset_type: 'native', balance: '10.0000000' };
    expect(
      extractAccountBalances(
        {
          subentry_count: 0,
          num_sponsoring: 0,
          num_sponsored: 0,
          balances: [native],
        },
        baseConfig,
        BASE_RESERVE,
      ),
    ).toBeNull();
    expect(
      extractAccountBalances(
        {
          subentry_count: 0,
          num_sponsoring: 0,
          num_sponsored: 0,
          balances: [{ ...native, selling_liabilities: '-1.0000000' }],
        },
        baseConfig,
        BASE_RESERVE,
      ),
    ).toBeNull();
    expect(
      extractAccountBalances(
        {
          subentry_count: 0,
          num_sponsoring: 0,
          num_sponsored: 0,
          balances: [{ ...native, selling_liabilities: '0.00000001' }],
        },
        baseConfig,
        BASE_RESERVE,
      ),
    ).toBeNull();
    expect(
      extractAccountBalances(
        {
          num_sponsoring: 0,
          num_sponsored: 0,
          balances: [{ ...native, selling_liabilities: '0.0000000' }],
        },
        baseConfig,
        BASE_RESERVE,
      ),
    ).toBeNull();
    expect(
      extractAccountBalances(
        accountWith([native], { subentryCount: 1, numSponsoring: 0, numSponsored: 4 }),
        baseConfig,
        BASE_RESERVE,
      ),
    ).toBeNull();
    expect(
      extractAccountBalances(
        accountWith([
          { asset_type: 'native', balance: '10.0000000' },
          { asset_type: 'native', balance: '10.0000000' },
        ]),
        baseConfig,
        BASE_RESERVE,
      ),
    ).toBeNull();
    expect(
      extractAccountBalances(
        accountWith([native], { sellingLiabilities: '9.5000000' }),
        baseConfig,
        BASE_RESERVE,
      ),
    ).toBeNull();
    expect(extractAccountBalances(accountWith([native]), baseConfig, 0)).toBeNull();
    expect(extractAccountBalances(accountWith([native]), baseConfig, undefined)).toBeNull();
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

  it('returns raw and spendable XLM and an approved USDC balance', async () => {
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
    expect(result.snapshot.xlmSpendableBalance).toBe('122.4567890');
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

  it('reports malformed account or ledger responses as invalid_response', async () => {
    vi.spyOn(Horizon.Server.prototype, 'loadAccount').mockResolvedValue(accountWith([]));
    await expect(loadTestnetBalances(TEST_ADDRESS, baseConfig)).resolves.toEqual({
      ok: false,
      code: 'invalid_response',
    });

    vi.spyOn(Horizon.Server.prototype, 'loadAccount').mockResolvedValue(
      accountWith([{ asset_type: 'native', balance: '10.0000000' }]),
    );
    mockLedgerBaseReserve(0);
    await expect(loadTestnetBalances(TEST_ADDRESS, baseConfig)).resolves.toEqual({
      ok: false,
      code: 'invalid_response',
    });
  });

  it('reports a ledger fetch failure as network_unavailable', async () => {
    vi.spyOn(Horizon.Server.prototype, 'loadAccount').mockResolvedValue(
      accountWith([{ asset_type: 'native', balance: '10.0000000' }]),
    );
    vi.spyOn(Horizon.Server.prototype, 'ledgers').mockReturnValue({
      order: () => ({
        limit: () => ({
          call: async () => {
            throw new Error('ledger unavailable');
          },
        }),
      }),
    } as never);
    await expect(loadTestnetBalances(TEST_ADDRESS, baseConfig)).resolves.toEqual({
      ok: false,
      code: 'network_unavailable',
    });
  });
});
