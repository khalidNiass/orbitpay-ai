import { describe, expect, it } from 'vitest';
import { describeWalletNetwork, formatFetchedAt, shortAddress } from './format';

describe('shortAddress', () => {
  it('keeps short values and abbreviates long addresses', () => {
    expect(shortAddress('GABCDEF')).toBe('GABCDEF');
    expect(shortAddress('GABCDEFGHIJK')).toBe('GABCDEFGHIJK');
    expect(shortAddress('GABCDEFGHIJKLMNOPQRSTUVWXYZ234567')).toBe('GABC…4567');
  });
});

describe('formatFetchedAt', () => {
  it('formats a valid ISO timestamp as UTC seconds', () => {
    expect(formatFetchedAt('2026-12-18T12:34:56.789Z')).toBe('2026-12-18 12:34:56 UTC');
  });

  it('returns the raw value when the timestamp is invalid', () => {
    expect(formatFetchedAt('not-a-date')).toBe('not-a-date');
  });
});

describe('describeWalletNetwork', () => {
  it('labels every supported network and keeps unknown values', () => {
    expect(describeWalletNetwork('PUBLIC')).toBe('Stellar Mainnet');
    expect(describeWalletNetwork('TESTNET')).toBe('Stellar Testnet');
    expect(describeWalletNetwork('FUTURENET')).toBe('Stellar Futurenet');
    expect(describeWalletNetwork('STANDALONE')).toBe('Custom Stellar network');
    expect(describeWalletNetwork('CUSTOM')).toBe('CUSTOM');
    expect(describeWalletNetwork(null)).toBe('Unknown network');
  });
});
