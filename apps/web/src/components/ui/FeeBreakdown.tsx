import { en } from '../../locales/en';

interface FeeBreakdownProps {
  networkFee: string;
  serviceFee: string;
  total: string;
  networkFeeLabel?: string | undefined;
  serviceFeeLabel?: string | undefined;
  totalLabel?: string | undefined;
  note?: string | undefined;
}

export function FeeBreakdown({
  networkFee,
  serviceFee,
  total,
  networkFeeLabel = en.common.networkFee,
  serviceFeeLabel = en.common.serviceFee,
  totalLabel = en.common.totalDebit,
  note,
}: FeeBreakdownProps) {
  return (
    <div className="fee-breakdown">
      <dl className="fee-breakdown__list">
        <div className="fee-breakdown__row">
          <dt>{networkFeeLabel}</dt>
          <dd className="tabular">{networkFee}</dd>
        </div>
        <div className="fee-breakdown__row">
          <dt>{serviceFeeLabel}</dt>
          <dd className="tabular">{serviceFee}</dd>
        </div>
        <div className="fee-breakdown__row fee-breakdown__row--total">
          <dt>{totalLabel}</dt>
          <dd className="tabular">{total}</dd>
        </div>
      </dl>
      {note ? <p className="fee-breakdown__note">{note}</p> : null}
    </div>
  );
}
