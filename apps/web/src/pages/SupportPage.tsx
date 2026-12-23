import { Card, Icon } from '../components/ui';
import { en } from '../locales/en';

const TESTNET_ACCOUNT_CREATOR = 'https://laboratory.stellar.org/#account-creator?network=testnet';

export function SupportPage() {
  const page = en.pages.support;

  return (
    <div className="page-shell support-page">
      <header className="page-header">
        <h1>{page.title}</h1>
        <p className="page-header__description">{page.description}</p>
      </header>

      <div className="support-grid">
        <Card title={page.faqTitle} headingLevel={2} className="support-grid__wide">
          <div className="support-faq" role="list" aria-label={page.faqLabel}>
            {page.faq.map((item) => (
              <details className="faq-row" key={item.q} role="listitem">
                <summary className="faq-row__summary">
                  {item.q}
                  <Icon name="chevron-down" size={16} />
                </summary>
                <p className="faq-row__body">{item.a}</p>
              </details>
            ))}
          </div>
        </Card>

        <Card title={page.ticketsTitle} headingLevel={2}>
          <p className="settings-note">{page.ticketsBody}</p>
        </Card>

        <Card title={en.common.helpCentre} headingLevel={2}>
          <a
            className="btn btn--secondary btn--md"
            href={TESTNET_ACCOUNT_CREATOR}
            target="_blank"
            rel="noopener noreferrer"
          >
            <Icon name="external" size={16} />
            <span className="btn__label">{page.testnetLink}</span>
          </a>
          <p className="settings-note support-note">
            <Icon name="lock" size={16} />
            {page.notice}
          </p>
        </Card>
      </div>
    </div>
  );
}
