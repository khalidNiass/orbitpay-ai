import { Account, Asset, Operation, StrKey, TransactionBuilder } from '@stellar/stellar-sdk';
import { TESTNET_NETWORK_PASSPHRASE } from '../stellar/network';

export interface BuildUnsignedPaymentInput {
  readonly sourceAddress: string;
  readonly sequence: string;
  readonly networkPassphrase: string;
  readonly feeStroops: number;
  readonly txMaxTime: string;
  readonly recipient: string;
  readonly assetCode: string;
  readonly assetIssuer: string | null;
  readonly amount: string;
}

export type BuildUnsignedPaymentResult =
  | { readonly ok: true; readonly xdr: string; readonly maxTimeSeconds: number }
  | {
      readonly ok: false;
      readonly code: 'INVALID_INPUT' | 'NETWORK_MISMATCH' | 'BUILD_FAILED';
    };

export function buildUnsignedPaymentXdr(
  input: BuildUnsignedPaymentInput,
  nowMs: number = Date.now(),
): BuildUnsignedPaymentResult {
  if (input.networkPassphrase !== TESTNET_NETWORK_PASSPHRASE) {
    return { ok: false, code: 'NETWORK_MISMATCH' };
  }
  if (
    !StrKey.isValidEd25519PublicKey(input.sourceAddress) ||
    !StrKey.isValidEd25519PublicKey(input.recipient) ||
    !/^\d+$/u.test(input.sequence) ||
    !Number.isInteger(input.feeStroops) ||
    input.feeStroops < 100
  ) {
    return { ok: false, code: 'INVALID_INPUT' };
  }
  const maxTimeMs = Date.parse(input.txMaxTime);
  if (Number.isNaN(maxTimeMs)) return { ok: false, code: 'INVALID_INPUT' };
  const maxTimeSeconds = Math.floor(maxTimeMs / 1000);
  if (maxTimeSeconds <= Math.floor(nowMs / 1000)) return { ok: false, code: 'INVALID_INPUT' };

  let asset: Asset;
  if (input.assetCode === 'XLM') {
    asset = Asset.native();
  } else if (
    input.assetCode === 'USDC' &&
    typeof input.assetIssuer === 'string' &&
    StrKey.isValidEd25519PublicKey(input.assetIssuer)
  ) {
    asset = new Asset('USDC', input.assetIssuer);
  } else {
    return { ok: false, code: 'INVALID_INPUT' };
  }

  try {
    const transaction = new TransactionBuilder(new Account(input.sourceAddress, input.sequence), {
      fee: String(input.feeStroops),
      networkPassphrase: input.networkPassphrase,
      timebounds: { minTime: 0, maxTime: maxTimeSeconds },
    })
      .addOperation(
        Operation.payment({
          destination: input.recipient,
          asset,
          amount: input.amount,
        }),
      )
      .build();
    return { ok: true, xdr: transaction.toXDR(), maxTimeSeconds };
  } catch {
    return { ok: false, code: 'BUILD_FAILED' };
  }
}
