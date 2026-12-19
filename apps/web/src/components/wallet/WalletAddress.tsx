import { en } from '../../locales/en';
import { CopyButton } from '../ui';

interface WalletAddressProps {
  readonly address: string;
  readonly compact?: boolean | undefined;
}

export function WalletAddress({ address, compact = false }: WalletAddressProps) {
  return (
    <div className={`wallet-address ${compact ? 'wallet-address--compact' : ''}`.trim()}>
      <p className="wallet-address__label">{en.wallet.publicAddress}</p>
      <div className="wallet-address__row">
        <code className="wallet-address__value">{address}</code>
        <CopyButton value={address} />
      </div>
    </div>
  );
}
