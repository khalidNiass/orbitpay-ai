import { StrKey } from '@stellar/stellar-sdk';
import { describe, expect, it } from 'vitest';
import { buildUnsignedPaymentXdr } from './transaction';
import { TESTNET_NETWORK_PASSPHRASE } from '../stellar/network';
// Note: an independent probe (Node 24, @stellar/stellar-sdk 17.5.0) successfully
// constructed a valid USDC payment XDR, so the earlier BUILD_FAILED claim is
// not reproduced and is retracted. USDC payments are not covered here; only
// invalid inputs and XLM are asserted.

const SOURCE = StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(3));
const RECIPIENT = StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(5));
const NOW = Date.parse('2026-12-18T12:00:00.000Z');

function baseInput(overrides = {}) {
  return {
    sourceAddress: SOURCE,
    sequence: '123456789',
    networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
    feeStroops: 100,
    txMaxTime: '2026-12-18T12:01:00.000Z',
    recipient: RECIPIENT,
    assetCode: 'XLM',
    assetIssuer: null,
    amount: '1.0000000',
    ...overrides,
  };
}

describe('buildUnsignedPaymentXdr', () => {
  it('builds a native XLM payment with timebounds from txMaxTime', () => {
    const result = buildUnsignedPaymentXdr(baseInput(), NOW);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.maxTimeSeconds).toBe(Math.floor(Date.parse('2026-12-18T12:01:00.000Z') / 1000));
    expect(result.xdr.length).toBeGreaterThan(0);
    expect(typeof result.xdr).toBe('string');
  });

  it('rejects USDC without a valid issuer and unknown assets', () => {
    expect(buildUnsignedPaymentXdr(baseInput({ assetCode: 'USDC' }), NOW)).toEqual({
      ok: false,
      code: 'INVALID_INPUT',
    });
    expect(
      buildUnsignedPaymentXdr(baseInput({ assetCode: 'USDC', assetIssuer: 'not-an-issuer' }), NOW),
    ).toEqual({ ok: false, code: 'INVALID_INPUT' });
    expect(buildUnsignedPaymentXdr(baseInput({ assetCode: 'EURC' }), NOW)).toEqual({
      ok: false,
      code: 'INVALID_INPUT',
    });
  });

  it('rejects a non-Testnet network passphrase', () => {
    expect(
      buildUnsignedPaymentXdr(
        baseInput({ networkPassphrase: 'Public Global Stellar Network ; September 2015' }),
        NOW,
      ),
    ).toEqual({ ok: false, code: 'NETWORK_MISMATCH' });
  });

  it('rejects invalid addresses, sequence, fee and expired timebounds', () => {
    for (const overrides of [
      { sourceAddress: 'not-a-key' },
      { recipient: 'not-a-key' },
      { sequence: '12a' },
      { feeStroops: 99 },
      { feeStroops: 100.5 },
      { txMaxTime: 'not-a-date' },
      { txMaxTime: '2026-12-18T11:59:59.000Z' },
    ]) {
      expect(buildUnsignedPaymentXdr(baseInput(overrides), NOW)).toEqual({
        ok: false,
        code: 'INVALID_INPUT',
      });
    }
  });

  it('reports a build failure without throwing', () => {
    expect(buildUnsignedPaymentXdr(baseInput({ amount: 'not-a-number' }), NOW)).toEqual({
      ok: false,
      code: 'BUILD_FAILED',
    });
  });
});
