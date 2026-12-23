import { Link } from 'react-router-dom';
import { Alert, Card, Icon } from '../components/ui';
import { WalletAuthPanel } from '../components/wallet/WalletAuthPanel';
import { en } from '../locales/en';
import { useWalletStore } from '../stores/walletStore';

export function SecurityPage() {
  const page = en.pages.security;
  const status = useWalletStore((state) => state.status);
  const hasWallet = status === 'connected' || status === 'wrong_network';

  return (
    <div className="page-shell security-page">
      <header className="page-header">
        <h1>{page.title}</h1>
        <p className="page-header__description">{page.description}</p>
      </header>

      <div className="security-grid">
        <Card title={page.limitsTitle} headingLevel={2} description={page.limitsBody}>
          <div className="security-card__block">
            <h3>{page.limitsWhereTitle}</h3>
            <p className="settings-note">{page.limitsWhereBody}</p>
            <Link className="btn btn--secondary btn--md" to="/send">
              <Icon name="send" size={16} />
              <span className="btn__label">{page.limitsOpenSend}</span>
            </Link>
          </div>
          <Alert variant="info" className="security-card__note">
            {page.limitsNote}
          </Alert>
        </Card>

        <Card title={page.sessionTitle} headingLevel={2} description={page.sessionBody}>
          {hasWallet ? (
            <WalletAuthPanel showAuth showSessionNotice />
          ) : (
            <div className="security-card__block">
              <Alert variant="info" title={page.sessionConnectTitle}>
                {page.sessionConnectBody}
              </Alert>
              <Link className="btn btn--secondary btn--md" to="/wallet">
                <Icon name="wallet" size={16} />
                <span className="btn__label">{page.sessionOpenWallet}</span>
              </Link>
            </div>
          )}
        </Card>

        <Card title={page.responseTitle} headingLevel={2} className="security-grid__wide">
          <ul className="check-list">
            {page.responseBody.split('. ').map((item) => {
              const sentence = item.endsWith('.') ? item : `${item}.`;
              return (
                <li key={sentence}>
                  <Icon name="shield" size={17} />
                  <span>{sentence}</span>
                </li>
              );
            })}
          </ul>
        </Card>
      </div>
    </div>
  );
}
