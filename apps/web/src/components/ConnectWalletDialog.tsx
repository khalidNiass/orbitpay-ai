import { useEffect } from 'react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { en } from '../locales/en';
import { describeWalletNetwork } from '../lib/wallet/format';
import { useUiStore } from '../stores/uiStore';
import { useWalletStore } from '../stores/walletStore';
import { Alert, Badge, Button, Icon, Modal, StatusBadge } from './ui';
import { WalletAddress } from './wallet/WalletAddress';
import { WalletAuthPanel } from './wallet/WalletAuthPanel';
import { authBadgeCopy } from './wallet/authUi';

export function ConnectWalletDialog() {
  const open = useUiStore((state) => state.connectDialogOpen);
  const close = useUiStore((state) => state.closeConnectDialog);
  const status = useWalletStore((state) => state.status);
  const address = useWalletStore((state) => state.address);
  const walletNetwork = useWalletStore((state) => state.walletNetwork);
  const authStatus = useWalletStore((state) => state.authStatus);
  const authErrorCode = useWalletStore((state) => state.authErrorCode);
  const isDisconnecting = useWalletStore((state) => state.isDisconnecting);
  const disconnectError = useWalletStore((state) => state.disconnectError);
  const checkWallet = useWalletStore((state) => state.checkWallet);
  const connectWallet = useWalletStore((state) => state.connectWallet);
  const disconnectWallet = useWalletStore((state) => state.disconnectWallet);

  useEffect(() => {
    if (open && status === 'idle') {
      void checkWallet();
    }
  }, [open, status, checkWallet]);

  const networkName = describeWalletNetwork(walletNetwork);
  const wrongNetworkMessage = en.connect.wrongNetworkBody.replace('{network}', networkName);
  const authBadge = authBadgeCopy(authStatus, authErrorCode);

  let content: ReactNode;

  if (status === 'idle' || status === 'checking') {
    content = (
      <div className="wallet-loading" role="status">
        <span className="btn__spinner" aria-hidden="true" />
        <div>
          <p className="wallet-loading__title">{en.connect.checking}</p>
          <p className="wallet-loading__body">{en.connect.checkingHelp}</p>
        </div>
      </div>
    );
  } else if (status === 'connecting') {
    content = (
      <>
        <Alert variant="info" title={en.connect.connecting}>
          {en.connect.connectingHelp}
        </Alert>
        <Button isLoading fullWidth>
          {en.connect.connecting}
        </Button>
      </>
    );
  } else if (status === 'disconnected') {
    content = (
      <>
        <Alert variant="info" title={en.connect.availableTitle}>
          {en.connect.availableBody}
        </Alert>
        <Button fullWidth onClick={() => void connectWallet()}>
          {en.connect.connectButton}
        </Button>
      </>
    );
  } else if (status === 'unavailable') {
    content = (
      <>
        <Alert variant="warning" title={en.connect.unavailableTitle}>
          {en.connect.unavailableBody}
        </Alert>
        <Button variant="secondary" onClick={() => void checkWallet()}>
          {en.connect.checkAgain}
        </Button>
      </>
    );
  } else if (status === 'rejected') {
    content = (
      <>
        <Alert variant="warning" title={en.connect.rejectedTitle}>
          {en.connect.rejectedBody}
        </Alert>
        <Button onClick={() => void connectWallet()}>{en.connect.tryAgain}</Button>
      </>
    );
  } else if (status === 'config_error') {
    content = (
      <Alert variant="danger" title={en.connect.configErrorTitle}>
        {en.connect.configErrorBody}
      </Alert>
    );
  } else if (status === 'error') {
    content = (
      <>
        <Alert variant="danger" title={en.connect.errorTitle}>
          {en.connect.errorBody}
        </Alert>
        <Button onClick={() => void connectWallet()}>{en.connect.tryAgain}</Button>
      </>
    );
  } else if ((status === 'connected' || status === 'wrong_network') && address) {
    const wrongNetwork = status === 'wrong_network';
    content = (
      <>
        {wrongNetwork ? (
          <Alert variant="danger" title={en.connect.wrongNetworkTitle}>
            {wrongNetworkMessage}
          </Alert>
        ) : (
          <div className="connect-dialog__network">
            <span>{en.connect.connectedTitle}</span>
            <StatusBadge status="success">{en.wallet.connectedBadge}</StatusBadge>
          </div>
        )}
        <WalletAddress address={address} compact />
        <div className="connect-dialog__network">
          <span>{en.wallet.networkLabel}</span>
          <Badge variant={wrongNetwork ? 'danger' : 'success'}>
            {wrongNetwork ? networkName : en.wallet.networkVerified}
          </Badge>
        </div>
        {!wrongNetwork ? (
          <div className="connect-dialog__network">
            <span>{en.wallet.authSignInLabel}</span>
            <StatusBadge status={authBadge.status}>{authBadge.label}</StatusBadge>
          </div>
        ) : null}
        {!wrongNetwork ? <WalletAuthPanel showSessionNotice /> : null}
        {disconnectError ? (
          <Alert variant="danger" role="alert">
            {en.connect.disconnectError}
          </Alert>
        ) : null}
        <div className="connect-dialog__actions">
          {wrongNetwork ? (
            <Button variant="secondary" onClick={() => void checkWallet()}>
              {en.connect.checkNetwork}
            </Button>
          ) : (
            <Link to="/wallet" className="btn btn--secondary btn--md" onClick={close}>
              {en.connect.viewWallet}
            </Link>
          )}
          <Button
            variant="danger"
            isLoading={isDisconnecting}
            onClick={() => void disconnectWallet()}
          >
            {isDisconnecting ? en.connect.disconnecting : en.connect.disconnect}
          </Button>
        </div>
      </>
    );
  } else {
    content = (
      <Alert variant="warning" title={en.connect.unavailableTitle}>
        {en.connect.unavailableBody}
      </Alert>
    );
  }

  return (
    <Modal
      open={open}
      onClose={close}
      title={en.connect.title}
      description={en.connect.body}
      closeLabel={en.common.close}
      footer={
        <Button onClick={close} variant="primary">
          {en.connect.close}
        </Button>
      }
    >
      <div className="connect-dialog">
        {status !== 'connected' ? <WalletAuthPanel showAuth={false} showSessionNotice /> : null}
        {content}
        <p className="connect-dialog__safety">
          <Icon name="shield" size={18} />
          <span>{en.connect.safety}</span>
        </p>
      </div>
    </Modal>
  );
}
