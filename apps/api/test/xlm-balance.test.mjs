import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateSpendableXlm } from '../dist/modules/payments/xlm-balance.js';

const BASE_RESERVE = 5_000_000;

function accountWith(xlmBalance, options = {}) {
  return {
    sequence: '1',
    subentryCount: options.subentryCount ?? 0,
    numSponsoring: options.numSponsoring ?? 0,
    numSponsored: options.numSponsored ?? 0,
    balances: [
      {
        assetType: 'native',
        assetCode: undefined,
        assetIssuer: undefined,
        balance: xlmBalance,
        sellingLiabilities:
          'sellingLiabilities' in options ? options.sellingLiabilities : '0.0000000',
      },
    ],
  };
}

test('calculates minimum reserve and spendable XLM for current Stellar reserve rules', () => {
  const cases = [
    ['no subentries', accountWith('10.0000000'), '9.0000000'],
    ['trustlines and subentries', accountWith('10.0000000', { subentryCount: 2 }), '8.0000000'],
    [
      'selling liabilities',
      accountWith('10.0000000', { sellingLiabilities: '1.5000000' }),
      '7.5000000',
    ],
    ['sponsoring entries', accountWith('10.0000000', { numSponsoring: 2 }), '8.0000000'],
    [
      'sponsored subentries',
      accountWith('10.0000000', { subentryCount: 2, numSponsored: 2 }),
      '9.0000000',
    ],
    ['fully sponsored account', accountWith('10.0000000', { numSponsored: 2 }), '10.0000000'],
  ];
  for (const [name, account, expectedSpendable] of cases) {
    const result = calculateSpendableXlm(account, BASE_RESERVE);
    assert.notEqual(result, null, name);
    assert.equal(
      (result.spendableStroops / 10_000_000n).toString() +
        '.' +
        (result.spendableStroops % 10_000_000n).toString().padStart(7, '0'),
      expectedSpendable,
      name,
    );
  }
});

test('handles exact stroop boundaries', () => {
  const result = calculateSpendableXlm(
    accountWith('5.0000000', { sellingLiabilities: '0.5000000' }),
    BASE_RESERVE,
  );
  assert.equal(result.minimumReserveStroops, 10_000_000n);
  assert.equal(result.sellingLiabilitiesStroops, 5_000_000n);
  assert.equal(result.spendableStroops, 35_000_000n);

  const zero = calculateSpendableXlm(accountWith('1.0000000', { numSponsoring: 0 }), BASE_RESERVE);
  assert.equal(zero.spendableStroops, 0n);
});

test('fails closed for missing, malformed or inconsistent reserve data', () => {
  const valid = accountWith('10.0000000');
  const invalidCases = [
    ['zero base reserve', valid, 0],
    ['negative base reserve', valid, -5_000_000],
    ['non-integer base reserve', valid, 5_000_000.5],
    ['missing subentry count', { ...valid, subentryCount: null }, BASE_RESERVE],
    ['negative subentry count', { ...valid, subentryCount: -1 }, BASE_RESERVE],
    ['missing sponsoring count', { ...valid, numSponsoring: null }, BASE_RESERVE],
    ['missing sponsored count', { ...valid, numSponsored: null }, BASE_RESERVE],
    ['negative reserve units', { ...valid, subentryCount: 1, numSponsored: 4 }, BASE_RESERVE],
    [
      'missing selling liabilities',
      accountWith('10.0000000', { sellingLiabilities: null }),
      BASE_RESERVE,
    ],
    [
      'malformed selling liabilities',
      accountWith('10.0000000', { sellingLiabilities: 'not-a-number' }),
      BASE_RESERVE,
    ],
    [
      'too many decimal places',
      accountWith('10.0000000', { sellingLiabilities: '0.00000001' }),
      BASE_RESERVE,
    ],
    [
      'negative spendable',
      accountWith('10.0000000', { sellingLiabilities: '9.5000000' }),
      BASE_RESERVE,
    ],
    [
      'duplicate native balance lines',
      {
        ...valid,
        balances: [...valid.balances, ...valid.balances],
      },
      BASE_RESERVE,
    ],
  ];
  for (const [name, account, baseReserve] of invalidCases) {
    assert.equal(calculateSpendableXlm(account, baseReserve), null, name);
  }
});
