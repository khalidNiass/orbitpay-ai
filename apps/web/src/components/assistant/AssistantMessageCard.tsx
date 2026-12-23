import { useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { en } from '../../locales/en';
import type { AiResult, MissingField, PaymentCard } from '../../lib/ai/api';
import type { AssistantDisplayMessage } from '../../lib/ai/assistant';
import { formatFetchedAt } from '../../lib/wallet/format';
import { Alert, Badge, Icon } from '../ui';
import { AssistantPaymentCard } from './AssistantPaymentCard';

const copy = en.pages.assistant.cards;

function shortValue(value: string, max = 18): string {
  if (value.length <= max) return value;
  return `${value.slice(0, Math.ceil(max / 2))}…${value.slice(-Math.floor(max / 2))}`;
}

function missingLabels(fields: readonly MissingField[]): string[] {
  return fields.map((field) => copy.missingLabels[field]);
}

export function PaymentDraftCard({
  draft,
  missingFields = draft.missingFields,
}: {
  readonly draft: PaymentCard;
  readonly missingFields?: readonly MissingField[] | undefined;
}) {
  const [expanded, setExpanded] = useState(false);
  const panelId = useId();
  const recipient = draft.recipientAddress ?? copy.noneProvided;
  const asset = draft.assetCode ?? copy.noneProvided;
  const amount = draft.amount ?? copy.noneProvided;
  const missing = missingLabels(missingFields);
  const summaryAsset = draft.assetCode ?? '—';
  const summaryAmount = draft.amount ?? '—';

  return (
    <section className="assistant-draft" aria-label={copy.draftTitle}>
      <button
        type="button"
        className="assistant-draft__toggle"
        aria-expanded={expanded}
        aria-controls={panelId}
        onClick={() => setExpanded((current) => !current)}
      >
        <span className="assistant-draft__title">
          <Icon name="sparkles" size={16} />
          <span>{copy.draftTitle}</span>
        </span>
        <span className="assistant-draft__summary tabular">
          {shortValue(draft.recipientAddress ?? '—')} · {summaryAmount} {summaryAsset}
        </span>
        {missing.length > 0 ? (
          <Badge variant="warning">
            {copy.missingTitle}: {missing.length}
          </Badge>
        ) : null}
        {draft.warnings.length > 0 ? (
          <Badge variant="warning">
            {copy.warningsTitle}: {draft.warnings.length}
          </Badge>
        ) : null}
        <span
          className={`assistant-draft__chevron ${expanded ? 'assistant-draft__chevron--open' : ''}`.trim()}
          aria-hidden="true"
        >
          <Icon name="chevron-down" size={16} />
        </span>
        <span className="sr-only">{expanded ? copy.hideDetails : copy.showDetails}</span>
      </button>

      {expanded ? (
        <div className="assistant-draft__body" id={panelId}>
          <p className="assistant-draft__note">{copy.draftNote}</p>
          <dl className="assistant-draft__fields">
            <div>
              <dt>{copy.recipient}</dt>
              <dd className={draft.recipientAddress === null ? 'is-missing' : 'mono'}>
                {recipient}
              </dd>
            </div>
            <div>
              <dt>{copy.asset}</dt>
              <dd>
                {asset}
                {draft.assetIssuer !== null ? (
                  <span className="assistant-draft__issuer">
                    {' '}
                    · {shortValue(draft.assetIssuer)}
                  </span>
                ) : null}
              </dd>
            </div>
            <div>
              <dt>{copy.amount}</dt>
              <dd className={draft.amount === null ? 'is-missing tabular' : 'tabular'}>{amount}</dd>
            </div>
            <div>
              <dt>{copy.memo}</dt>
              <dd>{draft.memo ?? copy.noMemo}</dd>
            </div>
          </dl>

          {missing.length > 0 ? (
            <div className="assistant-draft__missing">
              <p className="assistant-draft__section-title">{copy.missingTitle}</p>
              <ul className="assistant-chip-list">
                {missing.map((field) => (
                  <li key={field}>
                    <Badge variant="warning">{field}</Badge>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {draft.warnings.length > 0 ? (
            <div className="assistant-draft__warnings">
              <p className="assistant-draft__section-title">{copy.warningsTitle}</p>
              <ul className="assistant-warning-list">
                {draft.warnings.map((warning, index) => (
                  <li key={`${warning.code}:${index}`}>
                    <Badge variant={warning.severity === 'INFO' ? 'info' : 'warning'}>
                      {warning.severity}
                    </Badge>
                    <span>{warning.message}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <div className="assistant-draft__actions">
            <Link to="/send" className="btn btn--primary btn--md">
              {copy.reviewPayment}
            </Link>
            <p className="assistant-draft__review-note">{copy.reviewNote}</p>
          </div>
        </div>
      ) : null}
    </section>
  );
}

function ResultContent({ result }: { readonly result: AiResult }) {
  if (result.type === 'TEXT') {
    return null;
  }

  if (result.type === 'REFUSAL') {
    const secret = result.reasonCode === 'SECRET_INPUT';
    const notice = result.safetyNotice;
    return (
      <Alert
        variant={secret ? 'danger' : 'warning'}
        title={secret ? copy.secretRefusalTitle : copy.refusalTitle}
      >
        <p>{notice ?? copy.refusalBody}</p>
        {secret ? <p>{copy.secretRefusalBody}</p> : null}
      </Alert>
    );
  }

  if (result.type === 'CLARIFICATION') {
    return (
      <div className="assistant-clarification">
        <div className="assistant-clarification__head">
          <Badge variant="warning">{copy.clarificationTitle}</Badge>
          <p className="assistant-clarification__question">
            <span className="sr-only">{copy.clarificationLabel}: </span>
            {result.clarificationQuestion}
          </p>
        </div>
        {result.missingFields.length > 0 ? (
          <div className="assistant-clarification__missing">
            <p className="assistant-draft__section-title">{copy.missingTitle}</p>
            <ul className="assistant-chip-list">
              {missingLabels(result.missingFields).map((field) => (
                <li key={field}>
                  <Badge variant="warning">{field}</Badge>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {result.draft !== null ? (
          <PaymentDraftCard draft={result.draft} missingFields={result.missingFields} />
        ) : null}
      </div>
    );
  }

  if (result.draft.missingFields.length === 0) {
    return <AssistantPaymentCard draft={result.draft} />;
  }
  return <PaymentDraftCard draft={result.draft} />;
}

export function AssistantMessageCard({ message }: { readonly message: AssistantDisplayMessage }) {
  const threadCopy = en.pages.assistant.thread;
  const isAssistant = message.role === 'ASSISTANT';

  return (
    <article
      className={`assistant-message assistant-message--${isAssistant ? 'assistant' : 'user'}`}
      aria-label={isAssistant ? en.pages.assistant.safetyLabel : threadCopy.youLabel}
    >
      <header className="assistant-message__meta">
        <span className="assistant-message__author">
          {isAssistant ? (
            <>
              <Icon name="sparkles" size={15} />
              <span>{en.nav.assistant}</span>
            </>
          ) : (
            <span>{threadCopy.youLabel}</span>
          )}
        </span>
        <time className="assistant-message__time" dateTime={message.createdAt}>
          {formatFetchedAt(message.createdAt)}
        </time>
      </header>
      {isAssistant ? (
        <p className="assistant-message__safety">
          <Icon name="shield" size={13} />
          {en.pages.assistant.safetyLabel}
        </p>
      ) : null}
      <p className="assistant-message__text">{message.content}</p>
      {isAssistant && message.result !== null ? (
        <div className="assistant-message__result">
          <ResultContent result={message.result} />
        </div>
      ) : null}
    </article>
  );
}
