import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Alert, Card, EmptyState, Icon } from '../ui';
import type { IconName } from '../ui/Icon';

interface PlaceholderPageProps {
  title: string;
  description: string;
  emptyTitle: string;
  emptyBody: string;
  actionLabel: string;
  actionPath: string;
  plannedTitle: string;
  planned: readonly string[];
  icon: IconName;
  notice?: string | undefined;
  extraContent?: ReactNode | undefined;
}

export function PlaceholderPage({
  title,
  description,
  emptyTitle,
  emptyBody,
  actionLabel,
  actionPath,
  plannedTitle,
  planned,
  icon,
  notice,
  extraContent,
}: PlaceholderPageProps) {
  return (
    <div className="page-shell">
      <header className="page-header">
        <h1>{title}</h1>
        <p className="page-header__description">{description}</p>
      </header>
      {notice ? <Alert variant="warning">{notice}</Alert> : null}
      <section className="card placeholder-card" aria-label={`${title} status`}>
        <EmptyState
          icon={icon}
          title={emptyTitle}
          description={emptyBody}
          action={
            <Link className="btn btn--primary btn--md" to={actionPath}>
              <span className="btn__label">{actionLabel}</span>
            </Link>
          }
        />
        {extraContent ? <div className="placeholder-card__extra">{extraContent}</div> : null}
      </section>
      <Card title={plannedTitle}>
        <ul className="check-list">
          {planned.map((item) => (
            <li key={item}>
              <Icon name="check" size={17} />
              <span>{item}</span>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
